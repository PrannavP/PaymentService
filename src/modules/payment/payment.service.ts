import { BadRequestException, HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import {
    InitiatePaymentPayload,
    InitiatePaymentResult,
    PaymentProvider,
    PaymentProviderInterface,
    PaymentStatus,
    VerifyPaymentResult,
} from './interface/payment-provider.interface';
import { KhaltiProvider } from './providers/khalti.provider';
import { DodoProvider } from './providers/dodo.provider';
import { PaymentRepository } from './payment.repository';
import { EmailService } from '../mailer/mailer.service';
import { EMAIL_TEMPLATE_KEYWORD_DEFINITIONS, EmailTemplateKeywordDefinition } from '../mailer/email-template.constants';

@Injectable()
export class PaymentService {
    // Logger for payment flow and non-fatal email/DB logging errors
    private readonly logger = new Logger(PaymentService.name);
    private readonly providers: Map<PaymentProvider, PaymentProviderInterface>;

    constructor(
        private readonly khaltiProvider: KhaltiProvider,
        private readonly dodoProvider: DodoProvider,
        @Optional() private readonly paymentRepository?: PaymentRepository,
        @Optional() private readonly emailService?: EmailService,
    ) {
        this.providers = new Map<PaymentProvider, PaymentProviderInterface>([
            [PaymentProvider.KHALTI, this.khaltiProvider],
            [PaymentProvider.DODO, this.dodoProvider],
        ]);
    }

    // Return all supported {{keyword}} placeholders for email templates
    getEmailTemplateKeywords(): EmailTemplateKeywordDefinition[] {
        return EMAIL_TEMPLATE_KEYWORD_DEFINITIONS;
    }

    // Initiate a payment using the requested payment method
    async initiatePayment(payload: InitiatePaymentPayload, paymentMethod: string): Promise<InitiatePaymentResult> {
        // Validate payment method and required payload fields before touching DB or gateway
        const provider = this.validateSupportedProvider(paymentMethod);
        this.validateInitiatePayload(payload);

        // Generate a unique internal transaction UUID for tracking
        const transactionId = uuidv4();

        // Persist initial PENDING row in payment.tbl_transactions and payment.tbl_payment_log
        if (this.paymentRepository) {
            await this.paymentRepository.createTransaction(transactionId, provider, payload);
        }

        // Call the payment gateway and record failure in DB if it throws
        const gateway = this.getProvider(provider);
        let result: InitiatePaymentResult;
        try {
            result = await gateway.initiatePayment(payload, transactionId);
        } catch (error) {
            await this.logInitiateFailure(transactionId, error);
            throw error;
        }

        // Update transaction with provider reference/URL and write INITIATED audit log
        if (this.paymentRepository) {
            await this.paymentRepository.markTransactionInitiated(transactionId, {
                providerRef: result.providerRef,
                paymentUrl: result.paymentUrl,
                expiresAt: result.expiresAt,
                rawResponse: result.rawResponse,
            });
        }

        // Send templated email if app.email_template_html_string and customer.email are provided
        await this.sendInitiationEmailIfConfigured(payload, paymentMethod, result);

        return result;
    }

    // Verify a payment using the requested payment method
    async verifyPayment(paymentId: string, paymentMethod: string): Promise<VerifyPaymentResult> {
        // Validate payment method is known and implemented
        const provider = this.validateSupportedProvider(paymentMethod);

        // Look up existing transaction record by (provider, provider_ref)
        const existingTx = this.paymentRepository
            ? await this.paymentRepository.findByProviderRef(provider, paymentId)
            : null;

        // Call the gateway lookup endpoint and log VERIFY_FAILED if it throws
        const gateway = this.getProvider(provider);
        let result: VerifyPaymentResult;
        try {
            result = await gateway.verifyPayment(paymentId);
        } catch (error) {
            if (existingTx) await this.logVerifyFailure(existingTx.id, existingTx.status, error);
            throw error;
        }

        // Update transaction status, fee, provider_transaction_id, and write audit logs
        if (this.paymentRepository && existingTx) {
            await this.paymentRepository.recordVerificationResult(existingTx.id, result);
        }

        return result;
    }

    // Send templated email when app.email_template_html_string and customer.email are provided
    private async sendInitiationEmailIfConfigured(
        payload: InitiatePaymentPayload,
        paymentMethod: string,
        result: InitiatePaymentResult,
    ): Promise<void> {
        // Skip email if template, recipient, or EmailService is not configured
        const templateHtml = payload.app?.email_template_html_string;
        const recipientEmail = payload.customer?.email;
        if (!templateHtml || !recipientEmail || !this.emailService) return;

        // Use app-provided subject or fall back to purchase_order_name
        const subjectTemplate = payload.app?.email_subject ?? '{{purchase_order_name}} - {{app_name}}';

        try {
            // Render keywords and send email via Resend
            const emailResult = await this.emailService.sendTemplatedEmail(recipientEmail, subjectTemplate, templateHtml, {
                customer_name: payload.customer?.name,
                customer_email: payload.customer?.email,
                customer_phone: payload.customer?.phone,
                amount: payload.payment.amount,
                currency: payload.payment.currency,
                purchase_order_id: payload.payment.purchase_order_id,
                purchase_order_name: payload.payment.purchase_order_name,
                payment_method: paymentMethod,
                payment_url: result.paymentUrl,
                payment_status: PaymentStatus.PENDING,
                transaction_id: result.transactionId,
                provider_ref: result.providerRef,
                expires_at: result.expiresAt,
                app_name: payload.app?.app_name,
                website_url: payload.payment.website_url,
            });

            // Log EMAIL_SENT in payment.transaction_logs
            if (this.paymentRepository) {
                await this.paymentRepository.addTransactionLog({
                    transactionId: result.transactionId,
                    event: 'EMAIL_SENT',
                    status: PaymentStatus.PENDING,
                    rawResponse: emailResult,
                    message: `Initiation email sent to ${recipientEmail}`,
                });
            }
        } catch (error) {
            // Log EMAIL_FAILED without failing an already-initiated payment
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (this.paymentRepository) {
                await this.paymentRepository
                    .addTransactionLog({
                        transactionId: result.transactionId,
                        event: 'EMAIL_FAILED',
                        status: PaymentStatus.PENDING,
                        message: errorMessage,
                    })
                    .catch(() => undefined);
            }
            this.logger.error(`Failed to send initiation email for transaction ${result.transactionId}: ${errorMessage}`);
        }
    }

    // Validate required fields in the structured initiate payload
    private validateInitiatePayload(payload: InitiatePaymentPayload): void {
        if (!payload?.payment) throw new BadRequestException('payload.payment section is required');
        if (typeof payload.payment.amount !== 'number' || !Number.isFinite(payload.payment.amount) || payload.payment.amount <= 0) {
            throw new BadRequestException('payload.payment.amount must be a positive number');
        }
        if (!payload.payment.purchase_order_id?.trim()) throw new BadRequestException('payload.payment.purchase_order_id is required');
        if (!payload.payment.purchase_order_name?.trim()) throw new BadRequestException('payload.payment.purchase_order_name is required');
        if (!payload.app?.app_name?.trim()) throw new BadRequestException('payload.app.app_name is required');
    }

    // Ensure paymentMethod is in PaymentProvider enum and currently implemented
    private validateSupportedProvider(paymentMethod: string): PaymentProvider {
        const isValidMethod = Object.values(PaymentProvider).includes(paymentMethod as PaymentProvider);
        if (!isValidMethod) throw new BadRequestException(`Invalid payment method: ${paymentMethod}`);
        if (!this.providers.has(paymentMethod as PaymentProvider)) {
            throw new BadRequestException(`Unsupported payment method: ${paymentMethod}`);
        }
        return paymentMethod as PaymentProvider;
    }

    // Resolve the registered provider implementation for a validated PaymentProvider
    private getProvider(provider: PaymentProvider): PaymentProviderInterface {
        const gateway = this.providers.get(provider);
        if (!gateway) throw new BadRequestException(`Unsupported payment method: ${provider}`);
        return gateway;
    }

    // Record INITIATE_FAILED in DB without masking the original gateway error
    private async logInitiateFailure(transactionId: string, error: unknown): Promise<void> {
        if (!this.paymentRepository) return;
        const message = error instanceof Error ? error.message : String(error);
        try {
            await this.paymentRepository.markTransactionInitiateFailed(transactionId, {
                rawResponse: this.extractErrorResponse(error),
                message,
            });
        } catch (dbErr) {
            const dbMsg = dbErr instanceof Error ? dbErr.message : String(dbErr);
            this.logger.error(`Failed to log initiate failure for ${transactionId}: ${dbMsg}`);
        }
    }

    // Record VERIFY_FAILED in DB without masking the original gateway error
    private async logVerifyFailure(transactionId: string, status: PaymentStatus, error: unknown): Promise<void> {
        if (!this.paymentRepository) return;
        const message = error instanceof Error ? error.message : String(error);
        try {
            await this.paymentRepository.addTransactionLog({
                transactionId,
                event: 'VERIFY_FAILED',
                status,
                rawResponse: this.extractErrorResponse(error),
                message,
            });
        } catch (dbErr) {
            const dbMsg = dbErr instanceof Error ? dbErr.message : String(dbErr);
            this.logger.error(`Failed to log verify failure for ${transactionId}: ${dbMsg}`);
        }
    }

    // Extract a JSON-safe error payload for transaction_logs.raw_response
    private extractErrorResponse(error: unknown): unknown {
        if (error instanceof HttpException) return error.getResponse();
        if (error instanceof Error) return { name: error.name, message: error.message };
        return { error: String(error) };
    }
}

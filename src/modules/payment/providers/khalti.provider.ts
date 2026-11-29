import { BadGatewayException, BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    InitiatePaymentPayload,
    InitiatePaymentResult,
    PaymentProvider,
    PaymentProviderInterface,
    PaymentStatus,
    VerifyPaymentResult,
} from '../interface/payment-provider.interface';
import {
    KhaltiErrorResponseDto,
    KhaltiInitiateResponseDto,
    KhaltiPaymentStatus,
    KhaltiResponseDto,
} from '../dto/Khalti/KhaltiResponseDto';

@Injectable()
export class KhaltiProvider implements PaymentProviderInterface {
    // Identify this provider as Khalti
    readonly method = PaymentProvider.KHALTI;

    // Logger for Khalti API calls and error diagnostics
    private readonly logger = new Logger(KhaltiProvider.name);

    // Khalti API base URL and secret key loaded from .env
    private readonly baseUrl: string;
    private readonly secretKey: string;

    constructor(private readonly configService: ConfigService) {
        // Check if the service is running in production mode
        const isProduction = this.configService.get<string>('IS_PRODUCTION') === 'true';
        // Pick prod or dev Khalti base URL from environment
        const envKey = isProduction ? 'KHALTI_PAYMENT_PROD_URL' : 'KHALTI_PAYMENT_DEV_URL';
        // Trim any trailing slash from the configured base URL
        this.baseUrl = this.configService.getOrThrow<string>(envKey).replace(/\/$/, '');
        // Load the Khalti secret key used in Authorization header
        this.secretKey = this.configService.getOrThrow<string>('KHALTI_LIVE_SECRET_KEY');
    }

    async initiatePayment(payload: InitiatePaymentPayload, transactionId: string): Promise<InitiatePaymentResult> {
        // Ensure the payment section is present
        if (!payload?.payment) throw new BadRequestException('payment section is required');

        const { payment, customer } = payload;

        // Validate required Khalti fields explicitly instead of using fallback defaults
        if (!payment.return_url) throw new BadRequestException('payment.return_url is required for Khalti');
        if (!payment.website_url) throw new BadRequestException('payment.website_url is required for Khalti');
        if (!payment.purchase_order_id) throw new BadRequestException('payment.purchase_order_id is required');
        if (!payment.purchase_order_name) throw new BadRequestException('payment.purchase_order_name is required');

        // Convert NPR amount to integer paisa required by Khalti
        const amountInPaisa = Math.round(payment.amount * 100);
        // Enforce Khalti's Rs. 10 (1000 paisa) minimum payable amount
        if (!Number.isFinite(amountInPaisa) || amountInPaisa < 1000) {
            throw new BadRequestException('Khalti amount must be at least Rs. 10 (1000 paisa)');
        }

        // Build base Khalti ePayment v2 request body
        const khaltiPayload: Record<string, unknown> = {
            amount: amountInPaisa,
            return_url: payment.return_url,
            website_url: payment.website_url,
            purchase_order_id: payment.purchase_order_id,
            purchase_order_name: payment.purchase_order_name,
        };

        // Attach customer_info only when at least one customer field is supplied
        const customerInfo = this.buildCustomerInfo(customer);
        if (customerInfo) khaltiPayload.customer_info = customerInfo;

        // Convert and validate optional amount_breakdown items in paisa
        if (payment.amount_breakdown && payment.amount_breakdown.length > 0) {
            const breakdown = payment.amount_breakdown.map((item) => ({
                label: item.label,
                amount: Math.round(item.amount * 100),
            }));
            // Ensure sum of breakdown items matches the total payable amount
            const total = breakdown.reduce((sum, item) => sum + item.amount, 0);
            if (total !== amountInPaisa) {
                throw new BadRequestException(`Sum of amount_breakdown (${total / 100}) must equal payment.amount (${amountInPaisa / 100})`);
            }
            khaltiPayload.amount_breakdown = breakdown;
        }

        // Convert optional product_details prices from NPR to paisa
        if (payment.product_details && payment.product_details.length > 0) {
            khaltiPayload.product_details = payment.product_details.map((item) => ({
                identity: item.identity,
                name: item.name,
                total_price: Math.round(item.total_price * 100),
                quantity: item.quantity,
                unit_price: Math.round(item.unit_price * 100),
            }));
        }

        // Send initiate POST request to Khalti
        const response = await this.postToKhalti('/epayment/initiate/', khaltiPayload);
        // Safely parse the JSON response body
        const responseData = await this.parseJson<KhaltiInitiateResponseDto | KhaltiErrorResponseDto>(response);

        // Handle non-2xx or malformed responses from Khalti
        if (!response.ok || !responseData || !('pidx' in responseData)) {
            this.logger.error(`Khalti initiate failed (${response.status}): ${JSON.stringify(responseData)}`);
            if (response.status === 400) {
                if (responseData) throw new BadRequestException(responseData);
                throw new BadRequestException('Invalid Khalti payment request');
            }
            throw new BadGatewayException('Failed to initiate Khalti payment');
        }

        // Log successful initiation
        this.logger.log(`Khalti payment initiated for transaction ${transactionId} (pidx: ${responseData.pidx})`);

        // Return normalized InitiatePaymentResult
        return {
            transactionId,
            provider: this.method,
            providerRef: responseData.pidx,
            paymentUrl: responseData.payment_url,
            expiresAt: responseData.expires_at,
            rawResponse: responseData,
        };
    }

    async verifyPayment(paymentId: string): Promise<VerifyPaymentResult> {
        // Reject blank pidx before calling Khalti
        if (!paymentId || !paymentId.trim()) throw new BadRequestException('paymentId (pidx) is required');

        // Call Khalti lookup endpoint with the pidx
        const response = await this.postToKhalti('/epayment/lookup/', { pidx: paymentId });
        // Safely parse the JSON response body
        const responseData = await this.parseJson<KhaltiResponseDto | KhaltiErrorResponseDto>(response);

        // Khalti returns HTTP 400 with a valid lookup body for Expired / User canceled
        const isLookupPayload = responseData !== null && 'pidx' in responseData && 'status' in responseData;

        // Treat as an error when neither 2xx nor a valid 400 lookup payload
        if ((!response.ok && response.status !== 400) || !isLookupPayload) {
            this.logger.error(`Khalti verify failed (${response.status}): ${JSON.stringify(responseData)}`);
            const isNotFound = response.status === 404 || (responseData !== null && 'detail' in responseData && responseData.detail === 'Not found.');
            if (isNotFound) throw new NotFoundException(`Khalti payment not found for pidx: ${paymentId}`);
            throw new BadGatewayException('Failed to verify Khalti payment');
        }

        // Cast verified response to KhaltiResponseDto
        const lookupData = responseData as KhaltiResponseDto;
        this.logger.log(`Khalti payment verified for pidx ${paymentId} (status: ${lookupData.status})`);

        // Return normalized VerifyPaymentResult with amounts converted from paisa to NPR
        return {
            provider: this.method,
            providerRef: lookupData.pidx,
            transactionId: lookupData.transaction_id,
            status: this.mapStatus(lookupData.status),
            amount: lookupData.total_amount / 100,
            fee: lookupData.fee / 100,
            refunded: lookupData.refunded,
            rawResponse: lookupData,
        };
    }

    async refundPayment(_paymentId: string, _amount: number): Promise<unknown> {
        // Refund API is not implemented yet
        throw new Error('Khalti refundPayment is not implemented yet');
    }

    // Build customer_info object containing only the provided customer fields
    private buildCustomerInfo(customer: InitiatePaymentPayload['customer']): Record<string, string> | null {
        if (!customer) return null;
        const info: Record<string, string> = {};
        if (customer.name) info.name = customer.name;
        if (customer.email) info.email = customer.email;
        if (customer.phone) info.phone = customer.phone;
        return Object.keys(info).length > 0 ? info : null;
    }

    // Send an authenticated JSON POST request to a Khalti API endpoint
    private async postToKhalti(endpoint: string, body: Record<string, unknown>): Promise<Response> {
        const headers = { 'Content-Type': 'application/json', Authorization: `Key ${this.secretKey}` };
        return await fetch(`${this.baseUrl}${endpoint}`, { method: 'POST', headers, body: JSON.stringify(body) });
    }

    // Safely parse JSON so non-JSON error responses (like HTML 502 pages) do not crash
    private async parseJson<T>(response: Response): Promise<T | null> {
        try {
            return (await response.json()) as T;
        } catch {
            return null;
        }
    }

    // Convert Khalti-specific status strings into our standard PaymentStatus enum
    private mapStatus(status: KhaltiPaymentStatus | string): PaymentStatus {
        // Normalize casing because Khalti docs vary (e.g. "Partially Refunded" vs "Partially refunded")
        switch (status.toLowerCase()) {
            case KhaltiPaymentStatus.COMPLETED.toLowerCase():
                return PaymentStatus.COMPLETED;
            case KhaltiPaymentStatus.PENDING.toLowerCase():
            case KhaltiPaymentStatus.INITIATED.toLowerCase():
                return PaymentStatus.PENDING;
            case KhaltiPaymentStatus.EXPIRED.toLowerCase():
                return PaymentStatus.EXPIRED;
            case KhaltiPaymentStatus.REFUNDED.toLowerCase():
            case KhaltiPaymentStatus.PARTIALLY_REFUNDED.toLowerCase():
                return PaymentStatus.REFUNDED;
            case KhaltiPaymentStatus.USER_CANCELED.toLowerCase():
                return PaymentStatus.CANCELED;
            default:
                return PaymentStatus.FAILED;
        }
    }
}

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
    DodoCheckoutSessionResponseDto,
    DodoCheckoutSessionStatusResponseDto,
    DodoErrorResponseDto,
    DodoPaymentResponseDto,
    DodoPaymentStatus,
} from '../dto/Dodo/DodoResponseDto';

const DODO_DEV_BASE_URL = 'https://test.dodopayments.com';
const DODO_PROD_BASE_URL = 'https://live.dodopayments.com';

@Injectable()
export class DodoProvider implements PaymentProviderInterface {
    // Identify this provider as Dodo Payments
    readonly method = PaymentProvider.DODO;

    // Logger for Dodo API calls and error diagnostics
    private readonly logger = new Logger(DodoProvider.name);

    // Dodo API base URL and Bearer API key loaded from .env
    private readonly baseUrl: string;
    private readonly apiKey: string;

    constructor(private readonly configService: ConfigService) {
        // Check if the service is running in production mode
        const isProduction = this.configService.get<string>('IS_PRODUCTION') === 'true';
        // Allow optional URL overrides via .env, falling back to official Dodo endpoints
        const configuredUrl = this.configService.get<string>(
            isProduction ? 'DODO_PAYMENT_PROD_URL' : 'DODO_PAYMENT_DEV_URL',
        );
        const defaultUrl = isProduction ? DODO_PROD_BASE_URL : DODO_DEV_BASE_URL;
        this.baseUrl = (configuredUrl || defaultUrl).replace(/\/$/, '');
        // Load the Dodo API key used in Authorization: Bearer header
        this.apiKey = this.configService.getOrThrow<string>('DODO_PAYMENT_API_KEY');
    }

    async initiatePayment(payload: InitiatePaymentPayload, transactionId: string): Promise<InitiatePaymentResult> {
        // Ensure the payment section is present
        if (!payload?.payment) throw new BadRequestException('payment section is required');

        const { payment, customer, app } = payload;

        // Dodo Payments is product-first: require at least one product with a Dodo product_id
        if (!payment.product_details || payment.product_details.length === 0) {
            throw new BadRequestException('payment.product_details with Dodo product_id in identity is required for Dodo Payments');
        }

        // Only send per-item custom amount when explicitly requested (for Pay-What-You-Want products)
        const useCustomAmount = app?.metadata?.use_custom_amount === true;

        // Build Dodo product_cart from payment.product_details
        const productCart = payment.product_details.map((item) => {
            if (!item.identity?.trim()) {
                throw new BadRequestException('Each item in payment.product_details must include a Dodo product_id in identity');
            }
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
                throw new BadRequestException(`Invalid quantity for Dodo product ${item.identity}: must be a positive integer`);
            }
            const cartItem: { product_id: string; quantity: number; amount?: number } = {
                product_id: item.identity.trim(),
                quantity: item.quantity,
            };
            if (useCustomAmount && typeof item.unit_price === 'number' && Number.isFinite(item.unit_price) && item.unit_price > 0) {
                cartItem.amount = Math.round(item.unit_price * 100);
            }
            return cartItem;
        });

        // Build Dodo POST /checkouts payload
        const dodoPayload: Record<string, unknown> = {
            product_cart: productCart,
        };

        // Attach return_url / success_url if provided
        const returnUrl = payment.return_url ?? payment.success_url;
        if (returnUrl) dodoPayload.return_url = returnUrl;

        // Attach billing_currency when explicitly supplied (e.g., USD, EUR)
        if (payment.currency?.trim()) {
            dodoPayload.billing_currency = payment.currency.trim().toUpperCase();
        }

        // Attach customer object only when at least one customer field is supplied
        const customerInfo = this.buildCustomerInfo(customer);
        if (customerInfo) dodoPayload.customer = customerInfo;

        // Attach correlation metadata for reconciliation (only string values per Dodo API expectations)
        const metadata = this.buildMetadata(transactionId, payment.purchase_order_id, payment.purchase_order_name, app?.app_name);
        if (metadata) dodoPayload.metadata = metadata;

        // Send checkout session creation request to Dodo
        const response = await this.requestDodo('POST', '/checkouts', dodoPayload);
        const responseData = await this.parseJson<DodoCheckoutSessionResponseDto | DodoErrorResponseDto>(response);

        // Handle non-2xx or malformed responses from Dodo
        if (!response.ok || !responseData || !('session_id' in responseData) || !('checkout_url' in responseData)) {
            this.logger.error(`Dodo initiate failed (${response.status}): ${JSON.stringify(responseData)}`);
            if (response.status === 400 || response.status === 422) {
                if (responseData) throw new BadRequestException(responseData);
                throw new BadRequestException('Invalid Dodo payment request');
            }
            throw new BadGatewayException('Failed to initiate Dodo payment');
        }

        this.logger.log(`Dodo checkout session initiated for transaction ${transactionId} (session_id: ${responseData.session_id})`);

        return {
            transactionId,
            provider: this.method,
            providerRef: responseData.session_id,
            paymentUrl: responseData.checkout_url,
            rawResponse: responseData,
        };
    }

    async verifyPayment(paymentId: string): Promise<VerifyPaymentResult> {
        // Reject blank ID before calling Dodo
        const trimmedId = paymentId?.trim();
        if (!trimmedId) throw new BadRequestException('paymentId (session_id or pay_id) is required');

        // Route based on Dodo ID prefix: pay_ -> GET /payments/{id}, otherwise GET /checkouts/{id}
        if (trimmedId.startsWith('pay_')) {
            return await this.verifyByPaymentId(trimmedId);
        }
        return await this.verifyByCheckoutSessionId(trimmedId);
    }

    async refundPayment(_paymentId: string, _amount: number): Promise<unknown> {
        // Refund API is not implemented yet
        throw new Error('Dodo refundPayment is not implemented yet');
    }

    // Verify a Dodo payment directly via GET /payments/{payment_id}
    private async verifyByPaymentId(paymentId: string): Promise<VerifyPaymentResult> {
        const response = await this.requestDodo('GET', `/payments/${encodeURIComponent(paymentId)}`);
        const responseData = await this.parseJson<DodoPaymentResponseDto | DodoErrorResponseDto>(response);

        if (!response.ok || !responseData || !('payment_id' in responseData) || !('status' in responseData)) {
            this.logger.error(`Dodo payment verify failed (${response.status}): ${JSON.stringify(responseData)}`);
            if (response.status === 404) throw new NotFoundException(`Dodo payment not found for id: ${paymentId}`);
            throw new BadGatewayException('Failed to verify Dodo payment');
        }

        const isRefunded = responseData.refund_status === 'full' || responseData.refund_status === 'partial';
        const status = responseData.refund_status === 'full' ? PaymentStatus.REFUNDED : this.mapStatus(responseData.status);

        this.logger.log(`Dodo payment verified for ${paymentId} (status: ${responseData.status})`);

        return {
            provider: this.method,
            providerRef: responseData.checkout_session_id ?? responseData.payment_id,
            transactionId: responseData.payment_id,
            status,
            amount: responseData.total_amount / 100,
            fee: this.calculateFee(responseData.total_amount, responseData.settlement_amount),
            refunded: isRefunded,
            rawResponse: responseData,
        };
    }

    // Verify a Dodo checkout session via GET /checkouts/{session_id} and enrich with payment details if available
    private async verifyByCheckoutSessionId(sessionId: string): Promise<VerifyPaymentResult> {
        const response = await this.requestDodo('GET', `/checkouts/${encodeURIComponent(sessionId)}`);
        const responseData = await this.parseJson<DodoCheckoutSessionStatusResponseDto | DodoErrorResponseDto>(response);

        if (!response.ok || !responseData || !('id' in responseData)) {
            this.logger.error(`Dodo checkout verify failed (${response.status}): ${JSON.stringify(responseData)}`);
            if (response.status === 404) throw new NotFoundException(`Dodo checkout session not found for id: ${sessionId}`);
            throw new BadGatewayException('Failed to verify Dodo checkout session');
        }

        // If a payment has already been created for this session, fetch full payment details for exact amount/refunds
        if (responseData.payment_id) {
            const paymentResult = await this.verifyByPaymentId(responseData.payment_id);
            return {
                ...paymentResult,
                providerRef: responseData.id,
            };
        }

        const mappedStatus = responseData.payment_status ? this.mapStatus(responseData.payment_status) : PaymentStatus.PENDING;
        this.logger.log(`Dodo checkout session verified for ${sessionId} (status: ${responseData.payment_status ?? 'pending'})`);

        return {
            provider: this.method,
            providerRef: responseData.id,
            transactionId: null,
            status: mappedStatus,
            amount: 0,
            fee: 0,
            refunded: false,
            rawResponse: responseData,
        };
    }

    // Compute gateway fee from total_amount and settlement_amount when both are present (in smallest unit)
    private calculateFee(totalAmount?: number, settlementAmount?: number): number {
        if (typeof totalAmount !== 'number' || typeof settlementAmount !== 'number') return 0;
        const diff = totalAmount - settlementAmount;
        return diff > 0 ? diff / 100 : 0;
    }

    // Build customer object containing only the provided customer fields
    private buildCustomerInfo(customer: InitiatePaymentPayload['customer']): Record<string, string> | null {
        if (!customer) return null;
        const info: Record<string, string> = {};
        if (customer.name) info.name = customer.name;
        if (customer.email) info.email = customer.email;
        if (customer.phone) info.phone_number = customer.phone;
        return Object.keys(info).length > 0 ? info : null;
    }

    // Build flat string metadata for Dodo checkout correlation
    private buildMetadata(
        transactionId: string,
        purchaseOrderId?: string,
        purchaseOrderName?: string,
        appName?: string,
    ): Record<string, string> {
        const metadata: Record<string, string> = { transaction_id: transactionId };
        if (purchaseOrderId) metadata.purchase_order_id = purchaseOrderId;
        if (purchaseOrderName) metadata.purchase_order_name = purchaseOrderName;
        if (appName) metadata.app_name = appName;
        return metadata;
    }

    // Send an authenticated JSON request to a Dodo API endpoint
    private async requestDodo(method: 'GET' | 'POST', endpoint: string, body?: Record<string, unknown>): Promise<Response> {
        const headers: Record<string, string> = {
            Authorization: `Bearer ${this.apiKey}`,
        };
        const init: RequestInit = { method, headers };
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }
        return await fetch(`${this.baseUrl}${endpoint}`, init);
    }

    // Safely parse JSON so non-JSON error responses (like HTML 502 pages) do not crash
    private async parseJson<T>(response: Response): Promise<T | null> {
        try {
            return (await response.json()) as T;
        } catch {
            return null;
        }
    }

    // Convert Dodo-specific status strings into our standard PaymentStatus enum
    private mapStatus(status: DodoPaymentStatus | string): PaymentStatus {
        switch (status.toLowerCase()) {
            case DodoPaymentStatus.SUCCEEDED:
                return PaymentStatus.COMPLETED;
            case DodoPaymentStatus.CANCELLED:
                return PaymentStatus.CANCELED;
            case DodoPaymentStatus.PROCESSING:
            case DodoPaymentStatus.REQUIRES_CUSTOMER_ACTION:
            case DodoPaymentStatus.REQUIRES_MERCHANT_ACTION:
            case DodoPaymentStatus.REQUIRES_PAYMENT_METHOD:
            case DodoPaymentStatus.REQUIRES_CONFIRMATION:
            case DodoPaymentStatus.REQUIRES_CAPTURE:
            case DodoPaymentStatus.PARTIALLY_CAPTURED:
            case DodoPaymentStatus.PARTIALLY_CAPTURED_AND_CAPTURABLE:
                return PaymentStatus.PENDING;
            case DodoPaymentStatus.FAILED:
            default:
                return PaymentStatus.FAILED;
        }
    }
}

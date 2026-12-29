// supported payment providers in this service
export enum PaymentProvider {
    KHALTI = 'khalti',
    DODO = 'dodo',
    ESEWA = 'esewa',
    PAYPAL = 'paypal',
    STRIPE = 'stripe',
};

// possible states of a payment transaction across all providers
export enum PaymentStatus {
    PENDING = 'PENDING',
    COMPLETED = 'COMPLETED',
    FAILED = 'FAILED',
    CANCELED = 'CANCELED',
    EXPIRED = 'EXPIRED',
    REFUNDED = 'REFUNDED',
};

// breakdown line item (amounts in major currency units, e.g., NPR)
export interface AmountBreakdownItem {
    label: string;
    amount: number;
}

// product line item (prices in major currency units, e.g., NPR)
export interface ProductDetailItem {
    identity: string;
    name: string;
    total_price: number;
    quantity: number;
    unit_price: number;
}

// section 1: payment-related data
export interface PaymentDetails {
    amount: number;
    currency?: string;
    purchase_order_id?: string;
    purchase_order_name?: string;
    return_url?: string;
    website_url?: string;
    success_url?: string;
    failure_url?: string;
    amount_breakdown?: AmountBreakdownItem[];
    product_details?: ProductDetailItem[];
}

// section 2: customer details
export interface CustomerDetails {
    name?: string;
    email?: string;
    phone?: string;
}

// section 3: calling application details and email template config
export interface AppDetails {
    app_name: string;
    email_subject?: string;
    email_template_html_string?: string;
    metadata?: Record<string, unknown>;
}

// structured input payload needed to initiate a payment
export interface InitiatePaymentPayload {
    payment: PaymentDetails;
    customer?: CustomerDetails;
    app?: AppDetails;
}

// standard response returned by any payment provider after initiating payment
export interface InitiatePaymentResult {
    transactionId: string;
    provider: PaymentProvider;
    providerRef: string;
    paymentUrl: string;
    expiresAt?: string;
    rawResponse?: unknown;
};

// standard response returned by any payment provider after verifying payment
export interface VerifyPaymentResult {
    provider: PaymentProvider;
    providerRef: string;
    transactionId: string | null;
    status: PaymentStatus;
    amount: number;
    fee?: number;
    refunded?: boolean;
    rawResponse?: unknown;
};

// common contract that every payment provider (Khalti, eSewa, Stripe, etc.) must implement
export interface PaymentProviderInterface {
    // identifies which provider this class handles
    readonly method: PaymentProvider;

    // start a payment and return a redirect payment URL
    initiatePayment(payload: InitiatePaymentPayload, transactionId: string): Promise<InitiatePaymentResult>;

    // verify payment status directly with the provider and return a standard result
    verifyPayment(paymentId: string): Promise<VerifyPaymentResult>;

    // optional refund method for providers that support refunds
    refundPayment?(paymentId: string, amount: number): Promise<unknown>;
};
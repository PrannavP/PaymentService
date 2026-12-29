// payment statuses returned by Dodo Payments API
export enum DodoPaymentStatus {
    SUCCEEDED = 'succeeded',
    FAILED = 'failed',
    CANCELLED = 'cancelled',
    PROCESSING = 'processing',
    REQUIRES_CUSTOMER_ACTION = 'requires_customer_action',
    REQUIRES_MERCHANT_ACTION = 'requires_merchant_action',
    REQUIRES_PAYMENT_METHOD = 'requires_payment_method',
    REQUIRES_CONFIRMATION = 'requires_confirmation',
    REQUIRES_CAPTURE = 'requires_capture',
    PARTIALLY_CAPTURED = 'partially_captured',
    PARTIALLY_CAPTURED_AND_CAPTURABLE = 'partially_captured_and_capturable',
}

// response shape returned by Dodo POST /checkouts endpoint
export interface DodoCheckoutSessionResponseDto {
    session_id: string;
    checkout_url: string;
}

// response shape returned by Dodo GET /checkouts/{id} endpoint
export interface DodoCheckoutSessionStatusResponseDto {
    id: string;
    created_at?: string;
    customer_email?: string | null;
    customer_name?: string | null;
    payment_id?: string | null;
    payment_status?: DodoPaymentStatus | string | null;
}

// response shape returned by Dodo GET /payments/{payment_id} endpoint
export interface DodoPaymentResponseDto {
    payment_id: string;
    status: DodoPaymentStatus | string;
    total_amount: number;
    settlement_amount?: number;
    currency?: string;
    refund_status?: 'partial' | 'full' | null;
    refunds?: unknown[];
    checkout_session_id?: string | null;
}

// error response shape returned by Dodo on 4xx/5xx failures
export interface DodoErrorResponseDto {
    message?: string;
    code?: string;
    detail?: string;
    error?: string;
}
-- 002: Create PostgreSQL ENUM types for payment providers, statuses, and log events
-- Using DO blocks so re-running against an existing enum will not fail

-- Supported payment gateways
DO $$
BEGIN
    CREATE TYPE payment.payment_provider AS ENUM (
        'khalti',
        'esewa',
        'paypal',
        'stripe'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Standard lifecycle states of a payment transaction
DO $$
BEGIN
    CREATE TYPE payment.payment_status AS ENUM (
        'PENDING',
        'COMPLETED',
        'FAILED',
        'CANCELED',
        'EXPIRED',
        'REFUNDED'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Audit log event types recorded in payment.transaction_logs
DO $$
BEGIN
    CREATE TYPE payment.transaction_log_event AS ENUM (
        'INITIATED',
        'INITIATE_FAILED',
        'VERIFIED',
        'VERIFY_FAILED',
        'REFUNDED',
        'EMAIL_SENT',
        'EMAIL_FAILED'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

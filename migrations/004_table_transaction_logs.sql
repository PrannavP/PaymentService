-- 004: Create append-only audit log table for every payment event and gateway response
-- Keeps full history of initiate/verify/refund/email attempts without overwriting past data

CREATE TABLE IF NOT EXISTS payment.transaction_logs (
    -- Auto-incrementing log entry ID
    id BIGSERIAL PRIMARY KEY,

    -- Reference to the parent transaction
    transaction_id UUID NOT NULL REFERENCES payment.tbl_transactions(id) ON DELETE RESTRICT,

    -- Type of event that happened (INITIATED, VERIFIED, VERIFY_FAILED, etc.)
    event payment.transaction_log_event NOT NULL,

    -- Payment status at the moment this log entry was written
    status payment.payment_status,

    -- Raw JSON payload returned by the gateway or error details
    raw_response JSONB,

    -- Optional human-readable note or error message
    message TEXT,

    -- Timestamp when the event occurred
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
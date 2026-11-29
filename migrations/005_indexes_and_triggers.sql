-- 005: Create lookup indexes and updated_at trigger for payment tables

-- Fast lookup when verifying a payment by gateway reference (e.g., Khalti pidx)
CREATE INDEX IF NOT EXISTS idx_transactions_provider_ref
    ON payment.tbl_transactions (provider, provider_ref)
    WHERE provider_ref IS NOT NULL;

-- Fast lookup by calling app and order ID
CREATE INDEX IF NOT EXISTS idx_transactions_source_order
    ON payment.tbl_transactions (source_app, purchase_order_id);

-- Fast filtering by status and creation time (useful for pending/expired sweeps)
CREATE INDEX IF NOT EXISTS idx_transactions_status_created_at
    ON payment.tbl_transactions (status, created_at DESC);

-- Fast lookup of all audit logs belonging to a transaction
CREATE INDEX IF NOT EXISTS idx_transaction_logs_transaction_id
    ON payment.transaction_logs (transaction_id, created_at DESC);

-- Trigger function to automatically refresh updated_at on every UPDATE
CREATE OR REPLACE FUNCTION payment.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;


-- Attach the updated_at trigger to payment.tbl_transactions (drop first so script is idempotent)
DROP TRIGGER IF EXISTS trg_transactions_set_updated_at ON payment.tbl_transactions;

CREATE TRIGGER trg_transactions_set_updated_at
    BEFORE UPDATE ON payment.tbl_transactions
    FOR EACH ROW
    EXECUTE FUNCTION payment.set_updated_at();

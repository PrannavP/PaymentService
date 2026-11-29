-- 006: Create HTTP activity log table to record every incoming request and outgoing response

CREATE TABLE IF NOT EXISTS payment.tbl_activity_log (
    -- Auto-incrementing activity log ID
    id BIGSERIAL PRIMARY KEY,

    -- HTTP method (GET, POST, PUT, PATCH, DELETE, etc.)
    method VARCHAR(10) NOT NULL,

    -- Full request path including query string
    path TEXT NOT NULL,

    -- HTTP response status code (e.g., 200, 201, 400, 500)
    status_code INTEGER NOT NULL,

    -- Total request handling duration in milliseconds
    duration_ms INTEGER NOT NULL DEFAULT 0,

    -- Client IP address
    ip_address VARCHAR(64),

    -- Client User-Agent header
    user_agent TEXT,

    -- Sanitized request headers (sensitive headers redacted)
    request_headers JSONB,

    -- Parsed URL query parameters
    request_query JSONB,

    -- Request body payload
    request_body JSONB,

    -- Outgoing response body payload
    response_body JSONB,

    -- Optional error message when status_code >= 400
    error_message TEXT,

    -- Timestamp when the request finished
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for common activity log queries (recent logs, endpoint filtering, error lookup)
CREATE INDEX IF NOT EXISTS idx_activity_log_created_at
    ON payment.tbl_activity_log (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_log_method_path
    ON payment.tbl_activity_log (method, path);

CREATE INDEX IF NOT EXISTS idx_activity_log_status_code
    ON payment.tbl_activity_log (status_code, created_at DESC);

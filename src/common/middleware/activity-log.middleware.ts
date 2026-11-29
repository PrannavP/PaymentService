import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { DatabaseService } from '../../database/database.service';

// Header names that must be redacted before writing to the database
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key']);

@Injectable()
export class ActivityLogMiddleware implements NestMiddleware {
    // Logger for non-fatal activity log write errors
    private readonly logger = new Logger(ActivityLogMiddleware.name);

    constructor(private readonly databaseService: DatabaseService) {}

    use(req: Request, res: Response, next: NextFunction): void {
        // Resolve the requested URL path
        const path = req.originalUrl ? req.originalUrl : req.url;

        // Skip Swagger UI assets and browser favicon requests
        if (path.startsWith('/swagger') || path === '/favicon.ico') {
            next();
            return;
        }

        // Capture start time and prepare variable to store response body
        const startedAt = Date.now();
        let capturedResponseBody: unknown = null;

        // Wrap res.send to capture outgoing response payload before sending
        const originalSend = res.send.bind(res);
        res.send = ((body?: unknown): Response => {
            capturedResponseBody = body;
            return originalSend(body);
        }) as Response['send'];

        // Write activity log row once the HTTP response finishes
        res.on('finish', () => {
            const durationMs = Date.now() - startedAt;
            const statusCode = res.statusCode;
            const parsedResponseBody = this.parseBody(capturedResponseBody);
            const errorMessage = statusCode >= 400 ? this.extractErrorMessage(parsedResponseBody) : null;
            const userAgent = req.get('user-agent');
            const hasQuery = req.query && Object.keys(req.query).length > 0;
            const hasBody = req.body !== undefined && req.body !== null;

            void this.persistActivityLog({
                method: req.method,
                path,
                statusCode,
                durationMs,
                ipAddress: this.getClientIp(req),
                userAgent: userAgent ?? null,
                requestHeaders: this.sanitizeHeaders(req.headers),
                requestQuery: hasQuery ? req.query : null,
                requestBody: hasBody ? this.parseBody(req.body) : null,
                responseBody: parsedResponseBody,
                errorMessage,
            });
        });

        // Continue to the next middleware or route handler
        next();
    }

    // Insert the captured HTTP request/response into payment.tbl_activity_log
    private async persistActivityLog(entry: {
        method: string;
        path: string;
        statusCode: number;
        durationMs: number;
        ipAddress: string | null;
        userAgent: string | null;
        requestHeaders: Record<string, unknown>;
        requestQuery: unknown;
        requestBody: unknown;
        responseBody: unknown;
        errorMessage: string | null;
    }): Promise<void> {
        try {
            const sql = `
                INSERT INTO payment.tbl_activity_log (
                    method, path, status_code, duration_ms, ip_address, user_agent,
                    request_headers, request_query, request_body, response_body, error_message
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            `;
            await this.databaseService.query(sql, [
                entry.method,
                entry.path,
                entry.statusCode,
                entry.durationMs,
                entry.ipAddress,
                entry.userAgent,
                JSON.stringify(entry.requestHeaders),
                entry.requestQuery ? JSON.stringify(entry.requestQuery) : null,
                entry.requestBody ? JSON.stringify(entry.requestBody) : null,
                entry.responseBody ? JSON.stringify(entry.responseBody) : null,
                entry.errorMessage,
            ]);
        } catch (error) {
            // Never disrupt HTTP responses if activity logging fails
            const msg = error instanceof Error ? error.message : String(error);
            this.logger.error(`Failed to write activity log for ${entry.method} ${entry.path}: ${msg}`);
        }
    }

    // Extract client IP from x-forwarded-for header or req.ip
    private getClientIp(req: Request): string | null {
        const forwarded = req.headers['x-forwarded-for'];
        if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
        if (Array.isArray(forwarded) && forwarded.length > 0) return forwarded[0];
        if (req.ip) return req.ip;
        return null;
    }

    // Copy request headers while redacting sensitive tokens and cookies
    private sanitizeHeaders(headers: Request['headers']): Record<string, unknown> {
        const sanitized: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(headers)) {
            if (value === undefined) continue;
            sanitized[key] = SENSITIVE_HEADERS.has(key.toLowerCase()) ? '[REDACTED]' : value;
        }
        return sanitized;
    }

    // Safely convert Buffer, JSON string, object, or primitive body into a JSON-storable value
    private parseBody(body: unknown): unknown {
        if (body === undefined || body === null) return null;
        if (Buffer.isBuffer(body)) return this.tryParseJsonString(body.toString('utf8'));
        if (typeof body === 'string') return this.tryParseJsonString(body);
        if (typeof body === 'object') return body;
        if (typeof body === 'number' || typeof body === 'boolean' || typeof body === 'bigint') return { raw: String(body) };
        return null;
    }

    // Parse a JSON string or wrap plain text as { raw }
    private tryParseJsonString(text: string): unknown {
        if (!text.trim()) return null;
        try {
            return JSON.parse(text) as unknown;
        } catch {
            return { raw: text };
        }
    }

    // Extract a readable error message from 4xx/5xx JSON error responses
    private extractErrorMessage(responseBody: unknown): string | null {
        if (!responseBody || typeof responseBody !== 'object') return null;
        const record = responseBody as Record<string, unknown>;
        if (typeof record.message === 'string') return record.message;
        if (Array.isArray(record.message)) return record.message.map(String).join('; ');
        if (typeof record.error === 'string') return record.error;
        return null;
    }
}

import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import {
    InitiatePaymentPayload,
    PaymentProvider,
    PaymentStatus,
    VerifyPaymentResult,
} from './interface/payment-provider.interface';

// Allowed audit event names matching PostgreSQL payment.transaction_log_event enum
export type TransactionLogEvent =
    | 'INITIATED'
    | 'INITIATE_FAILED'
    | 'VERIFIED'
    | 'VERIFY_FAILED'
    | 'REFUNDED'
    | 'EMAIL_SENT'
    | 'EMAIL_FAILED';

// Minimal transaction row returned when looking up by provider reference
export interface TransactionRecord {
    id: string;
    source_app: string;
    purchase_order_id: string;
    purchase_order_name: string;
    provider: PaymentProvider;
    provider_ref: string | null;
    status: PaymentStatus;
}

@Injectable()
export class PaymentRepository {
    // Logger for non-fatal snapshot logging failures
    private readonly logger = new Logger(PaymentRepository.name);

    constructor(private readonly databaseService: DatabaseService) {}

    // Insert initial PENDING transaction into payment.tbl_transactions and snapshot into payment.tbl_payment_log
    async createTransaction(transactionId: string, paymentMethod: PaymentProvider, payload: InitiatePaymentPayload): Promise<void> {
        // Extract calling app name and order fields (already validated by PaymentService)
        const sourceApp = payload.app!.app_name.trim();
        const purchaseOrderId = payload.payment.purchase_order_id!.trim();
        const purchaseOrderName = payload.payment.purchase_order_name!.trim();
        // Let PostgreSQL use its column default ('NPR') when currency is not provided
        const currency = payload.payment.currency ? payload.payment.currency.trim() : null;
        // Use caller-supplied idempotency_key from app.metadata if present, otherwise use transactionId
        const idempotencyKey = this.extractIdempotencyKey(payload, transactionId);

        // Combine app metadata with breakdown and product details for JSONB storage
        const metadata: Record<string, unknown> = { ...payload.app?.metadata };
        if (payload.payment.amount_breakdown) metadata.amount_breakdown = payload.payment.amount_breakdown;
        if (payload.payment.product_details) metadata.product_details = payload.payment.product_details;

        // Insert the new PENDING transaction row
        const sql = `
            INSERT INTO payment.tbl_transactions (
                id, source_app, purchase_order_id, purchase_order_name,
                idempotency_key, provider, amount, currency, status,
                customer_name, customer_email, customer_phone, metadata
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, 'NPR'), $9, $10, $11, $12, $13)
        `;
        await this.databaseService.query(sql, [
            transactionId,
            sourceApp,
            purchaseOrderId,
            purchaseOrderName,
            idempotencyKey,
            paymentMethod,
            payload.payment.amount,
            currency,
            PaymentStatus.PENDING,
            payload.customer?.name ?? null,
            payload.customer?.email ?? null,
            payload.customer?.phone ?? null,
            JSON.stringify(metadata),
        ]);

        // Append initial row snapshot into payment.tbl_payment_log
        await this.appendPaymentLogSnapshot(transactionId);
    }

    // Update transaction with provider reference/URL after gateway initiate succeeds
    async markTransactionInitiated(
        transactionId: string,
        data: { providerRef: string; paymentUrl: string; expiresAt?: string; rawResponse?: unknown },
    ): Promise<void> {
        // Store provider reference (e.g., Khalti pidx), checkout URL, and expiry
        const sql = `UPDATE payment.tbl_transactions SET provider_ref = $2, payment_url = $3, expires_at = $4 WHERE id = $1`;
        await this.databaseService.query(sql, [transactionId, data.providerRef, data.paymentUrl, data.expiresAt ?? null]);

        // Append updated snapshot to payment.tbl_payment_log
        await this.appendPaymentLogSnapshot(transactionId);

        // Record INITIATED event in payment.transaction_logs
        await this.addTransactionLog({
            transactionId,
            event: 'INITIATED',
            status: PaymentStatus.PENDING,
            rawResponse: data.rawResponse,
            message: 'Payment initiated with provider',
        });
    }

    // Mark transaction as FAILED when gateway initiate call fails
    async markTransactionInitiateFailed(transactionId: string, data: { rawResponse?: unknown; message: string }): Promise<void> {
        // Update transaction status to FAILED
        await this.databaseService.query(`UPDATE payment.tbl_transactions SET status = $2 WHERE id = $1`, [transactionId, PaymentStatus.FAILED]);

        // Append failed snapshot to payment.tbl_payment_log
        await this.appendPaymentLogSnapshot(transactionId);

        // Record INITIATE_FAILED event in payment.transaction_logs
        await this.addTransactionLog({
            transactionId,
            event: 'INITIATE_FAILED',
            status: PaymentStatus.FAILED,
            rawResponse: data.rawResponse,
            message: data.message,
        });
    }

    // Look up a transaction by gateway provider and provider reference (e.g., Khalti pidx)
    async findByProviderRef(provider: PaymentProvider, providerRef: string): Promise<TransactionRecord | null> {
        const sql = `
            SELECT id, source_app, purchase_order_id, purchase_order_name, provider, provider_ref, status
            FROM payment.tbl_transactions
            WHERE provider = $1 AND provider_ref = $2
            ORDER BY created_at DESC
            LIMIT 1
        `;
        const result = await this.databaseService.query<TransactionRecord>(sql, [provider, providerRef]);
        return result.rows[0] ?? null;
    }

    // Update transaction state after provider verification succeeds
    async recordVerificationResult(transactionId: string, result: VerifyPaymentResult): Promise<void> {
        // Persist verified status, gateway transaction ID, fee, and refunded flag
        const sql = `
            UPDATE payment.tbl_transactions
            SET status = $2,
                provider_transaction_id = COALESCE($3, provider_transaction_id),
                fee = COALESCE($4, fee),
                refunded = COALESCE($5, refunded)
            WHERE id = $1
        `;
        await this.databaseService.query(sql, [
            transactionId,
            result.status,
            result.transactionId,
            result.fee ?? 0,
            result.refunded ?? false,
        ]);

        // Append updated snapshot to payment.tbl_payment_log
        await this.appendPaymentLogSnapshot(transactionId);

        // Record VERIFIED or REFUNDED event in payment.transaction_logs
        const event: TransactionLogEvent = result.status === PaymentStatus.REFUNDED ? 'REFUNDED' : 'VERIFIED';
        await this.addTransactionLog({
            transactionId,
            event,
            status: result.status,
            rawResponse: result.rawResponse,
            message: `Payment verified with status ${result.status}`,
        });
    }

    // Append an audit event entry into payment.transaction_logs
    async addTransactionLog(input: {
        transactionId: string;
        event: TransactionLogEvent;
        status?: PaymentStatus;
        rawResponse?: unknown;
        message?: string;
    }): Promise<void> {
        // Serialize rawResponse only when provided
        const rawJson = input.rawResponse !== undefined ? JSON.stringify(input.rawResponse) : null;
        const sql = `
            INSERT INTO payment.transaction_logs (transaction_id, event, status, raw_response, message)
            VALUES ($1, $2, $3, $4, $5)
        `;
        await this.databaseService.query(sql, [
            input.transactionId,
            input.event,
            input.status ?? null,
            rawJson,
            input.message ?? null,
        ]);
    }

    // Read optional custom idempotency_key from app.metadata, falling back to transactionId
    private extractIdempotencyKey(payload: InitiatePaymentPayload, transactionId: string): string {
        const key = payload.app?.metadata?.idempotency_key;
        if (typeof key === 'string' && key.trim().length > 0) return key.trim();
        return transactionId;
    }

    // Copy the current row of payment.tbl_transactions into append-only payment.tbl_payment_log
    private async appendPaymentLogSnapshot(transactionId: string): Promise<void> {
        try {
            const sql = `INSERT INTO payment.tbl_payment_log SELECT * FROM payment.tbl_transactions WHERE id = $1`;
            await this.databaseService.query(sql, [transactionId]);
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this.logger.error(`Failed to append snapshot to payment.tbl_payment_log for ${transactionId}: ${msg}`);
        }
    }
}

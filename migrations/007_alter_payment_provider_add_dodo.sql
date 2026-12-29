-- 007: Add 'dodo' to payment.payment_provider enum
ALTER TYPE payment.payment_provider ADD VALUE IF NOT EXISTS 'dodo';

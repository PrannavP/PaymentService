// single source of truth for all email template keywords supported by PaymentService
// consuming applications (e.g., AcmeStore) should use these {{keyword}} placeholders in their HTML templates
export const EMAIL_TEMPLATE_KEYWORDS = {
    // customer details
    customer_name: '{{customer_name}}',
    customer_email: '{{customer_email}}',
    customer_phone: '{{customer_phone}}',

    // payment & order details
    amount: '{{amount}}',
    currency: '{{currency}}',
    purchase_order_id: '{{purchase_order_id}}',
    purchase_order_name: '{{purchase_order_name}}',
    payment_method: '{{payment_method}}',
    payment_url: '{{payment_url}}',
    payment_status: '{{payment_status}}',
    transaction_id: '{{transaction_id}}',
    provider_ref: '{{provider_ref}}',
    expires_at: '{{expires_at}}',
    fee: '{{fee}}',

    // application details
    app_name: '{{app_name}}',
    website_url: '{{website_url}}',
    year: '{{year}}',
} as const;

export type EmailTemplateKeyword = keyof typeof EMAIL_TEMPLATE_KEYWORDS;

export type EmailTemplateVariables = Partial<
    Record<EmailTemplateKeyword, string | number | null | undefined>
>;

export interface EmailTemplateKeywordDefinition {
    keyword: EmailTemplateKeyword;
    placeholder: string;
    description: string;
    example: string;
}

// structured metadata for Swagger / API consumers to discover supported keywords
export const EMAIL_TEMPLATE_KEYWORD_DEFINITIONS: EmailTemplateKeywordDefinition[] =
    [
        {
            keyword: 'customer_name',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.customer_name,
            description: 'Full name of the customer',
            example: 'John Doe',
        },
        {
            keyword: 'customer_email',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.customer_email,
            description: 'Email address of the customer',
            example: 'john.doe@example.com',
        },
        {
            keyword: 'customer_phone',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.customer_phone,
            description: 'Phone number of the customer',
            example: '9800000001',
        },
        {
            keyword: 'amount',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.amount,
            description: 'Payment amount in major currency units (e.g., NPR)',
            example: '1000',
        },
        {
            keyword: 'currency',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.currency,
            description: 'ISO currency code for the payment (defaults to NPR)',
            example: 'NPR',
        },
        {
            keyword: 'purchase_order_id',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.purchase_order_id,
            description: 'Unique order or invoice ID from the calling app',
            example: 'ORDER-12345',
        },
        {
            keyword: 'purchase_order_name',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.purchase_order_name,
            description: 'Human-readable product or subscription plan name',
            example: 'Pro Plan',
        },
        {
            keyword: 'payment_method',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.payment_method,
            description: 'Selected payment gateway (e.g., khalti, esewa)',
            example: 'khalti',
        },
        {
            keyword: 'payment_url',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.payment_url,
            description: 'Hosted checkout URL returned by the payment provider',
            example: 'https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB',
        },
        {
            keyword: 'payment_status',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.payment_status,
            description:
                'Normalized payment status (PENDING, COMPLETED, FAILED, CANCELED, EXPIRED, REFUNDED)',
            example: 'COMPLETED',
        },
        {
            keyword: 'transaction_id',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.transaction_id,
            description:
                'Internal PaymentService transaction UUID or gateway transaction ID',
            example: '550e8400-e29b-41d4-a716-446655440000',
        },
        {
            keyword: 'provider_ref',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.provider_ref,
            description: 'Provider reference ID (e.g., Khalti pidx)',
            example: 'bZQLD9wRVWo4CdESSfuSsB',
        },
        {
            keyword: 'expires_at',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.expires_at,
            description: 'ISO timestamp when the payment link expires',
            example: '2026-11-29T12:30:00+05:45',
        },
        {
            keyword: 'fee',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.fee,
            description: 'Gateway transaction fee in major currency units',
            example: '0',
        },
        {
            keyword: 'app_name',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.app_name,
            description: 'Name of the calling application (e.g., AcmeStore)',
            example: 'AcmeStore',
        },
        {
            keyword: 'website_url',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.website_url,
            description: 'Merchant or calling application website URL',
            example: 'https://acmestore.example.com/',
        },
        {
            keyword: 'year',
            placeholder: EMAIL_TEMPLATE_KEYWORDS.year,
            description: 'Current 4-digit year (auto-populated if omitted)',
            example: '2026',
        },
    ];

const URL_KEYWORDS = new Set<string>(['payment_url', 'website_url']);

// escape HTML special characters to prevent injection in rendered email bodies
function escapeHtmlValue(value: string, isUrl: boolean): string {
    if (isUrl) {
        return value
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Replace supported {{keyword}} placeholders in a template string with actual values.
 * Unrecognized placeholders are left intact so template authors can spot typos.
 */
export function renderEmailTemplate(
    template: string,
    variables: EmailTemplateVariables,
    options: { escapeHtml?: boolean } = {},
): string {
    const { escapeHtml = true } = options;

    // auto-fill current year when not explicitly provided
    const resolvedVariables: EmailTemplateVariables = {
        year: new Date().getFullYear(),
        ...variables,
    };

    return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (match, key: string) => {
        if (!(key in EMAIL_TEMPLATE_KEYWORDS)) {
            return match;
        }

        const rawValue = resolvedVariables[key as EmailTemplateKeyword];
        if (rawValue === null || rawValue === undefined) {
            return '';
        }

        const stringValue = String(rawValue);
        return escapeHtml
            ? escapeHtmlValue(stringValue, URL_KEYWORDS.has(key))
            : stringValue;
    });
}

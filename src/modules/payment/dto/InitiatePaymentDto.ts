import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentProvider } from '../interface/payment-provider.interface';
import type {
    AmountBreakdownItem,
    AppDetails,
    CustomerDetails,
    InitiatePaymentPayload,
    PaymentDetails,
    ProductDetailItem,
} from '../interface/payment-provider.interface';

export class AmountBreakdownItemDto implements AmountBreakdownItem {
    @ApiProperty({
        description: 'Label for the breakdown item (e.g., Subtotal, VAT)',
        example: 'Subscription Fee',
    })
    label: string;

    @ApiProperty({
        description: 'Breakdown amount in major currency units (e.g., NPR)',
        example: 885,
    })
    amount: number;
}

export class ProductDetailItemDto implements ProductDetailItem {
    @ApiProperty({
        description: 'Unique product or plan identifier',
        example: 'PLAN-PRO',
    })
    identity: string;

    @ApiProperty({
        description: 'Product or plan display name',
        example: 'Pro Plan',
    })
    name: string;

    @ApiProperty({
        description: 'Total price in major currency units (e.g., NPR)',
        example: 1000,
    })
    total_price: number;

    @ApiProperty({
        description: 'Quantity of the product',
        example: 1,
    })
    quantity: number;

    @ApiProperty({
        description: 'Unit price in major currency units (e.g., NPR)',
        example: 1000,
    })
    unit_price: number;
}

export class PaymentDetailsDto implements PaymentDetails {
    @ApiProperty({
        description: 'Total payable amount in major currency units (e.g., NPR)',
        example: 1000,
    })
    amount: number;

    @ApiPropertyOptional({
        description: 'Three-letter ISO currency code (defaults to NPR)',
        example: 'NPR',
    })
    currency?: string;

    @ApiPropertyOptional({
        description: 'Unique order or invoice ID from the calling application',
        example: 'ORDER-12345',
    })
    purchase_order_id?: string;

    @ApiPropertyOptional({
        description: 'Human-readable product or subscription plan name',
        example: 'Pro Subscription',
    })
    purchase_order_name?: string;

    @ApiPropertyOptional({
        description:
            'Callback URL where the payment provider redirects after payment (used by Khalti)',
        example: 'http://localhost:5173/payment/khalti/verify',
    })
    return_url?: string;

    @ApiPropertyOptional({
        description: 'Base website URL of the calling application',
        example: 'http://localhost:5173/',
    })
    website_url?: string;

    @ApiPropertyOptional({
        description:
            'Redirect URL on successful payment (used by gateways like eSewa)',
        example: 'http://localhost:5173/payment/success',
    })
    success_url?: string;

    @ApiPropertyOptional({
        description:
            'Redirect URL on failed payment (used by gateways like eSewa)',
        example: 'http://localhost:5173/payment/failure',
    })
    failure_url?: string;

    @ApiPropertyOptional({
        description:
            'Optional itemized amount breakdown (sum must equal payment.amount)',
        type: [AmountBreakdownItemDto],
        example: [
            { label: 'Subscription Fee', amount: 885 },
            { label: 'VAT (13%)', amount: 115 },
        ],
    })
    amount_breakdown?: AmountBreakdownItemDto[];

    @ApiPropertyOptional({
        description: 'Optional list of product details included in the order',
        type: [ProductDetailItemDto],
        example: [
            {
                identity: 'PLAN-PRO',
                name: 'Pro Plan',
                total_price: 1000,
                quantity: 1,
                unit_price: 1000,
            },
        ],
    })
    product_details?: ProductDetailItemDto[];
}

export class CustomerDetailsDto implements CustomerDetails {
    @ApiPropertyOptional({
        description: 'Customer full name',
        example: 'John Doe',
    })
    name?: string;

    @ApiPropertyOptional({
        description: 'Customer email address',
        example: 'john.doe@example.com',
    })
    email?: string;

    @ApiPropertyOptional({
        description: 'Customer phone number',
        example: '9800000001',
    })
    phone?: string;
}

export class AppDetailsDto implements AppDetails {
    @ApiProperty({
        description: 'Identifier/name of the calling application',
        example: 'AcmeStore',
    })
    app_name: string;

    @ApiPropertyOptional({
        description:
            'Optional email subject line (supports {{keyword}} placeholders)',
        example: 'Payment Link for {{purchase_order_name}} - {{app_name}}',
    })
    email_subject?: string;

    @ApiPropertyOptional({
        description:
            'HTML email template string managed by the calling app. PaymentService replaces supported {{keyword}} placeholders before sending.',
        example:
            '<div><h2>Hello {{customer_name}},</h2><p>Your payment of {{currency}} {{amount}} for <strong>{{purchase_order_name}}</strong> ({{purchase_order_id}}) is ready.</p><p><a href="{{payment_url}}">Complete Payment</a></p><p>Regards, {{app_name}}</p></div>',
    })
    email_template_html_string?: string;

    @ApiPropertyOptional({
        description:
            'Extra application-specific context (e.g., tenant_id, subscription_id)',
        type: Object,
        example: {
            tenant_id: 'tenant-001',
            subscription_id: 'sub-123',
        },
    })
    metadata?: Record<string, unknown>;
}

export class InitiatePaymentPayloadDto implements InitiatePaymentPayload {
    @ApiProperty({
        description:
            'Payment-related fields (amount, URLs, purchase order, breakdown, products)',
        type: PaymentDetailsDto,
    })
    payment: PaymentDetailsDto;

    @ApiPropertyOptional({
        description: 'Customer contact information',
        type: CustomerDetailsDto,
    })
    customer?: CustomerDetailsDto;

    @ApiPropertyOptional({
        description:
            'Calling application metadata and custom HTML email template',
        type: AppDetailsDto,
    })
    app?: AppDetailsDto;
}

export class InitiatePaymentDto {
    // structured payment payload divided into payment, customer, and app sections
    @ApiProperty({
        description: 'Structured payment payload divided into sections',
        type: InitiatePaymentPayloadDto,
    })
    payload: InitiatePaymentPayloadDto;

    // chosen payment gateway (e.g., khalti)
    @ApiProperty({
        description: 'Payment method',
        enum: PaymentProvider,
        example: PaymentProvider.KHALTI,
    })
    paymentMethod: PaymentProvider;
}

import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { PaymentService } from './payment.service';
import { InitiatePaymentDto } from './dto/InitiatePaymentDto';
import { VerifyPaymentDto } from './dto/VerifyPaymentDto';
import type { InitiatePaymentResult, VerifyPaymentResult } from './interface/payment-provider.interface';
import type { EmailTemplateKeywordDefinition } from '../mailer/email-template.constants';

@Controller('payment')
export class PaymentController {
    // Inject PaymentService to handle payment logic
    constructor(private readonly paymentService: PaymentService) {}

    // HTTP endpoint to initiate a payment with structured payload
    @Post('initiate-payment')
    @ApiOperation({ summary: 'Initiate a payment with a structured payload (payment, customer, app)' })
    async initiatePayment(@Body() data: InitiatePaymentDto): Promise<InitiatePaymentResult> {
        // Forward payload and payment method to PaymentService
        return await this.paymentService.initiatePayment(data.payload, data.paymentMethod);
    }

    // HTTP endpoint to verify a payment status with the selected gateway
    @Post('verify-payment')
    @ApiOperation({ summary: 'Verify a payment status with the selected payment provider' })
    async verifyPayment(@Body() data: VerifyPaymentDto): Promise<VerifyPaymentResult> {
        // Forward payment ID and payment method to PaymentService
        return await this.paymentService.verifyPayment(data.paymentId, data.paymentMethod);
    }

    // HTTP endpoint for consuming apps to inspect available email template keywords
    @Get('email-keywords')
    @ApiOperation({ summary: 'List all available {{keyword}} placeholders supported in app.email_template_html_string' })
    getEmailTemplateKeywords(): EmailTemplateKeywordDefinition[] {
        // Return the shared list of email template keyword definitions
        return this.paymentService.getEmailTemplateKeywords();
    }
}

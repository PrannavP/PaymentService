import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import {
    EMAIL_TEMPLATE_KEYWORD_DEFINITIONS,
    EmailTemplateKeywordDefinition,
    EmailTemplateVariables,
    renderEmailTemplate,
} from './email-template.constants';

@Injectable()
export class EmailService {
    // Resend SDK client, logger, and verified sender email
    private readonly resend: Resend;
    private readonly logger = new Logger(EmailService.name);
    private readonly from: string;

    constructor(private readonly configService: ConfigService) {
        // Initialize Resend client and sender address from .env
        this.resend = new Resend(this.configService.getOrThrow<string>('RESEND_API_KEY'));
        this.from = this.configService.getOrThrow<string>('MAIL_FROM');
    }

    // Return the list of supported email template keywords for consuming apps
    getAvailableKeywords(): EmailTemplateKeywordDefinition[] {
        return EMAIL_TEMPLATE_KEYWORD_DEFINITIONS;
    }

    // Replace {{keyword}} placeholders in an HTML email template with HTML escaping
    renderTemplate(templateHtml: string, variables: EmailTemplateVariables): string {
        return renderEmailTemplate(templateHtml, variables, { escapeHtml: true });
    }

    // Replace {{keyword}} placeholders in a plain-text email subject
    renderSubject(subjectTemplate: string, variables: EmailTemplateVariables): string {
        return renderEmailTemplate(subjectTemplate, variables, { escapeHtml: false });
    }

    // Render subject and HTML template using keywords, then send via Resend
    async sendTemplatedEmail(to: string, subjectTemplate: string, templateHtml: string, variables: EmailTemplateVariables) {
        const subject = this.renderSubject(subjectTemplate, variables);
        const html = this.renderTemplate(templateHtml, variables);
        return await this.sendEmail(to, subject, html);
    }

    // Send a raw HTML email via Resend
    async sendEmail(to: string, subject: string, html: string) {
        const { data, error } = await this.resend.emails.send({ from: this.from, to, subject, html });

        if (error) {
            this.logger.error(`Email sending failed: ${error.message}`);
            throw new InternalServerErrorException('Failed to send email');
        }

        this.logger.log(`Email sent successfully: ${data.id}`);
        return data;
    }
}

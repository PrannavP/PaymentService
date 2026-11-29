import { describe, expect, it } from 'vitest';
import {
    EMAIL_TEMPLATE_KEYWORDS,
    renderEmailTemplate,
} from './email-template.constants';

describe('renderEmailTemplate', () => {
    it('should replace supported keywords including whitespace variants', () => {
        const template =
            '<h1>Hello {{customer_name}}</h1><p>Pay {{ currency }} {{amount}} for {{purchase_order_name}} ({{app_name}})</p><a href="{{payment_url}}">Pay</a>';

        const rendered = renderEmailTemplate(template, {
            customer_name: 'Prannav',
            currency: 'NPR',
            amount: 1000,
            purchase_order_name: 'Pro Plan',
            app_name: 'AcmeStore',
            payment_url: 'https://test-pay.khalti.com/?pidx=abc&ref=1',
        });

        expect(rendered).toBe(
            '<h1>Hello Prannav</h1><p>Pay NPR 1000 for Pro Plan (AcmeStore)</p><a href="https://test-pay.khalti.com/?pidx=abc&ref=1">Pay</a>',
        );
    });

    it('should HTML-escape text values by default to prevent injection', () => {
        const rendered = renderEmailTemplate(
            '<p>Hi {{customer_name}}</p>',
            { customer_name: '<script>alert("x")</script>' },
        );

        expect(rendered).toBe(
            '<p>Hi &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>',
        );
    });

    it('should not HTML-escape when escapeHtml is false (e.g., email subjects)', () => {
        const rendered = renderEmailTemplate(
            'Order {{purchase_order_name}} & Receipt',
            { purchase_order_name: 'HR & Payroll' },
            { escapeHtml: false },
        );

        expect(rendered).toBe('Order HR & Payroll & Receipt');
    });

    it('should leave unknown placeholders intact and replace missing known keywords with empty string', () => {
        const rendered = renderEmailTemplate(
            'Hi {{customer_name}}, phone: {{customer_phone}}, unknown: {{not_a_keyword}}',
            { customer_name: 'Sita' },
        );

        expect(rendered).toBe('Hi Sita, phone: , unknown: {{not_a_keyword}}');
    });

    it('should auto-populate {{year}} when omitted', () => {
        const rendered = renderEmailTemplate(
            `Copyright ${EMAIL_TEMPLATE_KEYWORDS.year} {{app_name}}`,
            { app_name: 'AcmeStore' },
        );

        expect(rendered).toBe(
            `Copyright ${new Date().getFullYear()} AcmeStore`,
        );
    });
});

import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';
import { PaymentService } from './payment.service';
import { KhaltiProvider } from './providers/khalti.provider';
import { DodoProvider } from './providers/dodo.provider';
import { PaymentRepository } from './payment.repository';
import { EmailService } from '../mailer/mailer.service';
import {
    PaymentProvider,
    PaymentStatus,
} from './interface/payment-provider.interface';

describe('PaymentService', () => {
    let service: PaymentService;

    // mock KhaltiProvider so unit tests do not make real HTTP calls
    const mockKhaltiProvider = {
        method: PaymentProvider.KHALTI,
        initiatePayment: vi.fn(),
        verifyPayment: vi.fn(),
    };

    // mock DodoProvider so unit tests do not make real HTTP calls
    const mockDodoProvider = {
        method: PaymentProvider.DODO,
        initiatePayment: vi.fn(),
        verifyPayment: vi.fn(),
    };

    // mock PaymentRepository so unit tests do not require a live DB
    const mockPaymentRepository = {
        createTransaction: vi.fn().mockResolvedValue(undefined),
        markTransactionInitiated: vi.fn().mockResolvedValue(undefined),
        markTransactionInitiateFailed: vi.fn().mockResolvedValue(undefined),
        findByProviderRef: vi.fn().mockResolvedValue(null),
        recordVerificationResult: vi.fn().mockResolvedValue(undefined),
        addTransactionLog: vi.fn().mockResolvedValue(undefined),
    };

    // mock EmailService so unit tests do not send real emails
    const mockEmailService = {
        sendTemplatedEmail: vi.fn(),
    };

    beforeEach(async () => {
        // reset mock call history before each test
        vi.clearAllMocks();

        // create testing module with PaymentService and mocked providers
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                PaymentService,
                {
                    provide: KhaltiProvider,
                    useValue: mockKhaltiProvider,
                },
                {
                    provide: DodoProvider,
                    useValue: mockDodoProvider,
                },
                {
                    provide: PaymentRepository,
                    useValue: mockPaymentRepository,
                },
                {
                    provide: EmailService,
                    useValue: mockEmailService,
                },
            ],
        }).compile();

        service = module.get<PaymentService>(PaymentService);
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });

    it('should persist transaction, call KhaltiProvider, and mark initiated', async () => {
        // arrange a fake Khalti initiate response
        const expectedResult = {
            transactionId: 'tx-123',
            provider: PaymentProvider.KHALTI,
            providerRef: 'pidx-123',
            paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-123',
        };
        mockKhaltiProvider.initiatePayment.mockResolvedValue(expectedResult);

        const payload = {
            payment: {
                amount: 1000,
                purchase_order_id: 'ORDER-1',
                purchase_order_name: 'Pro Plan',
                return_url: 'http://localhost:5173/payment/verify',
                website_url: 'http://localhost:5173/',
            },
            app: { app_name: 'AcmeStore' },
        };

        // act
        const result = await service.initiatePayment(
            payload,
            PaymentProvider.KHALTI,
        );

        // assert DB persistence + provider call
        expect(mockPaymentRepository.createTransaction).toHaveBeenCalledWith(
            expect.any(String),
            PaymentProvider.KHALTI,
            payload,
        );
        expect(mockKhaltiProvider.initiatePayment).toHaveBeenCalledWith(
            payload,
            expect.any(String),
        );
        expect(
            mockPaymentRepository.markTransactionInitiated,
        ).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                providerRef: 'pidx-123',
                paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-123',
            }),
        );
        expect(mockEmailService.sendTemplatedEmail).not.toHaveBeenCalled();
        expect(result).toEqual(expectedResult);
    });

    it('should mark transaction failed in DB when provider initiate throws', async () => {
        mockKhaltiProvider.initiatePayment.mockRejectedValue(
            new BadRequestException('Khalti rejected payload'),
        );

        await expect(
            service.initiatePayment(
                {
                    payment: {
                        amount: 1000,
                        purchase_order_id: 'ORDER-FAIL',
                        purchase_order_name: 'Pro Plan',
                        return_url: 'http://localhost:5173/payment/verify',
                        website_url: 'http://localhost:5173/',
                    },
                    app: { app_name: 'AcmeStore' },
                },
                PaymentProvider.KHALTI,
            ),
        ).rejects.toThrow(BadRequestException);

        expect(
            mockPaymentRepository.markTransactionInitiateFailed,
        ).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                message: 'Khalti rejected payload',
            }),
        );
    });

    it('should send templated email and log EMAIL_SENT when configured', async () => {
        const expectedResult = {
            transactionId: 'tx-456',
            provider: PaymentProvider.KHALTI,
            providerRef: 'pidx-456',
            paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-456',
            expiresAt: '2026-11-29T12:30:00+05:45',
        };
        mockKhaltiProvider.initiatePayment.mockResolvedValue(expectedResult);
        mockEmailService.sendTemplatedEmail.mockResolvedValue({ id: 'email-1' });

        const payload = {
            payment: {
                amount: 1000,
                currency: 'NPR',
                purchase_order_id: 'ORDER-456',
                purchase_order_name: 'Pro Plan',
                website_url: 'https://acmestore.example.com/',
            },
            customer: {
                name: 'John Doe',
                email: 'john.doe@example.com',
                phone: '9800000001',
            },
            app: {
                app_name: 'AcmeStore',
                email_subject: 'Pay for {{purchase_order_name}} - {{app_name}}',
                email_template_html_string:
                    '<p>Hi {{customer_name}}, pay {{amount}} at {{payment_url}}</p>',
            },
        };

        const result = await service.initiatePayment(
            payload,
            PaymentProvider.KHALTI,
        );

        expect(result).toEqual(expectedResult);
        expect(mockEmailService.sendTemplatedEmail).toHaveBeenCalledWith(
            'john.doe@example.com',
            'Pay for {{purchase_order_name}} - {{app_name}}',
            '<p>Hi {{customer_name}}, pay {{amount}} at {{payment_url}}</p>',
            expect.objectContaining({
                customer_name: 'John Doe',
                customer_email: 'john.doe@example.com',
                customer_phone: '9800000001',
                amount: 1000,
                currency: 'NPR',
                purchase_order_id: 'ORDER-456',
                purchase_order_name: 'Pro Plan',
                payment_method: PaymentProvider.KHALTI,
                payment_url: 'https://test-pay.khalti.com/?pidx=pidx-456',
                payment_status: PaymentStatus.PENDING,
                transaction_id: 'tx-456',
                provider_ref: 'pidx-456',
                expires_at: '2026-11-29T12:30:00+05:45',
                app_name: 'AcmeStore',
                website_url: 'https://acmestore.example.com/',
            }),
        );
        expect(mockPaymentRepository.addTransactionLog).toHaveBeenCalledWith(
            expect.objectContaining({
                transactionId: 'tx-456',
                event: 'EMAIL_SENT',
            }),
        );
    });

    it('should call KhaltiProvider and update transaction in DB on verify', async () => {
        // arrange an existing transaction and fake Khalti verify response
        mockPaymentRepository.findByProviderRef.mockResolvedValue({
            id: 'tx-db-1',
            provider: PaymentProvider.KHALTI,
            provider_ref: 'pidx-123',
            status: PaymentStatus.PENDING,
        });
        const expectedResult = {
            provider: PaymentProvider.KHALTI,
            providerRef: 'pidx-123',
            transactionId: 'khalti-tx-1',
            status: PaymentStatus.COMPLETED,
            amount: 1000,
            fee: 0,
            refunded: false,
        };
        mockKhaltiProvider.verifyPayment.mockResolvedValue(expectedResult);

        // act
        const result = await service.verifyPayment(
            'pidx-123',
            PaymentProvider.KHALTI,
        );

        // assert provider lookup and DB update were called
        expect(mockKhaltiProvider.verifyPayment).toHaveBeenCalledWith(
            'pidx-123',
        );
        expect(
            mockPaymentRepository.recordVerificationResult,
        ).toHaveBeenCalledWith('tx-db-1', expectedResult);
        expect(result).toEqual(expectedResult);
    });

    it('should throw BadRequestException for an invalid payment method', async () => {
        await expect(
            service.initiatePayment(
                { payment: { amount: 1000 } },
                'unknown_gateway',
            ),
        ).rejects.toThrow(BadRequestException);

        await expect(
            service.verifyPayment('pidx-123', 'unknown_gateway'),
        ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for an unimplemented provider', async () => {
        await expect(
            service.initiatePayment(
                { payment: { amount: 1000 } },
                PaymentProvider.ESEWA,
            ),
        ).rejects.toThrow(BadRequestException);

        await expect(
            service.verifyPayment('pidx-123', PaymentProvider.ESEWA),
        ).rejects.toThrow(BadRequestException);
    });

    it('should route initiate and verify requests to DodoProvider when paymentMethod is dodo', async () => {
        const expectedInit = {
            transactionId: 'tx-dodo-1',
            provider: PaymentProvider.DODO,
            providerRef: 'cks_123',
            paymentUrl: 'https://test.checkout.dodopayments.com/session/cks_123',
        };
        mockDodoProvider.initiatePayment.mockResolvedValue(expectedInit);

        const payload = {
            payment: {
                amount: 19.99,
                currency: 'USD',
                purchase_order_id: 'ORDER-DODO-1',
                purchase_order_name: 'Pro Plan',
                product_details: [
                    {
                        identity: 'pdt_123',
                        name: 'Pro Plan',
                        quantity: 1,
                        unit_price: 19.99,
                        total_price: 19.99,
                    },
                ],
            },
            app: { app_name: 'AcmeStore' },
        };

        const initResult = await service.initiatePayment(
            payload,
            PaymentProvider.DODO,
        );
        expect(mockDodoProvider.initiatePayment).toHaveBeenCalledWith(
            payload,
            expect.any(String),
        );
        expect(mockKhaltiProvider.initiatePayment).not.toHaveBeenCalled();
        expect(initResult).toEqual(expectedInit);

        const expectedVerify = {
            provider: PaymentProvider.DODO,
            providerRef: 'cks_123',
            transactionId: 'pay_123',
            status: PaymentStatus.COMPLETED,
            amount: 19.99,
            fee: 0,
            refunded: false,
        };
        mockDodoProvider.verifyPayment.mockResolvedValue(expectedVerify);

        const verifyResult = await service.verifyPayment(
            'cks_123',
            PaymentProvider.DODO,
        );
        expect(mockDodoProvider.verifyPayment).toHaveBeenCalledWith('cks_123');
        expect(mockKhaltiProvider.verifyPayment).not.toHaveBeenCalled();
        expect(verifyResult).toEqual(expectedVerify);
    });

    it('should return available email template keyword definitions', () => {
        const keywords = service.getEmailTemplateKeywords();
        expect(keywords.length).toBeGreaterThan(0);
        expect(keywords.map((k) => k.placeholder)).toContain('{{customer_name}}');
        expect(keywords.map((k) => k.placeholder)).toContain('{{app_name}}');
        expect(keywords.map((k) => k.placeholder)).toContain('{{payment_url}}');
    });
});

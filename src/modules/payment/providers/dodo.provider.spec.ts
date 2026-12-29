import {
    BadGatewayException,
    BadRequestException,
    NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DodoProvider } from './dodo.provider';
import {
    PaymentProvider,
    PaymentStatus,
} from '../interface/payment-provider.interface';

describe('DodoProvider', () => {
    let provider: DodoProvider;

    const configValues: Record<string, string | undefined> = {
        IS_PRODUCTION: 'false',
        DODO_PAYMENT_API_KEY: 'dodo_test_secret_key',
    };

    const mockConfigService = {
        get: vi.fn((key: string) => configValues[key]),
        getOrThrow: vi.fn((key: string) => {
            const value = configValues[key];
            if (!value) throw new Error(`Missing config: ${key}`);
            return value;
        }),
    } as unknown as ConfigService;

    beforeEach(() => {
        vi.clearAllMocks();
        configValues.IS_PRODUCTION = 'false';
        delete configValues.DODO_PAYMENT_DEV_URL;
        delete configValues.DODO_PAYMENT_PROD_URL;
        provider = new DodoProvider(mockConfigService);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    describe('initiatePayment', () => {
        it('should create a checkout session on test base URL and return normalized result', async () => {
            const fetchMock = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    session_id: 'cks_123456',
                    checkout_url:
                        'https://test.checkout.dodopayments.com/session/cks_123456',
                }),
            });
            vi.stubGlobal('fetch', fetchMock);

            const result = await provider.initiatePayment(
                {
                    payment: {
                        amount: 19.99,
                        currency: 'usd',
                        return_url: 'https://example.com/payment/dodo/verify',
                        purchase_order_id: 'ORDER-DODO-1',
                        purchase_order_name: 'Pro Plan',
                        product_details: [
                            {
                                identity: 'pdt_pro_plan',
                                name: 'Pro Plan',
                                quantity: 2,
                                unit_price: 9.99,
                                total_price: 19.98,
                            },
                        ],
                    },
                    customer: {
                        name: 'Jane Doe',
                        email: 'jane@example.com',
                        phone: '+15551234567',
                    },
                    app: {
                        app_name: 'AcmeStore',
                        email_template_html_string: '<p>Secret template</p>',
                    },
                },
                'tx-dodo-1',
            );

            expect(fetchMock).toHaveBeenCalledWith(
                'https://test.dodopayments.com/checkouts',
                expect.objectContaining({
                    method: 'POST',
                    headers: {
                        Authorization: 'Bearer dodo_test_secret_key',
                        'Content-Type': 'application/json',
                    },
                }),
            );

            const sentBody = JSON.parse(
                (fetchMock.mock.calls[0][1] as RequestInit).body as string,
            );
            expect(sentBody).toEqual({
                product_cart: [{ product_id: 'pdt_pro_plan', quantity: 2 }],
                return_url: 'https://example.com/payment/dodo/verify',
                billing_currency: 'USD',
                customer: {
                    name: 'Jane Doe',
                    email: 'jane@example.com',
                    phone_number: '+15551234567',
                },
                metadata: {
                    transaction_id: 'tx-dodo-1',
                    purchase_order_id: 'ORDER-DODO-1',
                    purchase_order_name: 'Pro Plan',
                    app_name: 'AcmeStore',
                },
            });
            expect(sentBody.email_template_html_string).toBeUndefined();

            expect(result).toEqual({
                transactionId: 'tx-dodo-1',
                provider: PaymentProvider.DODO,
                providerRef: 'cks_123456',
                paymentUrl:
                    'https://test.checkout.dodopayments.com/session/cks_123456',
                rawResponse: expect.any(Object),
            });
        });

        it('should include amount in smallest currency unit when use_custom_amount is true', async () => {
            const fetchMock = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    session_id: 'cks_pwyw',
                    checkout_url:
                        'https://test.checkout.dodopayments.com/session/cks_pwyw',
                }),
            });
            vi.stubGlobal('fetch', fetchMock);

            await provider.initiatePayment(
                {
                    payment: {
                        amount: 12.5,
                        product_details: [
                            {
                                identity: 'pdt_pwyw',
                                name: 'Custom Donation',
                                quantity: 1,
                                unit_price: 12.5,
                                total_price: 12.5,
                            },
                        ],
                    },
                    app: {
                        app_name: 'AcmeStore',
                        metadata: { use_custom_amount: true },
                    },
                },
                'tx-dodo-pwyw',
            );

            const sentBody = JSON.parse(
                (fetchMock.mock.calls[0][1] as RequestInit).body as string,
            );
            expect(sentBody.product_cart).toEqual([
                { product_id: 'pdt_pwyw', quantity: 1, amount: 1250 },
            ]);
        });

        it('should use live base URL when IS_PRODUCTION is true', async () => {
            configValues.IS_PRODUCTION = 'true';
            const liveProvider = new DodoProvider(mockConfigService);

            const fetchMock = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    session_id: 'cks_live',
                    checkout_url:
                        'https://checkout.dodopayments.com/session/cks_live',
                }),
            });
            vi.stubGlobal('fetch', fetchMock);

            await liveProvider.initiatePayment(
                {
                    payment: {
                        amount: 20,
                        product_details: [
                            {
                                identity: 'pdt_live',
                                name: 'Live Plan',
                                quantity: 1,
                                unit_price: 20,
                                total_price: 20,
                            },
                        ],
                    },
                },
                'tx-dodo-live',
            );

            expect(fetchMock).toHaveBeenCalledWith(
                'https://live.dodopayments.com/checkouts',
                expect.any(Object),
            );
        });

        it('should reject when product_details is missing', async () => {
            await expect(
                provider.initiatePayment(
                    {
                        payment: {
                            amount: 10,
                            purchase_order_id: 'ORDER-NO-PROD',
                            purchase_order_name: 'Missing Product',
                        },
                    },
                    'tx-no-prod',
                ),
            ).rejects.toThrow(BadRequestException);
        });

        it('should throw BadRequestException on 422 validation error from Dodo', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 422,
                    json: vi.fn().mockResolvedValue({
                        message: 'Invalid product_id',
                    }),
                }),
            );

            await expect(
                provider.initiatePayment(
                    {
                        payment: {
                            amount: 10,
                            product_details: [
                                {
                                    identity: 'pdt_invalid',
                                    name: 'Bad Product',
                                    quantity: 1,
                                    unit_price: 10,
                                    total_price: 10,
                                },
                            ],
                        },
                    },
                    'tx-bad-prod',
                ),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('verifyPayment', () => {
        it('should verify a payment_id directly and return normalized COMPLETED result', async () => {
            const fetchMock = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: vi.fn().mockResolvedValue({
                    payment_id: 'pay_abc123',
                    checkout_session_id: 'cks_abc123',
                    status: 'succeeded',
                    total_amount: 2500,
                    settlement_amount: 2350,
                    refund_status: null,
                    refunds: [],
                }),
            });
            vi.stubGlobal('fetch', fetchMock);

            const result = await provider.verifyPayment('pay_abc123');

            expect(fetchMock).toHaveBeenCalledWith(
                'https://test.dodopayments.com/payments/pay_abc123',
                expect.objectContaining({
                    method: 'GET',
                    headers: {
                        Authorization: 'Bearer dodo_test_secret_key',
                    },
                }),
            );

            expect(result).toEqual({
                provider: PaymentProvider.DODO,
                providerRef: 'cks_abc123',
                transactionId: 'pay_abc123',
                status: PaymentStatus.COMPLETED,
                amount: 25,
                fee: 1.5,
                refunded: false,
                rawResponse: expect.any(Object),
            });
        });

        it('should verify a checkout session and enrich from payment_id when available', async () => {
            const fetchMock = vi
                .fn()
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: vi.fn().mockResolvedValue({
                        id: 'cks_999',
                        payment_id: 'pay_999',
                        payment_status: 'succeeded',
                    }),
                })
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: vi.fn().mockResolvedValue({
                        payment_id: 'pay_999',
                        status: 'succeeded',
                        total_amount: 1000,
                        settlement_amount: 950,
                        refund_status: null,
                    }),
                });
            vi.stubGlobal('fetch', fetchMock);

            const result = await provider.verifyPayment('cks_999');

            expect(fetchMock).toHaveBeenNthCalledWith(
                1,
                'https://test.dodopayments.com/checkouts/cks_999',
                expect.objectContaining({ method: 'GET' }),
            );
            expect(fetchMock).toHaveBeenNthCalledWith(
                2,
                'https://test.dodopayments.com/payments/pay_999',
                expect.objectContaining({ method: 'GET' }),
            );
            expect(result).toEqual({
                provider: PaymentProvider.DODO,
                providerRef: 'cks_999',
                transactionId: 'pay_999',
                status: PaymentStatus.COMPLETED,
                amount: 10,
                fee: 0.5,
                refunded: false,
                rawResponse: expect.any(Object),
            });
        });

        it('should return PENDING for checkout session without payment_id yet', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    json: vi.fn().mockResolvedValue({
                        id: 'cks_pending',
                        payment_id: null,
                        payment_status: null,
                    }),
                }),
            );

            const result = await provider.verifyPayment('cks_pending');

            expect(result).toEqual({
                provider: PaymentProvider.DODO,
                providerRef: 'cks_pending',
                transactionId: null,
                status: PaymentStatus.PENDING,
                amount: 0,
                fee: 0,
                refunded: false,
                rawResponse: expect.any(Object),
            });
        });

        it('should map full refund_status to REFUNDED', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    json: vi.fn().mockResolvedValue({
                        payment_id: 'pay_refund',
                        status: 'succeeded',
                        total_amount: 1500,
                        refund_status: 'full',
                    }),
                }),
            );

            const result = await provider.verifyPayment('pay_refund');

            expect(result.status).toBe(PaymentStatus.REFUNDED);
            expect(result.refunded).toBe(true);
        });

        it('should map cancelled status to CANCELED', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    json: vi.fn().mockResolvedValue({
                        payment_id: 'pay_cancel',
                        status: 'cancelled',
                        total_amount: 1500,
                    }),
                }),
            );

            const result = await provider.verifyPayment('pay_cancel');

            expect(result.status).toBe(PaymentStatus.CANCELED);
        });

        it('should throw NotFoundException on 404', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 404,
                    json: vi.fn().mockResolvedValue({
                        message: 'Not found',
                    }),
                }),
            );

            await expect(provider.verifyPayment('pay_missing')).rejects.toThrow(
                NotFoundException,
            );
        });

        it('should throw BadGatewayException on 401', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 401,
                    json: vi.fn().mockResolvedValue({
                        message: 'Unauthorized',
                    }),
                }),
            );

            await expect(provider.verifyPayment('pay_unauth')).rejects.toThrow(
                BadGatewayException,
            );
        });

        it('should throw BadRequestException when paymentId is blank', async () => {
            await expect(provider.verifyPayment('   ')).rejects.toThrow(
                BadRequestException,
            );
        });
    });
});

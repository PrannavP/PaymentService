import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityLogMiddleware } from './activity-log.middleware';
import type { DatabaseService } from '../../database/database.service';

describe('ActivityLogMiddleware', () => {
    const mockQuery = vi.fn();
    const mockDatabaseService = {
        query: mockQuery,
    } as unknown as DatabaseService;

    let middleware: ActivityLogMiddleware;

    beforeEach(() => {
        vi.clearAllMocks();
        mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });
        middleware = new ActivityLogMiddleware(mockDatabaseService);
    });

    it('should log request and response into payment.tbl_activity_log with sensitive headers redacted', async () => {
        const resEmitter = new EventEmitter();
        const res = Object.assign(resEmitter, {
            statusCode: 201,
            send: vi.fn((body?: unknown) => body),
        }) as unknown as Response;

        const req = {
            method: 'POST',
            originalUrl: '/payment/initiate-payment',
            url: '/payment/initiate-payment',
            ip: '127.0.0.1',
            headers: {
                'content-type': 'application/json',
                authorization: 'Bearer secret-token',
                'user-agent': 'Vitest/1.0',
            },
            query: { source: 'test' },
            body: { paymentMethod: 'khalti' },
            get: vi.fn((name: string) =>
                name.toLowerCase() === 'user-agent' ? 'Vitest/1.0' : undefined,
            ),
        } as unknown as Request;

        const next = vi.fn() as unknown as NextFunction;

        middleware.use(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);

        // simulate Express sending a JSON response and finishing
        res.send(JSON.stringify({ transactionId: 'tx-1', providerRef: 'pidx-1' }));
        res.emit('finish');

        // allow the async persist promise to settle
        await new Promise((resolve) => setImmediate(resolve));

        expect(mockQuery).toHaveBeenCalledTimes(1);
        const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
        expect(sql).toContain('INSERT INTO payment.tbl_activity_log');
        expect(params[0]).toBe('POST');
        expect(params[1]).toBe('/payment/initiate-payment');
        expect(params[2]).toBe(201);
        expect(typeof params[3]).toBe('number');
        expect(params[4]).toBe('127.0.0.1');
        expect(params[5]).toBe('Vitest/1.0');
        expect(JSON.parse(params[6] as string)).toEqual({
            'content-type': 'application/json',
            authorization: '[REDACTED]',
            'user-agent': 'Vitest/1.0',
        });
        expect(JSON.parse(params[7] as string)).toEqual({ source: 'test' });
        expect(JSON.parse(params[8] as string)).toEqual({
            paymentMethod: 'khalti',
        });
        expect(JSON.parse(params[9] as string)).toEqual({
            transactionId: 'tx-1',
            providerRef: 'pidx-1',
        });
        expect(params[10]).toBeNull();
    });

    it('should extract error_message on 4xx/5xx responses', async () => {
        const resEmitter = new EventEmitter();
        const res = Object.assign(resEmitter, {
            statusCode: 400,
            send: vi.fn((body?: unknown) => body),
        }) as unknown as Response;

        const req = {
            method: 'POST',
            originalUrl: '/payment/initiate-payment',
            url: '/payment/initiate-payment',
            ip: '127.0.0.1',
            headers: {},
            query: {},
            body: {},
            get: vi.fn(() => undefined),
        } as unknown as Request;

        middleware.use(req, res, vi.fn() as unknown as NextFunction);
        res.send(JSON.stringify({ statusCode: 400, message: 'Invalid amount' }));
        res.emit('finish');

        await new Promise((resolve) => setImmediate(resolve));

        const [, params] = mockQuery.mock.calls[0] as [string, unknown[]];
        expect(params[2]).toBe(400);
        expect(params[10]).toBe('Invalid amount');
    });

    it('should skip /swagger routes', () => {
        const res = new EventEmitter() as unknown as Response;
        const req = {
            method: 'GET',
            originalUrl: '/swagger/swagger-ui.css',
            url: '/swagger/swagger-ui.css',
        } as unknown as Request;
        const next = vi.fn() as unknown as NextFunction;

        middleware.use(req, res, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(mockQuery).not.toHaveBeenCalled();
    });
});

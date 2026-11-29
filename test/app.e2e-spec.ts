import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module';

describe('AppController (e2e)', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
        // Boot the full NestJS application module for e2e testing
        const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleFixture.createNestApplication();
        await app.init();
    });

    it('/health (GET)', async () => {
        // Verify the health endpoint responds with 200 and status OK
        const res = await request(app.getHttpServer()).get('/health').expect(200);
        expect(res.body.status).toBe('OK');
    });

    afterEach(async () => {
        // Shut down the NestJS app cleanly after each test
        await app.close();
    });
});

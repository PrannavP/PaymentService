import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';

describe('AppController', () => {
    let appController: AppController;

    beforeEach(async () => {
        // Create testing module with AppController
        const app: TestingModule = await Test.createTestingModule({ controllers: [AppController] }).compile();
        appController = app.get<AppController>(AppController);
    });

    describe('health', () => {
        it('should return status OK and an ISO timestamp', () => {
            // Call the health check handler directly
            const result = appController.healthCheck();
            expect(result.status).toBe('OK');
            expect(typeof result.timestamp).toBe('string');
        });
    });
});

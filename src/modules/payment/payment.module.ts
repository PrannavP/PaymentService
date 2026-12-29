import { Module } from '@nestjs/common';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { PaymentRepository } from './payment.repository';
import { KhaltiProvider } from './providers/khalti.provider';
import { DodoProvider } from './providers/dodo.provider';

@Module({
    controllers: [PaymentController],
    // register PaymentService, PaymentRepository, and payment providers so DI can inject them
    providers: [PaymentService, PaymentRepository, KhaltiProvider, DodoProvider],
    // export PaymentService so other modules (like ConsumerModule) can use it
    exports: [PaymentService],
})
export class PaymentModule {}

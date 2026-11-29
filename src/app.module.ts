import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { PaymentModule } from './modules/payment/payment.module';
import { ProducerModule } from './modules/producer/producer.module';
import { ConsumerModule } from './modules/consumer/consumer.module';
import { MailerModule } from './modules/mailer/mailer.module';
import { DatabaseModule } from './database/database.module';
import { ActivityLogMiddleware } from './common/middleware/activity-log.middleware';

@Module({
    imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DatabaseModule,
        PaymentModule,
        ProducerModule,
        ConsumerModule,
        MailerModule,
    ],
    controllers: [AppController],
    providers: [],
})
export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
        // log every HTTP request and response into payment.tbl_activity_log
        consumer.apply(ActivityLogMiddleware).forRoutes('*');
    }
}

import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';

// global module so any feature module can inject DatabaseService directly
@Global()
@Module({
    providers: [DatabaseService],
    exports: [DatabaseService],
})
export class DatabaseModule {}

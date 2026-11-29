import {
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
    // logger for database connection status and errors
    private readonly logger = new Logger(DatabaseService.name);

    // shared PostgreSQL connection pool for the entire service
    private readonly pool: Pool;

    constructor(private readonly configService: ConfigService) {
        // read PostgreSQL connection string from .env
        const connectionString =
            this.configService.getOrThrow<string>('DATABASE_URL');

        // initialize connection pool with safe production defaults
        this.pool = new Pool({
            connectionString,
            max: 10,
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 5_000,
        });

        // log unexpected errors on idle clients so the process does not crash silently
        this.pool.on('error', (error: Error) => {
            this.logger.error('Unexpected PostgreSQL pool error', error.stack);
        });
    }

    // verify PostgreSQL connection when the NestJS app starts
    async onModuleInit(): Promise<void> {
        try {
            await this.pool.query('SELECT 1');
            this.logger.log('Connected to PostgreSQL database');
        } catch (error) {
            this.logger.error('Failed to connect to PostgreSQL database', error);
            throw error;
        }
    }

    // gracefully close all pooled connections when the app shuts down
    async onModuleDestroy(): Promise<void> {
        await this.pool.end();
        this.logger.log('PostgreSQL connection pool closed');
    }

    // run a parameterized SQL query using the pool
    async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        params?: unknown[],
    ): Promise<QueryResult<T>> {
        return await this.pool.query<T>(text, params);
    }

    // check out a dedicated client when you need a multi-query transaction
    async getClient(): Promise<PoolClient> {
        return await this.pool.connect();
    }
}

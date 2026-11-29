import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';

// fixed advisory lock key so two deploys never run migrations at the same time
const MIGRATION_LOCK_ID = 94827163;

// path to the root migrations/ folder (works from both src/database and dist/database)
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

// shape of a single SQL migration file loaded from disk
interface MigrationFile {
    filename: string;
    sql: string;
    checksum: string;
}

// shape of a row stored in public.schema_migrations
interface AppliedMigrationRow {
    filename: string;
    checksum: string;
    applied_at: Date;
}

// read DATABASE_URL from .env and fail clearly if it is missing
function getDatabaseUrl(): string {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
        throw new Error('Missing required environment variable: DATABASE_URL');
    }
    return databaseUrl;
}

// compute SHA-256 hash of a migration file to detect edits to already-applied files
function computeChecksum(content: string): string {
    return createHash('sha256').update(content, 'utf8').digest('hex');
}

// connect to PostgreSQL's default "postgres" database and create target DB if missing
async function ensureDatabaseExists(databaseUrl: string): Promise<void> {
    // parse the PostgreSQL connection string
    const parsedUrl = new URL(databaseUrl);

    // extract target database name from URL pathname (strip leading '/')
    const dbName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ''));
    if (!dbName) {
        throw new Error('DATABASE_URL must include a database name');
    }

    // allow only safe PostgreSQL identifier characters before interpolating in CREATE DATABASE
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(dbName)) {
        throw new Error(`Invalid database name in DATABASE_URL: "${dbName}"`);
    }

    // build a connection URL pointing to the maintenance "postgres" database
    const adminUrl = new URL(databaseUrl);
    adminUrl.pathname = '/postgres';

    const adminClient = new Client({ connectionString: adminUrl.toString() });
    await adminClient.connect();

    try {
        // check if the target database already exists in pg_database
        const existing = await adminClient.query(
            'SELECT 1 FROM pg_database WHERE datname = $1',
            [dbName],
        );

        if (existing.rowCount === 0) {
            // create the isolated database for PaymentService
            await adminClient.query(`CREATE DATABASE "${dbName}"`);
            console.log(`Created database "${dbName}"`);
        } else {
            console.log(`Database "${dbName}" already exists`);
        }
    } finally {
        // always close the admin connection
        await adminClient.end();
    }
}

// read all .sql files from migrations/ sorted alphabetically (001, 002, 003...)
async function loadMigrationFiles(): Promise<MigrationFile[]> {
    const entries = await readdir(MIGRATIONS_DIR);

    // keep only .sql files and sort in ascending order
    const sqlFiles = entries
        .filter((name) => name.endsWith('.sql'))
        .sort((a, b) => a.localeCompare(b));

    const migrations: MigrationFile[] = [];

    for (const filename of sqlFiles) {
        const fullPath = path.join(MIGRATIONS_DIR, filename);
        const sql = await readFile(fullPath, 'utf8');

        migrations.push({
            filename,
            sql,
            checksum: computeChecksum(sql),
        });
    }

    return migrations;
}

// create the migration tracking table in public schema if it does not exist yet
async function ensureMigrationsTable(client: Client): Promise<void> {
    await client.query(`
        CREATE TABLE IF NOT EXISTS public.schema_migrations (
            id SERIAL PRIMARY KEY,
            filename VARCHAR(255) NOT NULL UNIQUE,
            checksum VARCHAR(64) NOT NULL,
            execution_time_ms INTEGER NOT NULL,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);
}

// fetch all migrations that have already been applied
async function getAppliedMigrations(
    client: Client,
): Promise<Map<string, AppliedMigrationRow>> {
    const result = await client.query<AppliedMigrationRow>(
        'SELECT filename, checksum, applied_at FROM public.schema_migrations ORDER BY filename ASC',
    );

    const appliedMap = new Map<string, AppliedMigrationRow>();
    for (const row of result.rows) {
        appliedMap.set(row.filename, row);
    }

    return appliedMap;
}

// apply all pending SQL migrations safely inside transactions
async function runMigrations(databaseUrl: string): Promise<void> {
    // make sure the target database exists before connecting to it
    await ensureDatabaseExists(databaseUrl);

    // connect to the target PaymentService database
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();

    try {
        // acquire advisory lock so concurrent deploys wait their turn
        await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);

        // make sure tracking table exists
        await ensureMigrationsTable(client);

        // load migrations from disk and check which ones already ran
        const files = await loadMigrationFiles();
        const appliedMap = await getAppliedMigrations(client);

        let appliedCount = 0;

        for (const migration of files) {
            const existing = appliedMap.get(migration.filename);

            if (existing) {
                // block if someone modified a migration file that was already applied
                if (existing.checksum !== migration.checksum) {
                    throw new Error(
                        `Checksum mismatch for already-applied migration "${migration.filename}". Never edit applied migrations; create a new migration file instead.`,
                    );
                }
                continue;
            }

            // run each pending migration inside its own transaction
            const startedAt = Date.now();
            console.log(`Applying ${migration.filename}...`);

            await client.query('BEGIN');
            try {
                // execute the SQL script
                await client.query(migration.sql);

                // record the migration as applied
                const durationMs = Date.now() - startedAt;
                await client.query(
                    `
                        INSERT INTO public.schema_migrations (filename, checksum, execution_time_ms)
                        VALUES ($1, $2, $3)
                    `,
                    [migration.filename, migration.checksum, durationMs],
                );

                // commit only if both SQL and tracking insert succeeded
                await client.query('COMMIT');
                console.log(
                    `Applied ${migration.filename} (${durationMs}ms)`,
                );
                appliedCount += 1;
            } catch (error) {
                // roll back partial changes so the database stays clean
                await client.query('ROLLBACK');
                console.error(`Failed applying ${migration.filename}`);
                throw error;
            }
        }

        if (appliedCount === 0) {
            console.log('Database is already up to date (0 pending migrations)');
        } else {
            console.log(
                `Successfully applied ${appliedCount} migration(s)`,
            );
        }
    } finally {
        // release advisory lock and close connection
        await client
            .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID])
            .catch(() => undefined);
        await client.end();
    }
}

// print applied vs pending migrations without changing the database
async function printStatus(databaseUrl: string): Promise<void> {
    await ensureDatabaseExists(databaseUrl);

    const client = new Client({ connectionString: databaseUrl });
    await client.connect();

    try {
        await ensureMigrationsTable(client);

        const files = await loadMigrationFiles();
        const appliedMap = await getAppliedMigrations(client);

        console.log('\nMigration Status:');
        for (const migration of files) {
            const existing = appliedMap.get(migration.filename);

            if (!existing) {
                console.log(`  [PENDING]  ${migration.filename}`);
            } else if (existing.checksum !== migration.checksum) {
                console.log(
                    `  [MODIFIED] ${migration.filename} (checksum mismatch!)`,
                );
            } else {
                console.log(
                    `  [APPLIED]  ${migration.filename} (${existing.applied_at.toISOString()})`,
                );
            }
        }
        console.log('');
    } finally {
        await client.end();
    }
}

// entry point: supports "migrate" (default when no arg) and "status"
async function main(): Promise<void> {
    // Read CLI subcommand and database connection URL
    const command = process.argv[2];
    const databaseUrl = getDatabaseUrl();

    if (command === 'status') {
        await printStatus(databaseUrl);
        return;
    }

    if (!command || command === 'migrate') {
        await runMigrations(databaseUrl);
        return;
    }

    throw new Error(`Unknown migration command "${command}". Use "migrate" or "status".`);
}

main().catch((error: unknown) => {
    console.error('Migration failed:', error);
    process.exitCode = 1;
});

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// path to the root migrations/ folder
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

// create the next numbered SQL migration file in migrations/
async function createMigration(): Promise<void> {
    // read the migration description passed via CLI (e.g., alter_transactions_add_notes)
    const rawName = process.argv.slice(2).join('_').trim();
    if (!rawName) {
        console.error(
            'Please provide a migration name. Example: npm run db:create -- alter_transactions_add_notes',
        );
        process.exitCode = 1;
        return;
    }

    // normalize the name to clean lowercase snake_case
    const safeName = rawName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

    if (!safeName) {
        console.error('Migration name must contain letters or numbers.');
        process.exitCode = 1;
        return;
    }

    // make sure migrations/ folder exists
    await mkdir(MIGRATIONS_DIR, { recursive: true });

    // find the highest existing migration number prefix (e.g., 005)
    const entries = await readdir(MIGRATIONS_DIR);
    let highestNumber = 0;

    for (const file of entries) {
        const match = /^(\d+)_.*\.sql$/.exec(file);
        if (match) {
            const num = parseInt(match[1], 10);
            if (num > highestNumber) {
                highestNumber = num;
            }
        }
    }

    // pad the next number to 3 digits (e.g., 006)
    const nextPrefix = String(highestNumber + 1).padStart(3, '0');
    const filename = `${nextPrefix}_${safeName}.sql`;
    const filePath = path.join(MIGRATIONS_DIR, filename);

    // write a clean template header for the new SQL script
    const template = `-- ${nextPrefix}: ${safeName.replace(/_/g, ' ')}\n\n-- Write your SQL migration below\n`;
    await writeFile(filePath, template, { flag: 'wx' });

    console.log(`Created migration: migrations/${filename}`);
}

createMigration().catch((error: unknown) => {
    console.error('Failed to create migration:', error);
    process.exitCode = 1;
});

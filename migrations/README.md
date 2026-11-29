# Database Migrations

Plain SQL migrations executed in alphabetical order by `npm run db:migrate`.

## Naming Convention

`<NNN>_<category>_<description>.sql`

Examples:
- `001_schema_payment.sql` — schema setup
- `002_types_payment.sql` — enums / custom types
- `003_table_transactions.sql` — new table
- `006_alter_transactions_add_notes.sql` — alter existing table/type

## Commands

- Run all pending migrations (creates database if it does not exist):
  ```bash
  npm run db:migrate
  ```
- Check applied vs pending migrations:
  ```bash
  npm run db:status
  ```
- Create a new numbered migration file:
  ```bash
  npm run db:create -- alter_transactions_add_notes
  ```

## Rules

1. Never edit a migration file after it has been applied (checksum verification will block it).
2. Always add a new numbered migration file for schema/table/type changes.
3. Keep each migration focused on one clear change.

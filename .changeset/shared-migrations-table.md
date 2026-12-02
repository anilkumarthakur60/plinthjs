---
'@plinthjs/database': patch
'create-plinthjs-app': patch
---

Fix the confusing "Unknown column 'name'" error when a database already has a `migrations` table made by another tool.

- `Migrator` now checks the ledger table before using it. A `migrations` table without the `name` and `batch` columns throws `MigrationsTableError`, which explains what is wrong and what to do, and changes nothing.
- The ledger table name is configurable: `new Migrator(db, { table: 'plinth_migrations' })`, `migrateCommands(connection, { migrationsTable })`, and `DB_MIGRATIONS_TABLE` in generated apps (their `migrate`, `migrate:rollback`, `migrate:refresh` and `migrate:status` commands read `database.migrations`). Plinth can then share a database with a tool that owns a `migrations` table.
- The end-to-end scaffold check now covers a shared database, and runs `migrate:refresh --seed` for every starter.

---
'create-plinthjs-app': patch
'@plinthjs/vite-plugin': patch
---

Generated apps use lowercase, kebab-case, flatter folders and files under `src/`.

- `src/app/Http/Controllers` is now `src/controllers`, `Http/Middleware` is `src/middleware`, `Providers` is `src/providers`, `Models` is `src/models`, `Console/Commands` is `src/commands`, `Support` is `src/support`, `Auth` is `src/auth`, and the MySQL driver is `src/database/mysql-driver.ts`. The `app/` level is gone.
- File names are kebab-case (`home-controller.ts`, `app-service-provider.ts`, `migrate-command.ts`, `database-seeder.ts`, `user-factory.ts`); classes keep their names. Tests live in `tests/feature` and `tests/unit` as `example.test.ts`.
- The `make:*` generators write to the new folders with kebab-case file names, and `db:seed --class=UserSeeder` finds `user-seeder.ts`.
- `@plinthjs/vite-plugin`: the default `refresh: true` paths watch the new server folders instead of `src/app`.
- Existing apps keep their layout; only newly scaffolded apps change.

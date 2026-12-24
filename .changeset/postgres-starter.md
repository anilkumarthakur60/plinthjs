---
'create-plinthjs-app': patch
---

New apps can use PostgreSQL: pass `--postgres`, pick it when asked, or set `DB_CONNECTION=pgsql`. The driver is in `src/database/postgres-driver.ts`, on the `pg` client, with a connection pool, transactions on their own connection and times in UTC. `DB_SCHEMA` and `DB_SSL` configure it further.

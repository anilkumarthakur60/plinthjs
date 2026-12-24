---
'create-plinthjs-app': patch
---

A generated app can use Redis for the cache. It now has `config/redis.ts` (host, port, password and database from `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB` and `REDIS_CACHE_DB`), depends on `@plinthjs/redis`, and its `CacheServiceProvider` supplies the Redis connection, so `CACHE_STORE=redis` works without extra code. The connection opens on first use and closes when a console command ends.

The Redis cache uses the `cache` connection, so `REDIS_CACHE_DB` takes effect, and cache keys start with the app's name, so apps that share a Redis server do not read each other's entries.

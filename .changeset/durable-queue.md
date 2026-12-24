---
'@plinthjs/queue': patch
'create-plinthjs-app': patch
---

Queued jobs can be stored in a database table or Redis and run by separate workers. `@plinthjs/queue` adds `DurableQueue` with `DatabaseQueueStore`, `RedisQueueStore`, `DatabaseFailedJobs` and `JobRegistry`. A generated app reads `QUEUE_CONNECTION` (`sync`, `database` or `redis`) and gains `queue:work`, `queue:failed`, `queue:retry` and `make:job`. `SESSION_DRIVER=redis` works too.

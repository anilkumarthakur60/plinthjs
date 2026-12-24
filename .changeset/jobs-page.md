---
'@plinthjs/queue': patch
'create-plinthjs-app': patch
---

New HTML apps have a `/jobs` page that shows what is running, waiting, finished and failed, with buttons to retry, delete and clear. Only the confirmed email addresses in `JOBS_ADMINS` can open it. Every starter keeps finished attempts in a `job_runs` table for seven days, and cleans up old data every night while `plinth schedule watch` runs.

`DurableQueue.list()` returns running and waiting jobs, `DatabaseJobHistory` records attempts, and `DatabaseFailedJobs` has `recent`, `count` and a `retry` that never queues a job twice. A custom `QueueStore` needs a `list` method.

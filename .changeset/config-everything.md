---
'create-plinthjs-app': patch
'@plinthjs/database': patch
'@plinthjs/queue': patch
'@plinthjs/session': patch
---

Everything you can set in a new app is in `src/config`, and every setting there does something.

- Now settable: the address, port and body size of the server, trusted proxies, time zone of the schedule, login limits, "Remember me", two-factor steps, cookie path and `sameSite`, session encryption, password hashing cost, database collation, Redis queue prefix, view cache, and CORS for an API.
- `APP_NAME` and `APP_LOCALE` change the pages without editing them.
- `disk()` opens the disks of `config/filesystems.ts`.
- `SqliteDriver` takes `foreignKeys`, `startSession` takes `expireOnClose` and `httpOnly`, and `queueCommands` takes `worker` with the defaults of `jobs run`.

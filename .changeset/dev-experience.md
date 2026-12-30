---
'create-plinthjs-app': patch
'@plinthjs/cli': patch
'@plinthjs/console': patch
'@plinthjs/http': patch
'@plinthjs/mail': patch
'@plinthjs/queue': patch
'@plinthjs/rate-limiter': patch
---

Developing an app takes one terminal, and mistakes are easier to find.

- `npm run dev` starts the server, Vite and a queue worker together, and Ctrl+C stops them all. `src/config/dev.ts` lists what is started. The command behind it is `plinth app dev`, with `--only` and `--without`.
- Unexpected errors are shown in the terminal with the line of your code they happened on (`errorPrinter()`).
- With `APP_DEBUG` on, the browser shows a page with the error, the code, the stack and the request. Secrets in the request are hidden.
- `TestClient` and `TestResponse` open pages in a test and check the answer. New apps have `tests/app.ts`, with `createUser()` and `actingAs()`.
- The tests of a new app use a database in memory. They used the one in `.env`.
- `mail().to(user).onQueue('bulk').queue(...)` chooses the queue of an email. Every queue has `on(name)`.
- New apps build their HTTP kernel in `src/bootstrap/kernel.ts`, shared by the server and the tests.

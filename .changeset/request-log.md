---
'create-plinthjs-app': patch
'@plinthjs/http': patch
---

The terminal shows every request while you develop: its time, method, status, duration and path.

- New apps print them unless `APP_ENV` is `production`. `APP_LOG_REQUESTS` in `.env` (`app.logRequests` in `src/config/app.ts`) turns it on or off.
- `serve()` and `createServer()` take an `onRequest` function, called when a request is finished. `requestLogger()` is one that prints a line.

---
'@plinthjs/accounts': patch
'@plinthjs/api-tokens': patch
'@plinthjs/auth': patch
'@plinthjs/authorization': patch
'@plinthjs/broadcasting': patch
'@plinthjs/bus': patch
'@plinthjs/cache': patch
'@plinthjs/cli': patch
'@plinthjs/cluster': patch
'@plinthjs/concurrency': patch
'@plinthjs/console': patch
'@plinthjs/contracts': patch
'@plinthjs/core': patch
'@plinthjs/database': patch
'@plinthjs/encryption': patch
'@plinthjs/events': patch
'@plinthjs/feature-flags': patch
'@plinthjs/http-client': patch
'@plinthjs/http': patch
'@plinthjs/inspector': patch
'@plinthjs/localization': patch
'@plinthjs/logging': patch
'@plinthjs/mail': patch
'@plinthjs/monitor': patch
'@plinthjs/notifications': patch
'@plinthjs/oauth-client': patch
'@plinthjs/oauth-server': patch
'@plinthjs/orm': patch
'@plinthjs/process': patch
'@plinthjs/queue-supervisor': patch
'@plinthjs/queue': patch
'@plinthjs/rate-limiter': patch
'@plinthjs/redis': patch
'@plinthjs/repl': patch
'@plinthjs/scheduling': patch
'@plinthjs/search': patch
'@plinthjs/session': patch
'@plinthjs/storage': patch
'@plinthjs/support': patch
'@plinthjs/validation': patch
'@plinthjs/view': patch
'@plinthjs/vite-plugin': patch
'@plinthjs/vite': patch
'@plinthjs/websockets': patch
'create-plinthjs-app': patch
---

Fix the bugs found while writing the documentation. Security fixes:

- Sessions: a browser-supplied session id the store has never seen is no longer adopted (session fixation), `regenerate()` and `invalidate()` destroy the old entry, and a successful login rotates the session id.
- OAuth client: `state` is now validated (`InvalidStateError`), flow state no longer lives on a shared provider, and the PKCE code verifier is carried back explicitly.
- HTTP: `req.ip()`, `isSecure()` and `fullUrl()` ignore `X-Forwarded-*` headers unless `trustedProxies` is configured (scaffolded apps read `TRUSTED_PROXIES`), route-model bindings resolve after route middleware, and `Response.back()` only follows a same-host Referer.
- Two-factor secrets, confirmation and recovery codes are persisted through the repository.
- Cache locks have owner tokens, so an expired holder cannot release another holder's lock.

Breaking changes:

- `@plinthjs/oauth-client`: `redirect()` returns `{ url, state, codeVerifier }`, `user()` takes `{ code, state, expectedState, codeVerifier }`, and `driver()` returns a fresh provider on each call.
- `@plinthjs/oauth-server` and `@plinthjs/api-tokens`: the store contracts may be async, so server and token methods return promises. `OAuthError` has an HTTP status, and Basic client authentication is supported.
- `@plinthjs/http-client`: builders return new immutable clients, `connectTimeout` is in milliseconds, and `maxRedirects(n)` follows redirects itself.
- `@plinthjs/notifications`: the queue delay is in seconds. `@plinthjs/mail`: markdown plain-text lists no longer have blank lines between items.
- `@plinthjs/events`: the Dispatcher accepts event classes and instances, so it plugs directly into the cache, auth, logging, mail and queue event contracts. Chains and batches now run through the queue.
- `@plinthjs/orm`: queries and eager loads hide soft-deleted rows by default, bulk `delete()` soft-deletes, `Model.connection` alone is enough, and update events fire only when something changed.
- `@plinthjs/scheduling`: `runDueEvents` throws an `AggregateError` when a task failed. `@plinthjs/rate-limiter`: a `hit()` with a conflicting window throws.

Also added: abort helpers, dot-notation request input, nested resource routes, paginator URLs, `firstOrFail`, mutators, `makeHidden`/`makeVisible`, pivot sync updates, morph relation `create`, a websocket broadcaster, presence members, search relevance scoring and async engines, per-schedule timezones, the packaged `db:seed` and `make:seeder` commands, a stdin-backed console input, and a logger built from config (`LOG_CHANNEL`).

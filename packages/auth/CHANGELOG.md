# @plinthjs/auth

## 0.1.22

### Patch Changes

- Updated dependencies [7368985]
  - @plinthjs/http@0.1.22
  - @plinthjs/encryption@0.1.22
  - @plinthjs/session@0.1.22

## 0.1.21

### Patch Changes

- Updated dependencies [1becbde]
  - @plinthjs/http@0.1.21
  - @plinthjs/encryption@0.1.21
  - @plinthjs/session@0.1.21

## 0.1.20

### Patch Changes

- @plinthjs/encryption@0.1.20
  - @plinthjs/http@0.1.20
  - @plinthjs/session@0.1.20

## 0.1.19

### Patch Changes

- Updated dependencies [5de1988]
  - @plinthjs/session@0.1.19
  - @plinthjs/encryption@0.1.19
  - @plinthjs/http@0.1.19

## 0.1.18

### Patch Changes

- 9edc647: A password reset link works once even when it is submitted several times at the same moment. The token is now used up before the password changes, in one database statement. A custom `TokenRepository` needs a `consume` method, and `DatabaseTokenRepository` no longer takes a `hasher`. New apps check the link with `PasswordBroker.tokenIsValid` before showing the form, so a used link leads to asking for a new one.
  
  `plinth jobs run` prints each job as it starts, finishes, goes back on the queue or fails. `work()` and `listen()` take an `onProgress` callback for the same information.
- @plinthjs/encryption@0.1.18
  - @plinthjs/http@0.1.18
  - @plinthjs/session@0.1.18

## 0.1.17

### Patch Changes

- @plinthjs/encryption@0.1.17
  - @plinthjs/http@0.1.17
  - @plinthjs/session@0.1.17

## 0.1.16

### Patch Changes

- Updated dependencies [d858a17]
  - @plinthjs/session@0.1.16
  - @plinthjs/encryption@0.1.16
  - @plinthjs/http@0.1.16

## 0.1.15

### Patch Changes

- 2cb30bb: New web apps have complete account pages: forgotten passwords, email confirmation, "Keep me logged in", two-factor authentication with recovery codes, and a settings page for the profile, the password and deleting the account.
  
  - Changing or resetting a password now logs out every other session and remembered device.
  - `DatabaseTokenRepository` keeps password-reset tokens in a table, so every server and worker sees them.
  - `SessionGuard.remember()` keeps a user's existing token, so being remembered on a phone no longer forgets a laptop. Pass `true` as the second argument to replace the token.
  - When sending a reset link fails, the token is dropped, so the next attempt is not refused as too soon.
  - Each account page has its own rate limit instead of sharing one.
- Updated dependencies [5d53ca4]
  - @plinthjs/http@0.1.15
  - @plinthjs/session@0.1.15
  - @plinthjs/encryption@0.1.15

## 0.1.14

### Patch Changes

- @plinthjs/encryption@0.1.14
  - @plinthjs/http@0.1.14
  - @plinthjs/session@0.1.14

## 0.1.13

### Patch Changes

- @plinthjs/encryption@0.1.13
  - @plinthjs/http@0.1.13
  - @plinthjs/session@0.1.13

## 0.1.12

### Patch Changes

- @plinthjs/encryption@0.1.12
  - @plinthjs/http@0.1.12
  - @plinthjs/session@0.1.12

## 0.1.11

### Patch Changes

- @plinthjs/encryption@0.1.11
  - @plinthjs/http@0.1.11
  - @plinthjs/session@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [7fcd742]
- Updated dependencies [8db2f50]
- Updated dependencies [a3877e5]
- Updated dependencies [941e47d]
  - @plinthjs/http@0.1.10
  - @plinthjs/session@0.1.10
  - @plinthjs/encryption@0.1.10

## 0.1.9

### Patch Changes

- @plinthjs/encryption@0.1.9
  - @plinthjs/http@0.1.9
  - @plinthjs/session@0.1.9

## 0.1.8

### Patch Changes

- @plinthjs/encryption@0.1.8
  - @plinthjs/http@0.1.8
  - @plinthjs/session@0.1.8

## 0.1.7

### Patch Changes

- @plinthjs/encryption@0.1.7
- @plinthjs/http@0.1.7
- @plinthjs/session@0.1.7

## 0.1.6

### Patch Changes

- @plinthjs/encryption@0.1.6
- @plinthjs/http@0.1.6
- @plinthjs/session@0.1.6

## 0.1.5

### Patch Changes

- @plinthjs/encryption@0.1.5
- @plinthjs/http@0.1.5
- @plinthjs/session@0.1.5

## 0.1.4

### Patch Changes

- af12faf: Fix how the packages are published and how new apps start:
  - Give every package separate `types` for `import` and `require` (`index.d.ts` and `index.d.cts`), so CommonJS consumers get correctly resolved types. publint and "are the types wrong" now pass for all packages.
  - `@plinthjs/vite-plugin` also exports `plinth` by name, so its CommonJS build matches its types.
  - `@plinthjs/cli` reports its real version from `plinth --version` and `plinth about` (it was stuck at 0.1.1).
  - Generated apps name their example tests `Example.test.ts`, so `npm test` finds and runs them.

- f7e0e96: Fix the bugs found while writing the documentation. Security fixes:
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

- f158d2b: Require Node.js 22 or newer: Node 20 reached end of life in April 2026 and the default database driver uses node:sqlite. Generated apps declare the same engines range.
- Updated dependencies [af12faf]
- Updated dependencies [f7e0e96]
- Updated dependencies [f158d2b]
  - @plinthjs/encryption@0.1.4
  - @plinthjs/http@0.1.4
  - @plinthjs/session@0.1.4

## 0.1.3

### Patch Changes

- @plinthjs/encryption@0.1.3
- @plinthjs/http@0.1.3
- @plinthjs/session@0.1.3

## 0.1.2

### Patch Changes

- 8c96453: Remove the remaining framework references and em dashes from the READMEs, package descriptions, and comments, and document how to connect the ORM to a database.
- Updated dependencies [8c96453]
  - @plinthjs/encryption@0.1.2
  - @plinthjs/http@0.1.2
  - @plinthjs/session@0.1.2

## 0.1.1

### Patch Changes

- 789c863: Rename twelve packages to descriptive names (api-tokens, oauth-server, oauth-client, accounts, queue-supervisor, inspector, monitor, websockets, cluster, feature-flags, search, repl), point create-plinthjs-app at them, and generalize the docs and comments.
- Updated dependencies [789c863]
  - @plinthjs/encryption@0.1.1
  - @plinthjs/http@0.1.1
  - @plinthjs/session@0.1.1

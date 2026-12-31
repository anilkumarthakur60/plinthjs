# @plinthjs/database

## 0.1.22

### Patch Changes

- Updated dependencies [7368985]
  - @plinthjs/console@0.1.22
  - @plinthjs/support@0.1.22

## 0.1.21

### Patch Changes

- @plinthjs/console@0.1.21
  - @plinthjs/support@0.1.21

## 0.1.20

### Patch Changes

- Updated dependencies [283e67d]
  - @plinthjs/console@0.1.20
  - @plinthjs/support@0.1.20

## 0.1.19

### Patch Changes

- 5de1988: Everything you can set in a new app is in `src/config`, and every setting there does something.
  
  - Now settable: the address, port and body size of the server, trusted proxies, time zone of the schedule, login limits, "Remember me", two-factor steps, cookie path and `sameSite`, session encryption, password hashing cost, database collation, Redis queue prefix, view cache, and CORS for an API.
  - `APP_NAME` and `APP_LOCALE` change the pages without editing them.
  - `disk()` opens the disks of `config/filesystems.ts`.
  - `SqliteDriver` takes `foreignKeys`, `startSession` takes `expireOnClose` and `httpOnly`, and `queueCommands` takes `worker` with the defaults of `jobs run`.
- @plinthjs/console@0.1.19
  - @plinthjs/support@0.1.19

## 0.1.18

### Patch Changes

- @plinthjs/console@0.1.18
  - @plinthjs/support@0.1.18

## 0.1.17

### Patch Changes

- @plinthjs/console@0.1.17
  - @plinthjs/support@0.1.17

## 0.1.16

### Patch Changes

- 1e38fcc: Transactions that run at the same time no longer affect each other. Before, all requests shared one transaction: when one rolled back, it could undo what another had saved, and on MySQL the statements of a transaction could run on different connections.
  
  - `Connection.transaction()` runs on a connection of its own, taken from the pool with the new optional `Driver.reserve()`. With a single connection (SQLite), transactions take turns, and writes from outside wait for the open one.
  - The MySQL driver in a new app supports this, and `DB_POOL` sets how many connections it may open. In an existing app, copy `src/database/mysql-driver.ts` from a new one.
  - The MySQL driver in a new app reads dates as the UTC they were saved in, whatever the server's time zone.
  - `qrSvg()` in `@plinthjs/accounts` draws a QR code, and the settings page of a new app shows one when setting up two-factor authentication.
  - SMTP can sign in with OAuth: `SmtpTransport` takes an `accessToken`, `oauthToken()` renews one from a refresh token, and a new app reads `MAIL_OAUTH_*` from `.env`.
- @plinthjs/console@0.1.16
  - @plinthjs/support@0.1.16

## 0.1.15

### Patch Changes

- 5d53ca4: Everything an app does from a terminal is now a `plinth` command, with names of its own: plain words grouped by topic.
  
  - `plinth db migrate`, `plinth add model Post`, `plinth jobs run`, `plinth schedule watch`, `plinth cache clear`, `plinth app routes`. A topic on its own, such as `plinth db`, lists its commands. Your own commands may have several words too.
  - `plinth dev`, `start`, `build`, `test` and `check` run the app's scripts, and its frontend's.
  - `plinth <command> --help` and `plinth help <command>` explain a command. A mistyped command suggests the closest ones, and a failure prints one line instead of a stack trace (`--verbose` shows it).
  - Database: `db migrate --seed`, `undo`, `redo`, `reset`, `rebuild`, `status`, `seed`, `tables`, `describe`, `query` and `empty`. Those that delete data ask first; pass `--force` in scripts.
  - Jobs: `jobs run`, `status`, `pause`, `resume`, `restart`, `failed`, `retry`, `discard` and `clear`. `DurableQueue.listen()` resolves to how many jobs it ran.
  - The app: `app key`, `config`, `routes`, `logs`, `clean`, `shell`, `pause` and `resume`. Also `schedule try`, `cache drop` and `mail try`.
  - Generators for 24 kinds of file. `add model --all` creates a model's migration, controller, factory and seeder too.
  - The commands come from the packages (`queueCommands()`, `cacheCommands()`, `generatorCommands()` and others), so a new app no longer carries copies of them. Command classes in `src/commands` are loaded without registering them.
  - In a new app `start` runs the built `dist/server.js`, with source maps, and a production-only install includes the `plinth` command.
  - Packages no longer list `@plinthjs/support` as a dependency when they do not use it.
- Updated dependencies [5d53ca4]
  - @plinthjs/console@0.1.15
  - @plinthjs/support@0.1.15

## 0.1.14

### Patch Changes

- @plinthjs/console@0.1.14
  - @plinthjs/support@0.1.14

## 0.1.13

### Patch Changes

- @plinthjs/console@0.1.13
  - @plinthjs/support@0.1.13

## 0.1.12

### Patch Changes

- @plinthjs/console@0.1.12
  - @plinthjs/support@0.1.12

## 0.1.11

### Patch Changes

- @plinthjs/console@0.1.11
  - @plinthjs/support@0.1.11

## 0.1.10

### Patch Changes

- 36060fb: `forPage()`, `paginate()` and `simplePaginate()` normalise the page and page size (new `normalizePage()` / `normalizePerPage()`): `?page=0`, negatives and `NaN` read as page 1, huge pages are capped at `MAX_PAGE`. They used to produce `OFFSET -10` (a syntax error on MySQL) or `OFFSET 1e+301`.
- @plinthjs/console@0.1.10
  - @plinthjs/support@0.1.10

## 0.1.9

### Patch Changes

- @plinthjs/console@0.1.9
  - @plinthjs/support@0.1.9

## 0.1.8

### Patch Changes

- @plinthjs/console@0.1.8
  - @plinthjs/support@0.1.8

## 0.1.7

### Patch Changes

- cdb11ec: Fix the confusing "Unknown column 'name'" error when a database already has a `migrations` table made by another tool.
  - `Migrator` now checks the ledger table before using it. A `migrations` table without the `name` and `batch` columns throws `MigrationsTableError`, which explains what is wrong and what to do, and changes nothing.
  - The ledger table name is configurable: `new Migrator(db, { table: 'plinth_migrations' })`, `migrateCommands(connection, { migrationsTable })`, and `DB_MIGRATIONS_TABLE` in generated apps (their `migrate`, `migrate:rollback`, `migrate:refresh` and `migrate:status` commands read `database.migrations`). Plinth can then share a database with a tool that owns a `migrations` table.
  - The end-to-end scaffold check now covers a shared database, and runs `migrate:refresh --seed` for every starter.
  - @plinthjs/console@0.1.7
  - @plinthjs/support@0.1.7

## 0.1.6

### Patch Changes

- @plinthjs/console@0.1.6
- @plinthjs/support@0.1.6

## 0.1.5

### Patch Changes

- @plinthjs/console@0.1.5
- @plinthjs/support@0.1.5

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
  - @plinthjs/console@0.1.4
  - @plinthjs/support@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [9116436]
  - @plinthjs/support@0.1.3
  - @plinthjs/console@0.1.3

## 0.1.2

### Patch Changes

- 8c96453: Remove the remaining framework references and em dashes from the READMEs, package descriptions, and comments, and document how to connect the ORM to a database.
- Updated dependencies [8c96453]
  - @plinthjs/console@0.1.2
  - @plinthjs/support@0.1.2

## 0.1.1

### Patch Changes

- 789c863: Rename twelve packages to descriptive names (api-tokens, oauth-server, oauth-client, accounts, queue-supervisor, inspector, monitor, websockets, cluster, feature-flags, search, repl), point create-plinthjs-app at them, and generalize the docs and comments.
- Updated dependencies [789c863]
  - @plinthjs/console@0.1.1
  - @plinthjs/support@0.1.1

# @plinthjs/cli

## 0.1.22

### Patch Changes

- 7368985: Developing an app takes one terminal, and mistakes are easier to find.
  
  - `npm run dev` starts the server, Vite and a queue worker together, and Ctrl+C stops them all. `src/config/dev.ts` lists what is started. The command behind it is `plinth app dev`, with `--only` and `--without`.
  - Unexpected errors are shown in the terminal with the line of your code they happened on (`errorPrinter()`).
  - With `APP_DEBUG` on, the browser shows a page with the error, the code, the stack and the request. Secrets in the request are hidden.
  - `TestClient` and `TestResponse` open pages in a test and check the answer. New apps have `tests/app.ts`, with `createUser()` and `actingAs()`.
  - The tests of a new app use a database in memory. They used the one in `.env`.
  - `mail().to(user).onQueue('bulk').queue(...)` chooses the queue of an email. Every queue has `on(name)`.
  - New apps build their HTTP kernel in `src/bootstrap/kernel.ts`, shared by the server and the tests.

## 0.1.21

No changes in this release.

## 0.1.20

No changes in this release.

## 0.1.19

No changes in this release.

## 0.1.18

No changes in this release.

## 0.1.17

No changes in this release.

## 0.1.16

No changes in this release.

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

## 0.1.14

No changes in this release.

## 0.1.13

No changes in this release.

## 0.1.12

No changes in this release.

## 0.1.11

No changes in this release.

## 0.1.10

No changes in this release.

## 0.1.9

No changes in this release.

## 0.1.8

No changes in this release.

## 0.1.7

## 0.1.6

## 0.1.5

### Patch Changes

- 36e292d: `plinth new` is now an interactive interview, and the scaffolder works in a real terminal.
  - The scaffolder asks for the project name, starter, frontend, database (SQLite, MySQL or MariaDB), git, dependency install, package manager (when several are installed) and whether to run the migrations, with arrow-key lists, yes/no answers and a spinner for each step. Every flag answers its question ahead of time, and non-interactive runs (scripts, CI) keep using defaults.
  - Fixes the scaffolder reading answers: its synchronous stdin read failed immediately on a terminal and was treated as "end of input", so every question silently took its default and the project was created without asking.
  - New flags: `--database`, `--sqlite`, `--mysql`, `--mariadb`, `--pm`, `--git`, `--install`, `--migrate` and `--no-migrate`. A MySQL or MariaDB choice sets `DB_CONNECTION` and a `DB_DATABASE` named after the project in `.env`.
  - `plinth new` runs `create-plinthjs-app@latest`, so it always uses the newest scaffolder, and the name is optional.
  - `create-plinthjs-app --version` prints the real version (it was stuck at 0.1.0) and the scaffolder has no runtime dependencies.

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

## 0.1.3

## 0.1.2

### Patch Changes

- 8c96453: Remove the remaining framework references and em dashes from the READMEs, package descriptions, and comments, and document how to connect the ORM to a database.

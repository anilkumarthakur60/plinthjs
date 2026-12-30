# @plinthjs/http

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
- Updated dependencies [7368985]
  - @plinthjs/console@0.1.22
  - @plinthjs/core@0.1.22
  - @plinthjs/support@0.1.22

## 0.1.21

### Patch Changes

- 1becbde: The terminal shows every request while you develop: its time, method, status, duration and path.
  
  - New apps print them unless `APP_ENV` is `production`. `APP_LOG_REQUESTS` in `.env` (`app.logRequests` in `src/config/app.ts`) turns it on or off.
  - `serve()` and `createServer()` take an `onRequest` function, called when a request is finished. `requestLogger()` is one that prints a line.
- @plinthjs/console@0.1.21
  - @plinthjs/core@0.1.21
  - @plinthjs/support@0.1.21

## 0.1.20

### Patch Changes

- Updated dependencies [283e67d]
  - @plinthjs/console@0.1.20
  - @plinthjs/core@0.1.20
  - @plinthjs/support@0.1.20

## 0.1.19

### Patch Changes

- @plinthjs/console@0.1.19
  - @plinthjs/core@0.1.19
  - @plinthjs/support@0.1.19

## 0.1.18

### Patch Changes

- @plinthjs/console@0.1.18
  - @plinthjs/core@0.1.18
  - @plinthjs/support@0.1.18

## 0.1.17

### Patch Changes

- @plinthjs/console@0.1.17
  - @plinthjs/core@0.1.17
  - @plinthjs/support@0.1.17

## 0.1.16

### Patch Changes

- @plinthjs/console@0.1.16
  - @plinthjs/core@0.1.16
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
  - @plinthjs/core@0.1.15
  - @plinthjs/support@0.1.15

## 0.1.14

### Patch Changes

- @plinthjs/core@0.1.14
  - @plinthjs/support@0.1.14

## 0.1.13

### Patch Changes

- @plinthjs/core@0.1.13
  - @plinthjs/support@0.1.13

## 0.1.12

### Patch Changes

- @plinthjs/core@0.1.12
  - @plinthjs/support@0.1.12

## 0.1.11

### Patch Changes

- @plinthjs/core@0.1.11
  - @plinthjs/support@0.1.11

## 0.1.10

### Patch Changes

- 7fcd742: Errors are now rendered against the request as route middleware passed it on, so a group-level `forceJson` (setting `Accept: application/json`) makes validation errors, 404s from bindings and other exceptions render as JSON. Before, only a global middleware could do that.
- 8db2f50: Security: `UploadedFile.hashName()` now takes the extension from the file's bytes when they are an image (new `guessExtension()`), and uses a random 40-hex base instead of `Math.random()`. An image with an HTML tail uploaded as `x.html` used to be stored as `.html` and served as a page.
- a3877e5: The HTTP kernel now honours an HTML form's `_method` field, as the docs for `@method("PUT")` describe: a `POST` with `_method` of `PUT`, `PATCH` or `DELETE` is dispatched as that verb before middleware runs. New `request.realMethod()` / `request.withMethod()`; opt out with `new HttpKernel(router, { methodOverride: false })`.
- @plinthjs/core@0.1.10
  - @plinthjs/support@0.1.10

## 0.1.9

### Patch Changes

- @plinthjs/core@0.1.9
  - @plinthjs/support@0.1.9

## 0.1.8

### Patch Changes

- @plinthjs/core@0.1.8
  - @plinthjs/support@0.1.8

## 0.1.7

### Patch Changes

- @plinthjs/core@0.1.7
- @plinthjs/support@0.1.7

## 0.1.6

### Patch Changes

- @plinthjs/core@0.1.6
- @plinthjs/support@0.1.6

## 0.1.5

### Patch Changes

- @plinthjs/core@0.1.5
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
  - @plinthjs/core@0.1.4
  - @plinthjs/support@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [9116436]
  - @plinthjs/support@0.1.3
  - @plinthjs/core@0.1.3

## 0.1.2

### Patch Changes

- 8c96453: Remove the remaining framework references and em dashes from the READMEs, package descriptions, and comments, and document how to connect the ORM to a database.
- Updated dependencies [8c96453]
  - @plinthjs/core@0.1.2
  - @plinthjs/support@0.1.2

## 0.1.1

### Patch Changes

- 789c863: Rename twelve packages to descriptive names (api-tokens, oauth-server, oauth-client, accounts, queue-supervisor, inspector, monitor, websockets, cluster, feature-flags, search, repl), point create-plinthjs-app at them, and generalize the docs and comments.
- Updated dependencies [789c863]
  - @plinthjs/core@0.1.1
  - @plinthjs/support@0.1.1

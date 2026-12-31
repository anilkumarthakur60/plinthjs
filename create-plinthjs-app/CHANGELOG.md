# create-plinthjs-app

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
- 3c08dd8: New apps use current versions of their development tools, without known vulnerabilities: Vite 8, Vitest 5, tsup 9 and React Router 7. They need Node 22.18 or newer.

## 0.1.21

### Patch Changes

- 1becbde: The terminal shows every request while you develop: its time, method, status, duration and path.
  
  - New apps print them unless `APP_ENV` is `production`. `APP_LOG_REQUESTS` in `.env` (`app.logRequests` in `src/config/app.ts`) turns it on or off.
  - `serve()` and `createServer()` take an `onRequest` function, called when a request is finished. `requestLogger()` is one that prints a line.

## 0.1.20

### Patch Changes

- 283e67d: Mail does what an application needs without extra wiring.
  
  - `view()` renders the `.html` files in `src/resources/mail`. It used to send the name of the view as the message. A mailer that cannot render views now refuses to send one.
  - `mail().queue()` and `mail().later()` use the app's queue.
  - Markdown emails have links, buttons, panels, images, tables, numbered lists and code, with a theme and a layout you can edit. `escapeMarkdown()` makes text from a user safe to include.
  - New on mailables: `embed()` for images inside the message, `header()`, `locale()`, `customize()`, `Attachment.fromStorage()`, and attaching any object with `toMailAttachment()`.
  - Tags and metadata are sent over SMTP and `sendmail` as headers.
  - `mailer.render()` returns the finished message for a preview. More assertions for senders, attachments, tags, headers and text that must not appear.
  - New apps have an event dispatcher: listen in `src/bootstrap/listeners.ts` and announce with `emit()`. The mailer waits for `MessageSending` listeners, which may change or stop a message.
  - `plinth add mail` creates a Markdown email, or one with a view when you pass `--view`.
  - New apps store queued jobs in a `longText` column, so MySQL accepts jobs larger than 64 KB.

## 0.1.19

### Patch Changes

- 5de1988: Everything you can set in a new app is in `src/config`, and every setting there does something.
  
  - Now settable: the address, port and body size of the server, trusted proxies, time zone of the schedule, login limits, "Remember me", two-factor steps, cookie path and `sameSite`, session encryption, password hashing cost, database collation, Redis queue prefix, view cache, and CORS for an API.
  - `APP_NAME` and `APP_LOCALE` change the pages without editing them.
  - `disk()` opens the disks of `config/filesystems.ts`.
  - `SqliteDriver` takes `foreignKeys`, `startSession` takes `expireOnClose` and `httpOnly`, and `queueCommands` takes `worker` with the defaults of `jobs run`.

## 0.1.18

### Patch Changes

- 69c8f73: New HTML apps have a `/jobs` page that shows what is running, waiting, finished and failed, with buttons to retry, delete and clear. Only the confirmed email addresses in `JOBS_ADMINS` can open it. Every starter keeps finished attempts in a `job_runs` table for seven days, and cleans up old data every night while `plinth schedule watch` runs.
  
  `DurableQueue.list()` returns running and waiting jobs, `DatabaseJobHistory` records attempts, and `DatabaseFailedJobs` has `recent`, `count` and a `retry` that never queues a job twice. A custom `QueueStore` needs a `list` method.
- 9edc647: A password reset link works once even when it is submitted several times at the same moment. The token is now used up before the password changes, in one database statement. A custom `TokenRepository` needs a `consume` method, and `DatabaseTokenRepository` no longer takes a `hasher`. New apps check the link with `PasswordBroker.tokenIsValid` before showing the form, so a used link leads to asking for a new one.
  
  `plinth jobs run` prints each job as it starts, finishes, goes back on the queue or fails. `work()` and `listen()` take an `onProgress` callback for the same information.

## 0.1.17

### Patch Changes

- dc4d009: New apps can use PostgreSQL: pass `--postgres`, pick it when asked, or set `DB_CONNECTION=pgsql`. The driver is in `src/database/postgres-driver.ts`, on the `pg` client, with a connection pool, transactions on their own connection and times in UTC. `DB_SCHEMA` and `DB_SSL` configure it further.
- 76c75ce: Tests in a new app can run its `plinth` commands, with an example in `tests/feature/console.test.ts`. Before, a test failed when a command imported another file of the app. In an existing app, copy `vitest.config.ts` from a new one.

## 0.1.16

### Patch Changes

- d858a17: New React, Vue and API apps come with accounts, as the HTML starter does: sign up, log in, password reset, email confirmation, two-factor authentication and account settings.
  
  - The React and Vue starters have pages for all of it, using session cookies.
  - The API starter answers a login with an access token. Set `FRONTEND_URL` to open password reset links in the website or app that uses the API.
  - `DatabaseTokenStore` in `@plinthjs/api-tokens` keeps access tokens in a database table.
  - `verifyCsrfToken()` publishes the session's current token. After logging in, the `XSRF-TOKEN` cookie held the old one, so the next request was refused.
  - `npm run typecheck` in a React or Vue app also checks the frontend.
- 1e38fcc: Transactions that run at the same time no longer affect each other. Before, all requests shared one transaction: when one rolled back, it could undo what another had saved, and on MySQL the statements of a transaction could run on different connections.
  
  - `Connection.transaction()` runs on a connection of its own, taken from the pool with the new optional `Driver.reserve()`. With a single connection (SQLite), transactions take turns, and writes from outside wait for the open one.
  - The MySQL driver in a new app supports this, and `DB_POOL` sets how many connections it may open. In an existing app, copy `src/database/mysql-driver.ts` from a new one.
  - The MySQL driver in a new app reads dates as the UTC they were saved in, whatever the server's time zone.
  - `qrSvg()` in `@plinthjs/accounts` draws a QR code, and the settings page of a new app shows one when setting up two-factor authentication.
  - SMTP can sign in with OAuth: `SmtpTransport` takes an `accessToken`, `oauthToken()` renews one from a refresh token, and a new app reads `MAIL_OAUTH_*` from `.env`.

## 0.1.15

### Patch Changes

- 2cb30bb: New web apps have complete account pages: forgotten passwords, email confirmation, "Keep me logged in", two-factor authentication with recovery codes, and a settings page for the profile, the password and deleting the account.
  
  - Changing or resetting a password now logs out every other session and remembered device.
  - `DatabaseTokenRepository` keeps password-reset tokens in a table, so every server and worker sees them.
  - `SessionGuard.remember()` keeps a user's existing token, so being remembered on a phone no longer forgets a laptop. Pass `true` as the second argument to replace the token.
  - When sending a reset link fails, the token is dropped, so the next attempt is not refused as too soon.
  - Each account page has its own rate limit instead of sharing one.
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
- 8460d8d: A new app works with current pnpm. It ships a `pnpm-workspace.yaml` that lets esbuild run its install script, so the install no longer stops at `ERR_PNPM_IGNORED_BUILDS`. It also asks for `@plinthjs/*` packages at least as new as the scaffolder, because pnpm could otherwise pick older ones that the generated code does not work with.

## 0.1.14

### Patch Changes

- 45c4495: Queued jobs can be stored in a database table or Redis and run by separate workers. `@plinthjs/queue` adds `DurableQueue` with `DatabaseQueueStore`, `RedisQueueStore`, `DatabaseFailedJobs` and `JobRegistry`. A generated app reads `QUEUE_CONNECTION` (`sync`, `database` or `redis`) and gains `queue:work`, `queue:failed`, `queue:retry` and `make:job`. `SESSION_DRIVER=redis` works too.
- f03e24b: A generated app can use Redis for the cache. It now has `config/redis.ts` (host, port, password and database from `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB` and `REDIS_CACHE_DB`), depends on `@plinthjs/redis`, and its `CacheServiceProvider` supplies the Redis connection, so `CACHE_STORE=redis` works without extra code. The connection opens on first use and closes when a console command ends.
  
  The Redis cache uses the `cache` connection, so `REDIS_CACHE_DB` takes effect, and cache keys start with the app's name, so apps that share a Redis server do not read each other's entries.
- 45c4495: The web, React and Vue starters have a new interface: a responsive layout with light and dark themes, accessible forms, and styled error pages in the web starter. Signing up sends a welcome email through the queue. The login form is filled with the demo account only outside production.

## 0.1.13

### Patch Changes

- 045a340: Mail transports and config-driven mailers. New transports, none needing a client library: `PostmarkTransport`, `ResendTransport`, `MailgunTransport` (sends the raw MIME), `SesTransport` (SES v2, AWS Signature V4), `SendmailTransport` (recipients as arguments, never a shell), and `FailoverTransport` / `RoundRobinTransport` with `retryAfter`. Hosted-service failures throw `MailHttpError` (`status`, `transient`). `MailManager` now builds mailers from the `config/mail.ts` `mailers` map (`transport: 'smtp' | 'sendmail' | 'postmark' | 'resend' | 'mailgun' | 'ses' | 'failover' | 'roundrobin' | 'log' | 'array'`), treats null/empty config values as unset, and `extendTransport()` registers custom transports that receive their config entry. The generated app's mail provider and `config/mail.ts` use it, so every listed mailer works with just environment variables.

## 0.1.12

### Patch Changes

- ad9272f: Cache drivers and repository additions. New stores: `RedisStore`, `DatabaseStore`, `MemcachedStore`, `DynamoDbStore` (with a SigV4 `DynamoDbHttpClient`), `MongoDbStore`, `NullStore` and `FailoverStore`, none with a client-library dependency. `CacheManager` now builds stores from the `config/cache.ts` `stores` map (`driver: 'redis' | 'database' | 'memcached' | 'dynamodb' | 'mongodb' | 'null' | 'failover' | 'array' | 'file'`) with `connections` resolvers, so `CACHE_STORE=redis` works without provider code, and per-store `events: false`. New repository methods: `get(key, default)` (value or closure), `memo()`, `restoreLock`, `withoutOverlapping`, `funnel(...).run()` (with `LimiterTimeoutError`; `run` rather than `then`, which would make the limiter look like a promise); new events `RetrievingKey`, `RetrievingManyKeys`, `WritingKey`, `WritingManyKeys`, `ForgettingKey`, `KeyForgetFailed`, `CacheFlushing`, `CacheFailedOver`. Stores may implement `releaseLock` for an atomic compare-and-delete, which Redis, database, Memcached, DynamoDB and MongoDB do.
  
  Fixes: `ArrayStore.increment` awaited between its read and write, so concurrent increments lost updates (25 parallel increments could count as 5); `FileStore.add` and `increment` could interleave the same way, letting two concurrent lock acquisitions both win. Both are now atomic within a process. The scaffold's cache migration now creates the single `cache` table the database store uses (`cache_key`, `value`, `expires_at`) instead of `cache` + `cache_locks`, and `config/cache.ts` lists every driver.
- bc02c0f: A generated app now uses its `config/mail.ts` and `config/cache.ts`. New `MailServiceProvider` and `CacheServiceProvider` bind a `MailManager` and a `CacheManager` built from that config under the `MAIL` and `CACHE` tokens, so `MAIL_MAILER=smtp` and `CACHE_STORE` take effect without provider code. `MailManager` takes a `from` option that sets the sender for messages that name none. Fixes the cache manager ignoring a `file` store's `path` from config (it demanded a `fileDirectory` option instead).

## 0.1.11

No changes in this release.

## 0.1.10

No changes in this release.

## 0.1.9

### Patch Changes

- 3a6ef44: The web starter's server-rendered frontend is now called `html` to match its `.html` views: the prompt reads "HTML templates", and the flag is `--html` (also `--frontend=html`). `--plinth` and `--frontend=plinth` still work as aliases.

## 0.1.8

### Patch Changes

- 57c6bff: Server-rendered views in new web apps now use the `.html` extension instead of `.plinth`, so editors, formatters and GitHub treat them as HTML with no extra setup. The generated view helper loads `src/resources/views/**/*.html` (`auth/login.html` renders as `auth.login`), and `.gitattributes` no longer needs a custom language entry. The engine itself is unchanged: it renders any template source by name. Apps created earlier keep working, since their view helper is their own code, and the Vite plugin's default refresh paths watch both `.html` and `.plinth` templates.

## 0.1.7

### Patch Changes

- cdb11ec: Fix the confusing "Unknown column 'name'" error when a database already has a `migrations` table made by another tool.
  - `Migrator` now checks the ledger table before using it. A `migrations` table without the `name` and `batch` columns throws `MigrationsTableError`, which explains what is wrong and what to do, and changes nothing.
  - The ledger table name is configurable: `new Migrator(db, { table: 'plinth_migrations' })`, `migrateCommands(connection, { migrationsTable })`, and `DB_MIGRATIONS_TABLE` in generated apps (their `migrate`, `migrate:rollback`, `migrate:refresh` and `migrate:status` commands read `database.migrations`). Plinth can then share a database with a tool that owns a `migrations` table.
  - The end-to-end scaffold check now covers a shared database, and runs `migrate:refresh --seed` for every starter.

## 0.1.6

### Patch Changes

- 2764d2f: Generated apps use lowercase, kebab-case, flatter folders and files under `src/`.
  - `src/app/Http/Controllers` is now `src/controllers`, `Http/Middleware` is `src/middleware`, `Providers` is `src/providers`, `Models` is `src/models`, `Console/Commands` is `src/commands`, `Support` is `src/support`, `Auth` is `src/auth`, and the MySQL driver is `src/database/mysql-driver.ts`. The `app/` level is gone.
  - File names are kebab-case (`home-controller.ts`, `app-service-provider.ts`, `migrate-command.ts`, `database-seeder.ts`, `user-factory.ts`); classes keep their names. Tests live in `tests/feature` and `tests/unit` as `example.test.ts`.
  - The `make:*` generators write to the new folders with kebab-case file names, and `db:seed --class=UserSeeder` finds `user-seeder.ts`.
  - `@plinthjs/vite-plugin`: the default `refresh: true` paths watch the new server folders instead of `src/app`.
  - Existing apps keep their layout; only newly scaffolded apps change.

- 4806bb9: Generated apps now keep all their code under `src/`.
  - `resources/` (views and frontend sources) moved to `src/resources/`, and the HTTP entry moved from `public/index.ts` to `src/server.ts`, next to `src/console.ts`. `public/` now holds static files only.
  - Scripts are `tsx watch src/server.ts`, `tsx src/server.ts` and `tsup src/server.ts`. The Vite entries are `src/resources/js/app.ts(x)`. The root `tsconfig.json` includes `src` and `tests` and leaves `src/resources` to the frontend's own `tsconfig.json`.
  - `@plinthjs/vite-plugin`: the default `refresh: true` paths now cover `src/resources/views`, `src/routes` and `src/app` as well as the same folders at the project root.
  - Existing apps keep their layout; only newly scaffolded apps change.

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

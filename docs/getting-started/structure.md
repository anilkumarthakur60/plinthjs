# Directory Structure

## Introduction

A generated Plinth application has a conventional layout, so you always know where a thing lives. All code lives under `src/`, in lowercase, kebab-case folders: the application, the HTTP entry `server.ts`, the console entry `console.ts`, and the views and frontend sources in `src/resources/`. Static files sit in `public/`, runtime files in `storage/`, and tests in `tests/`.

This page walks through the tree of the default web stack (server-rendered `.html` views) folder by folder, and notes where the API, Vue, and React stacks differ. It describes what `create-plinthjs-app` actually generates; see [Installation](/getting-started/installation) for how to create one.

```
blog/
├── public/
│   └── robots.txt
├── src/
│   ├── auth/
│   ├── bootstrap/
│   ├── commands/
│   ├── config/
│   ├── controllers/
│   ├── database/
│   ├── jobs/
│   ├── middleware/
│   ├── models/
│   ├── providers/
│   ├── resources/
│   │   ├── mail/
│   │   └── views/
│   ├── routes/
│   ├── support/
│   ├── console.ts
│   └── server.ts
├── storage/
│   ├── app/
│   ├── framework/
│   └── logs/
├── tests/
│   ├── feature/
│   └── unit/
├── .env
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## The root directory

### package.json

The scripts are the commands you will run most:

| Script                        | What it runs                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm run dev`                 | `plinth app dev`: the server and the rest of `src/config/dev.ts`, restarting when source files change |
| `npm start`                   | `node dist/server.js`: the built server; run the build first                                          |
| `npm run build`               | `tsup`: bundles `src/server.ts` into `dist/server.js`                                                 |
| `npm run plinth -- <command>` | The `plinth` command line tool (see below)                                                            |
| `npm test`                    | `vitest run`                                                                                          |
| `npm run typecheck`           | `tsc --noEmit`                                                                                        |

The Vue and React stacks add `frontend:dev` (`vite`) and `frontend:build` (`vite build`).

### The plinth command

The `plinth` command comes from the `@plinthjs/cli` package. It finds the project from any folder, runs `src/console.ts` with `tsx`, and passes the command along, for example `npx plinth db migrate`. There is no launcher file in the project. See [The plinth command](/getting-started/cli) and [Console](/digging-deeper/console).

### .env and .env.example

`.env` holds the settings for this machine, including the generated `APP_KEY`. It is ignored by git. `.env.example` documents every key and is committed. See [Configuration](/getting-started/configuration).

### Other files

`tsconfig.json` enables strict TypeScript with ES modules. `.editorconfig` and `.gitattributes` set editor and line-ending defaults. `.gitignore` excludes `node_modules`, `dist`, `.env`, log files, and the SQLite database. `README.md` is a short readme for the new project. `pnpm-workspace.yaml` lists the packages pnpm may run install scripts for (`esbuild`); other package managers ignore it.

## public

`public` holds static files and nothing else, so you can serve or copy the folder as it is.

`robots.txt` is the only static file the scaffold includes. Plinth's kernel routes requests; it does not serve static files by itself. In the Vue and React stacks a fallback route in `src/routes/web.ts` serves built assets from `public/build`, and the `public/build` and `public/hot` paths are ignored by git.

## src

Everything that is application code lives in `src/`.

Folder and file names are lowercase and kebab-case, and each folder has one job:

### src/controllers

A base `controller.ts` that all your controllers extend, plus the controllers for each stack: `home-controller.ts` and `dashboard-controller.ts` in the web stack, `auth/authenticated-session-controller.ts` and `auth/registered-user-controller.ts` for login and registration, and `health-controller.ts` in the API stack. See [Controllers](/basics/controllers).

### src/middleware

The web stack's middleware: `authenticate.ts` (redirects guests to `/login`), `redirect-if-authenticated.ts` (keeps signed-in users away from the login and register pages), and `share-current-user.ts` (looks up the signed-in user once per request). See [Middleware](/basics/middleware).

### src/providers

The service providers. `app-service-provider.ts` binds the database connection, the logger, and the exception handler. The web stack adds `auth-service-provider.ts`, which binds the password hasher, the session manager, and the user provider. See [Service Providers](/concepts/providers).

`redis-service-provider.ts`, `cache-service-provider.ts`, `mail-service-provider.ts` and `queue-service-provider.ts` build those services from their config files.

### src/jobs

Work that runs on the queue. It includes the emails that confirm an address and reset a password, and `send-queued-mail.ts`, which sends what you queue with `mail().queue()`; `plinth add job` adds more. See [Queues](/digging-deeper/queues).

### src/auth

`database-user-provider.ts` looks users up in the `users` table for the authentication guards, and `database-user-repository.ts` reads and writes them for the accounts. See [Authentication](/security/authentication) and [Accounts](/security/accounts).

### src/models

`user.ts`, a typed helper over the query builder for the `users` table.

### src/commands

Your console commands. Every command class here is loaded, so `plinth add command` is all it takes to add one; `hello-command.ts` is an example. The framework's own commands are registered in `src/routes/console.ts`, and scheduled tasks go in `src/routes/schedule.ts`. See [Console](/digging-deeper/console).

### src/support

Small helpers: `container.ts` (the `app()` and `db()` accessors), `http.ts` (`redirect`, `back`, a login throttle, and `forceJson`, which the API stack uses to make every error render as JSON), `queue.ts` (`dispatch`), `cleanup.ts` (what `plinth app clean` deletes), `events.ts` (`emit`), `mail.ts` (`mail()`, which sends email), `mail-views.ts` (renders the templates in `src/resources/mail`), `account.ts` (what the accounts use), `auth.ts` (the session guard and `currentUser`, not in the API stack), and in the HTML stack `view.ts` (the view renderer) and `errors.ts` (the error pages). The React, Vue and API stacks have `sign-in.ts`, which signs a user in with a session cookie or an access token.

### src/bootstrap

`bootstrap/app.ts` creates the `Application`, merges the config files, and boots the service providers. Both `src/server.ts` and `console.ts` call it, so the web server and the console start from the same place. `bootstrap/env.ts` loads `.env` into the process environment before any config file is read. `bootstrap/providers.ts` is the list of service providers: add yours here. `bootstrap/jobs.ts` is the list of job classes a queue worker may run. `bootstrap/listeners.ts` says what happens when an [event](/digging-deeper/events) is emitted. `bootstrap/kernel.ts` builds the HTTP kernel: the routes from `bootstrap/router.ts`, and the middleware every request goes through.

### src/config

One file per area of configuration: `app`, `auth`, `cache`, `database`, `filesystems`, `hashing`, `logging`, `mail`, `queue`, `redis`, `services`, and `session`. See [Configuration](/getting-started/configuration).

### src/resources

`src/resources/views` holds the `.html` templates. A template at `src/resources/views/auth/login.html` is rendered with the dotted name `auth.login`. The web stack includes a shared layout and a few pages:

```
src/resources/views/
├── layouts/app.html
├── auth/login.html
├── auth/register.html
├── errors/error.html
├── partials/styles.html
├── dashboard.html
└── welcome.html
```

`partials/styles.html` is the stylesheet, included by the layout. The colours are variables at the top of it, for the light and dark themes. `errors/error.html` is the page visitors see for errors such as 404.

See [Views](/basics/views). The Vue and React stacks have no `.html` views. They have `src/resources/js` (the entry `app.ts` and `App.vue`, or `app.tsx`, the API client `api.ts`, and the `pages`), `src/resources/css`, and a `src/resources/tsconfig.json` for the frontend code; `vite.config.ts` at the project root points the build at the entry file. See [Vite](/basics/vite). The API stack has no `resources` directory.

### src/routes

`routes/web.ts` registers the routes of the web stacks, and `routes/api.ts` registers the API stack's routes. The React, Vue and API stacks keep the account endpoints in `routes/account.ts`. Each file exports a function that receives the `Router`. Every stack defines a `GET /up` health route, covered in [Deployment](/getting-started/deployment). `routes/console.ts` registers the console commands on the console kernel; add your own command classes there. See [Routing](/basics/routing).

### src/database

- `mysql-driver.ts` is the driver used when `DB_CONNECTION` is `mysql` or `mariadb`, and `postgres-driver.ts` the one for `pgsql`.
- `migrations` contains the default migrations: `create_users_table` (which also creates `password_reset_tokens` and `sessions`), `create_cache_table` (`cache` and `cache_locks`), `create_jobs_table` (`jobs`, `job_batches`, and `failed_jobs`), and `create_job_runs_table` (finished jobs, for the `/jobs` page). The API stack adds `create_personal_access_tokens_table`. File names start with a timestamp and run in order. See [Migrations](/database/migrations).
- `seeders` contains `database-seeder.ts`. It creates the demo account `test@example.com`. See [Seeding](/database/seeding).
- `factories` contains `user-factory.ts`, a small function that builds user rows for tests and seeders.

### src/server.ts

`src/server.ts` is the HTTP entry point: the file you run to serve the app. It boots the application, builds the router, registers the global middleware, creates an `HttpKernel`, and starts listening with `serve`. It also installs graceful shutdown. If you want to add a global middleware, change the port handling, or swap the server, this is the file to edit. [The Request Lifecycle](/concepts/lifecycle) explains what it does.

### src/console.ts

The console entry point. It boots the application, builds the command kernel from `routes/console.ts`, runs the command you typed, and closes the database connection so the process can exit.

## storage

`storage` holds files the application writes at runtime. Each directory has a `.gitignore` that excludes its contents but keeps the directory itself.

- `storage/app` is for files your application stores.
- `storage/framework` holds framework-generated files: `cache`, `sessions`, and `views`.
- `storage/logs` holds the log file written by the logger.
- `storage/database.sqlite` is created the first time you run `plinth db migrate` with the default SQLite connection.

The directory must be writable by the user that runs the application.

## tests

`tests/feature` and `tests/unit` contain example tests, run with Vitest (`vitest.config.ts`). The feature examples boot the application through `createApplication()` to check the config, and run a `plinth` command; the unit example tests the user factory. See [Testing](/testing/overview).

## Where to go next

To learn how a request travels through `src/server.ts`, `routes/web.ts` and a controller, read [The Request Lifecycle](/concepts/lifecycle).

# create-mason-app

> Scaffold a new [Mason](../README.md) application — the `laravel new` equivalent for the
> JavaScript ecosystem.

Mason is a faithful, **dependency-free** TypeScript recreation of the Laravel framework. This is
its project scaffolder: one command spins up a ready-to-run app wired to the `@mason/*` packages.

## Usage

Use the standard npm `create` convention (no global install needed):

```bash
npm  create mason-app@latest blog     # npm
pnpm create mason-app blog            # pnpm
yarn create mason-app blog            # yarn
npx  create-mason-app blog            # equivalent, explicit

cd blog
npm install
npx tsx artisan migrate               # create the SQLite schema (storage/database.sqlite)
npm run dev                           # boots an HTTP server on node:http (default :3000)
```

Run it without a name to be prompted for everything interactively.

## Starter stacks

You're asked to pick a stack (or pass a flag):

| Stack   | Flag    | Includes                                                                   |
| ------- | ------- | -------------------------------------------------------------------------- |
| **web** | `--web` | Routes + controllers + a frontend (your pick of `.mason` / Vue / React)    |
| **api** | `--api` | Lean JSON controllers + request validation (`@mason/validation`), no views |

### Web frontend

For the **web** stack you also pick a frontend (or pass a flag):

| Frontend  | Flag      | Includes                                                                           |
| --------- | --------- | ---------------------------------------------------------------------------------- |
| **mason** | `--mason` | Server-rendered `.mason` views + **a full auth starter** (the default; see below)  |
| **vue**   | `--vue`   | A Vite-bundled Vue SPA wired through `@mason/vite` (+ a `/api/message` endpoint)   |
| **react** | `--react` | A Vite-bundled React SPA wired through `@mason/vite` (+ a `/api/message` endpoint) |

The Vue/React stacks serve an HTML shell carrying the `@mason/vite` tags and an empty `#app`; the
SPA boots client-side and calls a small JSON route to prove the round-trip. `@mason/vite` switches
between the Vite dev server (HMR) and the built manifest automatically. A frontend flag implies
`--web`, so `create-mason-app blog --react` is all you need.

### The mason auth starter (default)

The default **mason** stack is more than a hello-world — it ships a working app, the way
`laravel new` + Breeze does, but baked in:

- **A beautiful landing page** — a gradient hero + feature cards (`resources/views/welcome.mason`),
  with a shared layout (`resources/views/layouts/app.mason`) whose nav reflects the auth state.
- **Complete authentication** — register, login, and logout, built on `@mason/auth`'s
  `SessionGuard`, `@mason/session` (file-backed sessions), and scrypt password hashing via
  `@mason/encryption`. Forms are CSRF-protected and validated with `@mason/validation`, with
  errors and old input flashed back on failure.
- **A protected dashboard** — guarded by an `authenticate` middleware (guests are redirected to
  `/login`); login/register are guarded by a `guest` middleware.

It's wired through an `AuthServiceProvider` (binding the hasher, session manager, and a
database-backed `DatabaseUserProvider`), a `ShareCurrentUser` global middleware, and an `app()`
helper — all type-checked, lint-clean, and ready to extend.

## Options

| Flag                             | Description                                                        |
| -------------------------------- | ------------------------------------------------------------------ |
| `<name>`                         | Project directory/name (positional; prompted if omitted)           |
| `--stack=<web\|api>`             | Choose the starter stack (or use `--web` / `--api`)                |
| `--frontend=<mason\|vue\|react>` | Web frontend (or use `--mason` / `--vue` / `--react`)              |
| `--no-git`                       | Skip initialising a git repository                                 |
| `--no-install`                   | Skip installing dependencies                                       |
| `--link`                         | Use `workspace:*` for `@mason/*` deps (for in-monorepo dogfooding) |
| `-h`, `--help`                   | Show help                                                          |
| `-v`, `--version`                | Show the version                                                   |

The package manager is auto-detected from `npm_config_user_agent` (npm / pnpm / yarn).

## What it generates

Every app mirrors a fresh **Laravel** skeleton, with the source rooted under `src/`:

```
blog/
├── src/
│   ├── app/
│   │   ├── Http/Controllers/        # base Controller + HomeController / HealthController
│   │   ├── Models/User.ts           # typed query-builder helper (Mason has no Eloquent yet)
│   │   └── Providers/AppServiceProvider.ts
│   ├── bootstrap/{app.ts, providers.ts}     # the bootstrap/app.php equivalent
│   ├── config/{app.ts, database.ts}
│   ├── console.ts                   # console entry (run by ./artisan)
│   ├── database/
│   │   ├── migrations/0001_..._create_users_table.ts
│   │   ├── seeders/DatabaseSeeder.ts
│   │   └── factories/UserFactory.ts
│   └── routes/                      # web.ts | api.ts + console.ts
├── public/index.ts                  # HTTP entry (the public/index.php equivalent)
├── resources/views/welcome.mason    # (mason) — or resources/js + css (vue/react)
├── storage/{app, framework, logs}/
├── tests/{Feature, Unit}/
├── artisan                          # console launcher — npx tsx artisan <command>
└── package.json  tsconfig.json  .editorconfig  .env.example  .gitattributes  .gitignore
```

- **mason** (default): the auth starter — a landing page, a shared layout, register/login/dashboard
  views under `resources/views/`, plus the controllers, middleware, and providers that power them.
- **vue / react**: a Vite SPA (`resources/js`, `vite.config.ts`) served through `@mason/vite` — run
  `npm run frontend:dev` alongside `npm run dev`, then `npm run frontend:build` for production.
- **api**: a JSON `HealthController` with `@mason/validation`; no `resources/`.

The default database is SQLite at `storage/database.sqlite` (Node's built-in `node:sqlite` — no
native deps).

## Artisan

Every app ships an `artisan` console (the Laravel equivalent — a tiny launcher that runs the
TypeScript console through `tsx`):

```bash
npx tsx artisan list       # list commands
npx tsx artisan migrate    # run database migrations
npx tsx artisan db:seed    # seed the database
npx tsx artisan inspire    # a closure-command example
```

Add your own commands in `src/routes/console.ts`.

## Requirements

- **Node.js 22+** (the framework builds on modern Node built-ins; `@mason/database` uses
  `node:sqlite`).

## A note on installing the generated app

The generated `package.json` pins `@mason/*` at `^0.1.0`, so a plain `npm install` resolves them
**once those packages are published to npm**. Until then:

- Inside the Mason monorepo, scaffold with `--link` to get `workspace:*` ranges that resolve
  through the workspace, or
- Link the local build into the project's `node_modules/@mason/*` (the framework packages ship a
  built `dist/`) and run with `tsx`.

After publishing (`pnpm release`), `npm install && npm run dev` just works, anywhere.

## How it's built

`create-mason-app` is a small Node CLI that dogfoods Mason's own `@mason/console` prompt suite. The
starter stacks (and the web frontends) are embedded as data and written through a pure,
fs-seam-injected `scaffold()` function, so the generator is fully unit-tested without touching disk.

## License

[MIT](../LICENSE)

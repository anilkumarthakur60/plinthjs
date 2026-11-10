# Plinth

> **"A batteries-included framework for JavaScript."** A faithful recreation of the conventional full-stack web framework experience in TypeScript,
> built from scratch, with **zero runtime dependencies**.

**Packages publish under the `@plinthjs/*` npm scope.** The codename `plinth` stays for now (the
`npm` scope `@plinth` belongs to another account). Switched from the earlier `Forge` codename
because Forge is itself one of the ecosystem products covered.

## Status

✅ **The scope contract is 100% shipped.** Every tracked component is built — **43 packages,
3,400+ tests**, all green (build · typecheck · lint · format), with **zero runtime dependencies**.
That's the full core, the dependency-free ecosystem (Sanctum, Passport,
Fortify, Socialite, Scout, Octane, Horizon, Pulse, Telescope, Reverb/broadcasting, Tinker), and
even Redis — a from-scratch RESP client over `node:net`, no external client. First-party products
that fall outside a dependency-free, backend-only framework (admin panels, billing, and
browser/dev-environment tooling) are intentionally out of scope.

See [`docs/scope/component-map.md`](docs/scope/component-map.md) for the full per-component
status and [`docs/adr/`](docs/adr/) for the decisions that anchor the design.

## Create a new app

The `the framework new` equivalent — scaffold a project with the npm-ecosystem `create` convention:

```bash
npm  create plinthjs-app blog       # or: pnpm create plinthjs-app blog
npx  create-plinthjs-app blog       # equivalent

cd blog && pnpm dev              # boots an HTTP server on node:http
```

It prompts for a starter **stack** — `web` (routes + controllers + a frontend) or `api` (lean JSON +
validation) — or pass `--web` / `--api`. The **web** stack then offers a **frontend**: `--plinth`
(server-rendered `.plinth` views, the default), `--vue`, or `--react` (a Vite-bundled SPA wired
through `@plinthjs/vite`). A frontend flag implies `--web`, so `create-plinthjs-app blog --react` is
enough. The default **plinth** stack isn't a hello-world — it's a Breeze-style starter with a
beautiful landing page, complete session authentication (register / login / logout, CSRF-protected
and validated, scrypt-hashed passwords), and a protected dashboard, all baked in. Every generated
app mirrors a conventional full-stack layout
with the source under `src/` (`app/Http/Controllers`, `app/Models`, `app/Providers`, `bootstrap/`,
`config/`, `database/{migrations,seeders,factories}`, `routes/`, plus top-level `public/`,
`storage/`, `tests/`) and an `artisan` console (`npx tsx artisan migrate`), the full default
config tree (`config/app`, `auth`, `cache`, `database`, `filesystems`, `hashing`, `logging`, `mail`,
`queue`, `services`, `session`) loaded from `.env`. The default database is **SQLite** (zero-config,
via `node:sqlite`), with **MySQL/MariaDB** configured and ready — flip `DB_CONNECTION=mysql` in `.env`
and `npm install mysql2`; `@plinthjs/database` supplies the MySQL SQL dialect and the app ships the
`mysql2`-backed driver (the framework itself stays dependency-free). (The scaffolder lives in
[`create-plinthjs-app/`](create-plinthjs-app); it dogfoods `@plinthjs/console`'s prompt suite.)

## Dependency-free by design

Plinth has **no external runtime dependencies** — every package is built on Node's built-ins
(`node:http`, `node:crypto`, `node:fs`, `node:child_process`, `node:worker_threads`, …) behind
small, swappable seams. Where other frameworks wrap a battle-tested library, Plinth builds the
same surface itself: its own container, router, query builder, view compiler, queue,
cache, and so on. Drivers that inherently need a third party (Redis, S3, pino, BullMQ, a real
SMTP transport) are left as seams to implement, not bundled.

## Packages

| Area                  | `@plinthjs/*`                                                                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Foundation**        | `support` (collections, `Str`/`Arr`/`Num`, pipeline, UUID/ULID), `contracts` (interfaces-only), `core` (container, providers, config, facades, application) |
| **HTTP**              | `http` (router, request/response, middleware, kernel, controllers, uploads), `session`, `validation`, `http-client`                                         |
| **Data**              | `database` (query builder + grammar, transactions, pagination, seeding), `orm` (active-record models, relations, casts, factories, API resources)           |
| **Queueing & events** | `queue`, `bus` (command bus), `events`, `notifications`                                                                                                     |
| **Services**          | `cache`, `mail`, `logging`, `localization`, `scheduling`, `storage`, `rate-limiter`, `pennant` (feature flags), `redis` (RESP client over node:net)         |
| **System**            | `process` (OS processes), `concurrency` (async + worker drivers), `console`                                                                                 |
| **Security**          | `auth` (guards, providers, password reset, email verification), `authorization` (gates/policies), `encryption` (AES-GCM, scrypt hashing)                    |
| **Rendering**         | `view` (template compiler), `vite` (manifest + `@vite` tags), `vite-plugin`                                                                                 |
| **Auth ecosystem**    | `sanctum` (API tokens), `passport` (OAuth2 server), `fortify` (headless auth + TOTP 2FA), `socialite` (OAuth2 client)                                       |
| **Ops ecosystem**     | `octane` (warm-boot server), `horizon` (queue supervisor + metrics), `pulse` (perf recorder), `telescope` (debug recorder)                                  |
| **Realtime / search** | `broadcasting` (channels + drivers), `reverb` (WebSocket server), `scout` (search), `tinker` (REPL)                                                         |

Dependency floor: `support` → `core` → everything; `http` → `core`; `orm` → `database`;
`session`/`validation` → `http`. The graph stays acyclic.

## Layout

```
packages/         # the framework packages (@plinthjs/*)
admin/            # Nova-equivalent admin panel (sub-product, future)
create-plinthjs-app/ # scaffolder + starter stacks
apps/             # internal dogfooding apps
docs/             # ADRs, scope contract, and (later) the documentation site
```

## Toolchain

- **pnpm** workspaces + **Turborepo** for the monorepo
- **tsup** for dual ESM/CJS + type builds per package
- **Vitest** for tests
- **ESLint** (typescript-eslint strict + stylistic, type-checked) + **Prettier** for lint/format
- **TypeScript** at maximal strictness (`isolatedDeclarations`, `exactOptionalPropertyTypes`,
  `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, …) — see
  [`docs/adr/0008-eslint-prettier-strict-typescript.md`](docs/adr/0008-eslint-prettier-strict-typescript.md)

## Development

```bash
pnpm install      # install the workspace
pnpm build        # build all packages (turbo)
pnpm test         # run all tests
pnpm typecheck    # type-check all packages
pnpm lint         # eslint .
pnpm format       # prettier --write .
pnpm check        # typecheck + lint + format:check
```

## License

[MIT](LICENSE)

# Mason

> **"Laravel for JavaScript."** A faithful recreation of the Laravel framework in TypeScript —
> built from scratch, with **zero runtime dependencies**.

**Codename `mason` / scope `@mason/*` is a placeholder** — verify npm scope and domain
availability before publishing. (Switched from the earlier `Forge` codename because Laravel
Forge is itself one of the ecosystem products covered.)

## Status

✅ **The framework and its dependency-free ecosystem are feature-complete.** Everything buildable
within the no-runtime-dependencies mandate is shipped — **41 packages, 3,300+ tests**, all green
(build · typecheck · lint · format). That includes the full Illuminate-equivalent core _and_ the
deps-free ecosystem (Sanctum, Passport, Fortify, Socialite, Scout, Octane, Horizon, Pulse,
Telescope, Reverb/broadcasting, Tinker). What remains unbuilt are the rows that inherently need an
external dependency (Redis, Spark/Cashier billing, Dusk/Envoy), a browser/frontend (Nova, Breeze,
Jetstream), or a dev-environment tool (Sail, Valet) — all outside the dependency-free + no-frontend
scope.

See [`docs/scope/component-map.md`](docs/scope/component-map.md) for the full per-component
status and [`docs/adr/`](docs/adr/) for the decisions that anchor the design.

## Dependency-free by design

Mason has **no external runtime dependencies** — every package is built on Node's built-ins
(`node:http`, `node:crypto`, `node:fs`, `node:child_process`, `node:worker_threads`, …) behind
small, swappable seams. Where Laravel wraps a battle-tested library, Mason builds the
Laravel-shaped surface itself: its own container, router, query builder, view compiler, queue,
cache, and so on. Drivers that inherently need a third party (Redis, S3, pino, BullMQ, a real
SMTP transport) are left as seams to implement, not bundled.

## Packages

| Area                  | `@mason/*`                                                                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Foundation**        | `support` (collections, `Str`/`Arr`/`Num`, pipeline, UUID/ULID), `contracts` (interfaces-only), `core` (container, providers, config, facades, application) |
| **HTTP**              | `http` (router, request/response, middleware, kernel, controllers, uploads), `session`, `validation`, `http-client`                                         |
| **Data**              | `database` (query builder + grammar, transactions, pagination, seeding), `orm` (active-record models, relations, casts, factories, API resources)           |
| **Queueing & events** | `queue`, `bus` (command bus), `events`, `notifications`                                                                                                     |
| **Services**          | `cache`, `mail`, `logging`, `localization`, `scheduling`, `storage`, `rate-limiter`, `pennant` (feature flags)                                              |
| **System**            | `process` (OS processes), `concurrency` (async + worker drivers), `console` (commands + Laravel-Prompts suite)                                              |
| **Security**          | `auth` (guards, providers, password reset, email verification), `authorization` (gates/policies), `encryption` (AES-GCM, scrypt hashing)                    |
| **Rendering**         | `view` (Blade-equivalent compiler), `vite` (manifest + `@vite` tags)                                                                                        |
| **Auth ecosystem**    | `sanctum` (API tokens), `passport` (OAuth2 server), `fortify` (headless auth + TOTP 2FA), `socialite` (OAuth2 client)                                       |
| **Ops ecosystem**     | `octane` (warm-boot server), `horizon` (queue supervisor + metrics), `pulse` (perf recorder), `telescope` (debug recorder)                                  |
| **Realtime / search** | `broadcasting` (channels + drivers), `reverb` (WebSocket server), `scout` (search), `tinker` (REPL)                                                         |

Dependency floor: `support` → `core` → everything; `http` → `core`; `orm` → `database`;
`session`/`validation` → `http`. The graph stays acyclic.

## Layout

```
packages/         # the framework packages (@mason/*)
admin/            # Nova-equivalent admin panel (sub-product, future)
create-mason-app/ # scaffolder + starter stacks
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

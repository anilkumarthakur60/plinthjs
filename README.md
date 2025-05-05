# Mason

> **"Laravel for JavaScript."** A faithful recreation of the Laravel framework and its
> first-party ecosystem in TypeScript.

**Codename `mason` / scope `@mason/*` is a placeholder** — verify npm scope and domain
availability before publishing. (Switched from the earlier `Forge` codename because Laravel
Forge is itself one of the ecosystem products covered.)

## Status

🚧 **Tier 0 — Foundations.** This repo currently contains the monorepo skeleton, the
toolchain proven on `@mason/support`, the Architecture Decision Records for the five
foundational bets, and the living scope contract. Nothing is published yet.

See [`docs/scope/component-map.md`](docs/scope/component-map.md) for the full scope universe
and [`docs/adr/`](docs/adr/) for the decisions that anchor it.

## Layout

```
packages/        # the framework + ecosystem packages (@mason/*)
admin/           # Nova-equivalent admin panel (sub-product)
create-mason-app/# scaffolder + starter stacks
apps/playground/ # internal dogfooding app
docs/            # ADRs, scope contract, and (later) the documentation site
```

Dependency floor: `support` → `core` → everything. `orm` depends on `database`. The graph
stays acyclic.

## Toolchain

- **pnpm** workspaces + **Turborepo** for the monorepo
- **tsup** for dual ESM/CJS + type builds per package
- **Vitest** for tests
- **Biome** for lint/format (the `Pint`-equivalent for the repo itself)
- **Changesets** for versioned releases

## Development

```bash
pnpm install      # install the workspace
pnpm build        # build all packages (turbo)
pnpm test         # run all tests
pnpm typecheck    # type-check all packages
pnpm lint         # biome check
pnpm format       # biome format --write
```

## License

[MIT](LICENSE)

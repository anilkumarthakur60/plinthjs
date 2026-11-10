# ADR 0006 — Working codename `Plinth` / scope `@plinthjs/*`

- **Status:** Accepted (provisional — name not yet cleared)
- **Date:** 2026-06-04
- **Tier:** 0

## Context

The project needs a working name and an npm scope before any package can be referenced
internally. An earlier codename, `Forge`, was abandoned because **Laravel Forge is itself one
of the ecosystem products** covered by this roadmap (server provisioning SaaS) — reusing it
would be confusing.

## Decision

Use **`Plinth`** as the working codename and **`@plinthjs/*`** as the npm scope throughout the
monorepo.

This is explicitly a **placeholder**. Before publishing anything publicly:

- Verify the `@plinth` npm scope is available (or pick another).
- Check domain availability.
- Re-evaluate the name for trademark/clarity against the Laravel ecosystem.

## Consequences

- All internal references, package names, and the CLI binary use `plinth` / `@plinthjs/*` today.
- A rename later is a mechanical but repo-wide change (scope, binary name, docs); keep the name
  centralized where practical to ease that.
- Nothing is published until the name is cleared (see README status).

## Alternatives considered

- **`Forge`** — rejected (collides with Laravel Forge, an in-scope product).
- **Decide the final name now.** Premature; clearing npm/domain/trademark is its own task and
  should not block Tier 0 engineering.

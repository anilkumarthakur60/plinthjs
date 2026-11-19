# ADR 0008 - ESLint + Prettier with maximal-strict TypeScript

- **Status:** Accepted
- **Date:** 2026-06-07
- **Tier:** 0 (foundational; affects every package)

## Context

The Tier-0 toolchain used Biome for both linting and formatting. As the surface grew to 22 packages
we wanted (a) the broader, more granular rule ecosystem of ESLint - especially **type-aware** rules -
and (b) the de-facto-standard ESLint + Prettier flow most TypeScript contributors already know.
Because Plinth is a framework (consumed by others, long-lived), type and lint strictness is worth
maximizing even at some upfront cost.

An earlier, reverted attempt added ESLint + Prettier but left Prettier unconfigured, which
reformatted the whole codebase to non-house style. This ADR records the deliberate setup.

## Decision

Replace Biome with **ESLint 10 (flat config) + Prettier 3**, and raise TypeScript to maximal strict.

**Formatting - Prettier**, pinned to the established house style (single quotes, no semicolons,
trailing commas, 100 columns, 2-space) so the switch causes ~no reformat churn. ESLint owns
correctness only; `eslint-config-prettier` disables every stylistic rule Prettier owns.

**Linting - ESLint**, type-aware:

- `typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked`
- `eslint-plugin-import-x` - notably `no-cycle` (caught a real ORM `model ↔ model-builder ↔ query-builder`
  cycle) and import ordering
- `eslint-plugin-unicorn` (recommended, minus a few rules that fight idiomatic / DI code)
- `@vitest/eslint-plugin` for tests (blocks stray `.only`)
- `reportUnusedDisableDirectives: error` - no dead suppressions

Curated rule exceptions (deliberate design, not laxity), each documented in `eslint.config.js`:

- `no-non-null-assertion` **off** - `noUncheckedIndexedAccess` makes assertions the idiomatic way to
  assert known-present indexed access (mirrors the prior Biome `noNonNullAssertion: off`).
- `require-await` **off** - async methods implement async interface contracts even when a given
  implementation is synchronous (cache/queue/storage stores, dispatchers, etc.).
- In tests only: `no-empty-function` and `no-conditional-expect` relaxed.

**TypeScript - maximal strict** (added to `tsconfig.base.json`): `exactOptionalPropertyTypes`,
`isolatedDeclarations`, `noImplicitReturns`, `noPropertyAccessFromIndexSignature`,
`noUncheckedSideEffectImports`, `allowUnreachableCode: false`, `allowUnusedLabels: false` - on top of
the existing `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, etc. `isolatedDeclarations`
(every export explicitly typed) is the flagship choice for a library: faster, more reliable `.d.ts`
emit and a clear public API. We deliberately did **not** enable `erasableSyntaxOnly` - it would ban
parameter-property constructors (idiomatic for a DI framework) for no _type-safety_ gain.

**Module resolution:** `@plinthjs/*` is path-mapped to source (`paths` in `tsconfig.base.json`) and the
vestigial per-package `rootDir` removed, so `tsc` and ESLint's type-aware rules resolve cross-package
types from source with no build step required first. `@types/node` is now a root devDependency.

## Consequences

- A one-time sweep fixed ~258 lint + ~114 type findings to zero across all 22 packages; the full
  suite (1,211 tests) stayed green - no behavior change.
- `pnpm lint` and `pnpm typecheck` work without a prior build (source resolution).
  `isolatedDeclarations` is additionally enforced at build time via tsup's `.d.ts` emit.
- Contributors use the conventional ESLint + Prettier flow; editor setup is the ESLint + Prettier
  extensions (the Biome extension is no longer needed).
- Per-package typecheck re-resolves dependency _source_ (a known trade-off of path-mapping vs project
  references). Acceptable at this scale; revisit with project references if typecheck slows.

## Alternatives considered

- **Keep Biome.** Fast and all-in-one, but a narrower rule set, weaker type-aware linting, and not the
  flow most contributors expect.
- **Project references (composite).** The "most correct" monorepo typecheck (resolves via emitted
  `.d.ts`, no redundant re-checking), but heavier to set up across 22 packages. Path-mapping gives
  build-independent checks now; references remain a future option if typecheck slows.
- **Skip `isolatedDeclarations`.** Less upfront annotation, but loses the library-grade `.d.ts`
  guarantees. The codebase already annotated returns well, so the real cost was low (26 small fixes).

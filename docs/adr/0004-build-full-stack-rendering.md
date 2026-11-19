# ADR 0004 - Build the full-stack rendering layer (no scope cuts)

- **Status:** Accepted
- **Date:** 2026-06-04
- **Tier:** 7

## Context

The reference full-stack story spans a template engine, an SPA bridge, and a server-driven
reactive layer, with Alpine.js as the client sprinkle. The server-driven reactive layer
is the single hardest component in the whole roadmap: it needs server-side component state
serialized across requests, a wire protocol carrying state + actions + DOM diffs, a
DOM-morphing client runtime, and deep integration with validation, uploads, pagination, and
events.

It is tempting to cut the reactive layer. But a full-stack framework for JavaScript without the server-driven reactive layer
experience is incomplete: the reactive full-stack promise is a core part of the value.

## Decision

Build the full-stack rendering layer **completely**, in scope:

- **`@plinthjs/view`** - a template compiler (template → compiled JS render function),
  with the engine-vs-build decision deferred to [its own ADR](0000-template.md) at Tier 7.
- **`@plinthjs/spa-adapter`** - the SPA-bridge server adapter (clients exist for Vue/React).
- **`@plinthjs/reactive` + `@plinthjs/reactive-client`** - the server-driven reactive layer: server component
  runtime, wire protocol, and DOM morphing. **Budgeted as a multi-month sub-project.**
- **`@plinthjs/volt`** and **`@plinthjs/folio`** - functional single-file components and page-based
  file routing on top.
- **Alpine.js** is adopted directly (it is already JS).

## Consequences

- This is what makes Plinth genuinely full-stack and defines the **meaningful v1.0** (Tier 8:
  scaffold → authenticated, reactive CRUD app in minutes).
- The reactive layer carries the most schedule risk; it gets its own design ADRs and a
  continuous performance budget (Part V).
- We commit to maintaining a browser runtime, not just server code - a different testing and
  release discipline (the `reactive-client` package + Playwright via `@plinthjs/dusk`).

## Alternatives considered

- **Ship the SPA bridge only, skip the server-driven reactive layer.** Much cheaper, but abandons a defining
  part of the experience. Rejected - it is explicitly in scope ("no scope cuts").
- **Adopt an existing JS reactive framework wholesale.** None reproduce that model's
  server-state + wire-protocol model; adopting one would change the programming model rather
  than port it.

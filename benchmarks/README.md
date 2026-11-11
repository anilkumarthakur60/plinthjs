# Plinth throughput benchmarks

The harness behind Plinth's performance-first mandate: every hot-path change must be justified
here, measured against the same scenarios on the same machine in the same run. Contenders boot
sequentially in child processes so they never compete for cores; each gets a 2-second warm-up
before measurement (autocannon, 100 connections).

```sh
pnpm --filter @plinthjs/benchmarks bench          # plinth vs fastify vs express
pnpm --filter @plinthjs/benchmarks bench plinth    # one contender
BENCH_DURATION=10 BENCH_CONNECTIONS=200 ...    # knobs
```

## Scenarios

| scenario            | what it isolates                                                |
| ------------------- | --------------------------------------------------------------- |
| `hello`             | pure dispatch: one static route returning a small JSON body     |
| `params(50 routes)` | router scaling: hit 1 of 50 registered parametric routes        |
| `middleware(5)`     | pipeline overhead: a route behind five pass-through middlewares |
| `post-echo`         | body path: read + parse + re-serialize a small JSON POST        |

## Results - 2026-06-11, Node 22.22, Apple Silicon (darwin), 6s runs

After the profile-driven hot-path pass (dispatch-indexed router, per-route precomposed
middleware pipelines, lazy request parsing + bodyless GET fast path + 1 MiB body cap):

| scenario          |  plinth | fastify | express | plinth vs fastify |
| ----------------- | ------: | ------: | ------: | ----------------: |
| hello             | 102,688 |  87,083 |  23,221 |              +18% |
| params(50 routes) |  99,573 |  86,400 |  21,453 |              +15% |
| middleware(5)     | 102,155 |  85,888 |  21,101 |              +19% |
| post-echo         |  84,704 |  59,771 |  18,275 |              +42% |

Plinth's own same-run baseline before the pass: hello 63.4k, params 40.3k, middleware 34.3k,
post-echo 30.6k - i.e. +62% to +198% per scenario.

What the pass changed (all behavior pinned by the 289 `@plinthjs/http` tests, which stayed green):

- **Router** (`router.ts`): a lazily-built dispatch index - exact-match map for static routes
  (O(1)), parametric routes bucketed by method + segment count + first literal segment, matched
  via an ordered merge that preserves registration-order precedence, `{param?}` optionals,
  `where()` fallthrough, domains, HEAD-via-GET, fallback, and 405 allowed-method collection.
  Isolated `Router.match`: 655 → 114 ns/op on the params scenario.
- **Kernel/middleware** (`kernel.ts`, `middleware.ts`): each route's resolved middleware stack is
  composed once and cached per `Route` (invalidated on mutation; alias/group-referencing stacks
  stay uncached because the registries are mutable), and the handler-shape sniff
  (`Function.prototype.toString`) runs once per route instead of per request.
- **Request/body** (`request.ts`, `server.ts`): bodyless fast path (GET/HEAD never touch the
  stream), single-chunk bodies skip `Buffer.concat`, URL/query/body parsing is lazy and shared
  by reference on clone (the kernel's `withParams` was re-parsing JSON every request), and a
  configurable **max body size (default 1 MiB) rejects oversized requests with 413** - a 200 MB
  POST is refused in single-digit milliseconds with flat RSS, closing the verified DoS.

## Honest caveats

- Single machine, loopback, small JSON bodies: this measures framework overhead, not real
  workloads (DB, views, sessions change everything).
- Express 5 runs with `express.json()`, its conventional setup.
- Numbers vary run to run with machine load; only same-run comparisons are meaningful.

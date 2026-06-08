# Mason scope contract — the complete component map

> This is the **living scope contract**: the authoritative list of everything Mason intends to
> build, mapped Laravel → JavaScript. It is committed to the repo (Part VIII, step 5) and
> updated as scope evolves. Every row gets built — "no scope cuts."

**Status legend:** **Engine** = wrap an existing JS tool · **Build** = build from scratch ·
**Port** = direct translation · **Hard** = genuinely difficult (see
[the hard problems](../adr/0003-explicit-async-relationships.md) and roadmap Part VI).

**Package status** (this column tracks our progress, not Laravel's): `—` not started ·
`🚧` in progress · `✅` shipped.

---

## Core framework (Illuminate)

| Laravel component                                               | Mason approach                                                                                                                                                                                                                                                           | Difficulty | Pkg        | Status |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ---------- | ------ |
| Application / bootstrap / lifecycle                             | From-scratch `Application` (a `Container` subclass): provider register+boot lifecycle, booting/booted/terminating, env helpers, maintenance mode, node:path path helpers                                                                                                 | Build      | core       | ✅     |
| Service Container (binding, contextual, tagging)                | From-scratch `Container`: bind/singleton/instance/alias, contextual binding, tagging, bindIf/extend/resolving + before/after-resolving, `call` method injection, scoped, rebinding/refresh, flush                                                                        | Build      | core       | ✅     |
| Service Providers                                               | `ServiceProvider` base (register+boot lifecycle, async) + deferred providers (`provides`/lazy registration) + asset-publishing registry + `mergeConfigFrom`, orchestrated by the `Application`                                                                           | Build      | core       | ✅     |
| Facades                                                         | `Proxy`-based static proxy → container                                                                                                                                                                                                                                   | Hard       | core       | ✅     |
| Configuration (`config()`, env, caching)                        | `Config`: dot get/set/has/all + getMany/prepend/push, `.env` parsing + `env()`, config caching                                                                                                                                                                           | Build      | core       | ✅     |
| Routing (params, groups, subdomain, binding, caching, fallback) | Own `Router`: required/optional params, groups, named routes + URL gen, route-model binding, subdomain/domain routing, serializable route caching, fallback                                                                                                              | Build      | http       | ✅     |
| Middleware (global/route/group/terminable/params)               | Own middleware pipeline (`runMiddleware` + terminable) + named middleware groups + aliases (string refs resolved/expanded, cycle-guarded)                                                                                                                                | Port       | http       | ✅     |
| CSRF protection                                                 | `verifyCsrfToken` middleware over the session token (constant-time) + `except` URI exclusions (wildcard) + configurable XSRF-TOKEN cookie (sameSite/secure/path/domain)                                                                                                  | Port       | session    | ✅     |
| Controllers (resource, single-action, API resource)             | Container-resolved `[Controller, method]` actions + base `Controller` + `Router.resource`/`apiResource` (7 RESTful named routes; only/except/names/parameters) + invokable `__invoke` single-action controllers                                                          | Build      | http       | ✅     |
| HTTP Request (input, files, old input)                          | `Request`: input/query/json/only/except + typed boolean/integer/float/string/enum/collect + filled/missing/hasAny/whenHas/whenFilled + merge/mergeIfMissing; old input via session; multipart `UploadedFile` (file/files/hasFile/allFiles + store/move, raw-Buffer body) | Build      | http       | ✅     |
| HTTP Responses (redirects, macros, streamed, file/download)     | Response helpers + macros + redirects (flash intent) + file/download responses                                                                                                                                                                                           | Build      | http       | ✅     |
| URL generation (`url`, `route`, `action`, signed)               | Named-route URLs via `Router.url()` + HMAC signed/temporary URLs + validation                                                                                                                                                                                            | Build      | http       | ✅     |
| Session (drivers, flash)                                        | `Session`/`SessionManager` + `SessionStore` seam (Array + File/node:fs drivers; redis/db need drivers, out of dependency-free scope) + flash/now/reflash/keep + old-input + `startSession` middleware                                                                    | Build      | session    | ✅     |
| Validation (FormRequest, rules, error bags, conditional, array) | Rule `Validator` + error bag + `FormRequest`; conditional `required_*` + wildcard (`items.*.x`) rules                                                                                                                                                                    | Build      | validation | ✅     |
| Error handling (handler, HTTP exceptions, report/render)        | Own `ExceptionHandler`: JSON/HTML negotiation + structural status/errors render + reportable/renderable + ignore list + de-dup; the kernel resolves it from the container (`EXCEPTION_HANDLER`) and reports-then-renders                                                 | Build      | http/core  | ✅     |
| Logging (channels, stacks, context, drivers)                    | Monolog-style levels + handlers (array/console/single-file/daily-file over node:fs) + channels + shared context + stacks + Line/JSON formatters (pino/syslog/slack need drivers, out of dependency-free scope)                                                           | Build      | logging    | ✅     |
| Collections (full Illuminate API, higher-order, lazy)           | `Collection` (~full Illuminate API: map/filter/reduce/groupBy/sort*/where*/pluck + dot/undot/crossJoin/zip/sliding/split/partition/merge(Recursive)/replace(Recursive)/pipe(Into/Through) + keyed only/except/pull/forget/splice) + `LazyCollection`                     | Build      | support    | ✅     |
| Helpers (`Str`, `Arr`, `Number`, fluent strings)                | Helper suite                                                                                                                                                                                                                                                             | Build      | support    | ✅     |
| Pipeline                                                        | Port directly                                                                                                                                                                                                                                                            | Port       | support    | ✅     |
| Macroable / Conditionable / Tappable traits                     | Mixin utilities                                                                                                                                                                                                                                                          | Build      | support    | ✅     |

> **`support` Tier-1 core is shipped (`@mason/support` 0.1.0):** `Collection`/`collect`, `Arr`,
> `Str`/`Stringable`, `Num`, `Pipeline`, the three mixins, and the global helpers — 169 tests.
> The `Str`/`Number` long-tail and UUID/ULID generators now ship too: `Str` gains pattern matching
> (`is`/`isMatch`/`match`/`matchAll`), substring/word/replace/trim/wrap helpers, `swap`/`squish`/
> `ascii`/`excerpt`/base64, and `uuid`/`orderedUuid`/`ulid`/`isUuid`/`isUlid` (monotonic, node:crypto);
> `Num` gains `spell`, `forHumans`, `pairs`, and `parseInt`/`parseFloat`.
> **`LazyCollection` now ships** (generator-backed, re-iterable, infinite-sequence-safe via `range`/
> `times` + `take`; `map`/`filter`/`take`/`skip`/`takeWhile` lazy, `toArray`/`each`/`reduce`/`first`/
> `count`/`sum`/`collect` terminal; `Collection.lazy()` bridges eager→lazy). `Collection` gained a
> long-tail batch — `keys`/`mapWithKeys`/`firstWhere`/`whereNotIn`/`whereBetween`/`countBy`/`collapse`/
> `nth`/`sole`/`containsOneItem`/`mapInto`/`whereInstanceOf`/`take|skipWhile`/`take|skipUntil`/
> `duplicates` + static `times`/`wrap`. **`Collection` is now ✅** — a final batch of 53 methods
> landed (`dot`/`undot`, `crossJoin`/`zip`/`combine`/`flip`, `sliding`/`split`/`splitIn`/`pad`,
> `partition`/`mapToGroups`/`mapSpread`/`eachSpread`, `merge`/`mergeRecursive`/`replace`/
> `replaceRecursive`/`union`/`multiply`, `sortDesc`/`sortKeys`/`sortKeysDesc`/`sortKeysUsing`,
> `pipeInto`/`pipeThrough`/`reduceSpread`/`transform`, keyed `only`/`except`/`has`/`hasAny`/`forget`/
> `pull`/`put`/`pop`/`shift`/`splice`, `median`/`mode`/`percentage`, `search`/`firstOrFail`/`implode`/
> `forPage`, and the `*Strict` where-variants).
>
> **`core` Tier-1 surface is shipped (`@mason/core` 0.1.0):** `Container` (bindings, singletons,
> instances, aliases, tagging, contextual binding), `Config` + `.env` parsing/`env()`,
> `ServiceProvider`, `Application` (provider lifecycle), and the `Proxy`-backed facades — 56 tests.
> Now also: container `bindIf`/`singletonIf`/`extend`/`resolving`/`factory`/`forgetInstance`, app
> `booting`/`booted` callbacks + environment helpers (`isProduction`/`environment`), and
> `Config.cache()`/`loadCached` config caching. **Depth round:** container `call()` (method/closure
> injection), `scoped`/`scopedIf`/`forgetScopedInstances`, `beforeResolving`/`afterResolving`,
> `rebinding`/`refresh`, `flush`; app `terminating`/`terminate`, `runningInConsole` seam, maintenance
> mode (`down`/`up`/`isDownForMaintenance`), and `node:path` path helpers; `Config` `getMany`/`prepend`/
> `push` — so **Configuration, the `Container`, and the `Application` are now ✅** (all from-scratch
> and dependency-free). ADR-0001's original NestJS-as-runtime bet was superseded by its own
> amendment, so there is no Nest backing to wait on. **Service Providers** stays 🚧 only for
> deferred providers + asset-publishing helpers; the register→boot lifecycle itself is shipped.
>
> **`@mason/contracts` shipped (new foundation, 23 tests):** an interfaces/types-only, zero-runtime,
> dependency-free package — the `Illuminate\Contracts` equivalent. It holds the cross-package
> interfaces (`Arrayable`/`Jsonable`/`Renderable`; `HasHttpStatus`/`HasErrorBag`; `Hasher`,
> `Encrypter`; `Authenticatable`/`Guard`/`UserProvider`/`Rememberable`; `CacheStore`/`CacheRepository`;
> `ShouldQueue`/`QueueJob`; `Mailer`/`MailableContract`; `Disk`; `Container`/`Newable`;
> `Cast`/`CastEncrypter`) so concrete packages can depend on contracts (and `support`) instead of each
> other — the cleanest internal dependency, breaking cycles by construction. Existing packages migrate
> onto it incrementally.
>
> **Service-layer batch 2 (events / authorization / view / bus).** **`events`** gained `fake()`
> assertions, deferred `push`/`flush`, and queued listeners over an injectable queue seam (93 tests).
> **`authorization`** gained `authorize()` (403), `any`/`none`, resource abilities, and `getPolicyFor`
> (82). **`view`** gained `@isset`/`@empty`/`@switch`/`@once`/`@error`, `@class`/`@style` + boolean
> attribute directives, `@verbatim`, and component `AttributeBag`s — Blade is now comprehensive (96).
> **`bus`** gained `fake()` assertions, command chaining, `dispatchSync`/`dispatchNow`, and per-command
> middleware (83). All dependency-free.
>
> **`http` HTTP layer shipped (`@mason/http` 0.1.0):** an own lean layer over Node's built-in
> `node:http` — immutable `Request` + fluent `Response`, the `runMiddleware` pipeline (global/route/
> group + `terminate`), `HttpException`/`ExceptionHandler` (JSON-vs-HTML negotiation), the `Router`
> (required + optional params, groups with shared prefix/middleware, named routes + `Router.url()`
> generation, `fallback`, HEAD→GET, 404/405 with `Allow`), and the `HttpKernel` driving the request
> lifecycle — resolving `[Controller, method]` actions through the `@mason/core` container — plus a
> `createServer`/`serve` adapter. The kernel is socket-free (`kernel.handle(request)`), so the whole
> pipeline is unit-testable without a server. 42 tests.
>
> **Route-model binding + base `Controller` (5 tests).** `router.bind(key, resolver)` registers a
> resolver for `{key}` params (the Laravel `Route::bind`); the kernel resolves bindings for a matched
> route and attaches the models to the request, 404-ing when a resolver returns nullish (implicit
> "not found"). Handlers read `req.route('user')` — the bound model when bound, else the raw param
> (Laravel-faithful). `resolver(value, req)` may be sync or async. An abstract `Controller` base ships
> as the optional convention anchor for `[Controller, method]` actions.
>
> **`session` wired into HTTP (`@mason/session`):** `startSession` loads/persists the session over
> the request cookie and exposes it to handlers via `getSession(req)` (the `Request` now carries a
> generic attribute bag); `verifyCsrfToken` enforces the token on state-changing requests (`_token`
> field or `X-CSRF-TOKEN`/`X-XSRF-TOKEN` header, constant-time compare → `419`) and publishes the
> readable `XSRF-TOKEN` cookie. The kernel renders errors inside the pipeline, so session save and
> cookies still run on failed requests. 9 tests.
>
> **Session driver + old-input depth (31 tests).** A second `SessionStore` driver ships —
> `FileSessionStore` over `node:fs/promises` (envelope-on-disk, lazy dir creation, `gc()` by
> `touchedAt`, path-traversal-safe ids) alongside `ArraySessionStore` (redis/database drivers stay
> out of the dependency-free scope, behind the same seam). `Session` gained old-input/flash-input
> (`flashInput`/`getOldInput`/`old`/`hasOldInput`, dot-path via `dataGet`, aging out after one
> request) plus `push`/`remember`/`replace`/`only`/`except`/`missing`.
>
> **`validation` FormRequest layer shipped (`@mason/validation`, 9 tests):** `FormRequest` binds the
> rule `Validator` to an HTTP `Request`. Subclass it with `rules()` (plus optional `messages()`,
> `authorize()`, `prepareForValidation()`), then `validate()` — or the static `FormRequest.validate(req)`
> factory — authorizes (false → `AuthorizationError`, a 403) and validates (failure → `ValidationError`,
> a 422), returning only the validated subset. It reads the merged request input and exposes
> `errors()`/`passes()`/`input()`/`all()`. (`@mason/validation` now depends on `@mason/http`.)
>
> **End-to-end error rendering (9 tests).** The HTTP `ExceptionHandler` now renders errors
> _structurally_: any thrown error carrying a numeric `status` (and an optional `errors` bag) renders
> at that status, with the bag included as JSON. So a failed `FormRequest` becomes a `422` with its
> errors and an unauthorized one a `403` — and `ValidationError`/`AuthorizationError` carry those
> statuses — all without `@mason/http` depending on `@mason/validation` (no import cycle).
>
> **HTTP routing depth + handler report side (23 tests).** Routing gained subdomain/domain matching
> (`Route.domain('{account}.myapp.com')` — domain `{param}`s merge ahead of path params; a request
> `host()` accessor feeds matching, and domain-less routes still match any host) and serializable
> **route caching** (`Router.toCache()`/`fromCache()` round-trip controller-action routes; closure
> routes throw, mirroring Laravel's `route:cache`). The `ExceptionHandler` gained the full report side:
> `reportable`/`renderable` callbacks, an `ignore`/`dontReport` list (`HttpException` ignored by
> default) + `shouldReport`, `report()` with a settable sink, `withoutDuplicates()` de-dup, and an
> overridable `context()`.
>
> **HTTP middleware groups/aliases + typed Request input (39 tests).** The `Router` gained named
> `middlewareGroup`/`aliasMiddleware` registries; routes/groups may now reference middleware by
> string name, resolved at dispatch (alias → entry, group → expanded recursively, cycle-guarded,
> unknown → throw) while caching still records names. `Request` gained typed accessors
> (`boolean`/`integer`/`float`/`string`/`enum`/`collect`) plus `filled`/`missing`/`hasAny`/`whenHas`/
> `whenFilled`/`keys` and immutable `merge`/`mergeIfMissing` (clone with a merged-input overlay).
> So **Middleware is now ✅**; HTTP Request stays 🚧 only for multipart file uploads.
>
> **Conditional + array validation shipped (10 tests) — `@mason/validation` is now complete.** The
> implicit conditional rules `required_if`/`required_unless`/`required_with`/`required_with_all`/
> `required_without`/`required_without_all` run even on empty values and gate on sibling fields.
> Wildcard rule paths (`items.*.name`, `tags.*`) expand against the data so each array element is
> validated, and `validated()` rebuilds proper arrays for the matched paths.

## Database & ORM

| Laravel component                                                                           | Mason approach                                                                                                                                                          | Difficulty | Pkg          | Status |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------ | ------ |
| Query Builder (joins, unions, subqueries, raw, aggregates, locking, chunking, lazy, upsert) | Own fluent builder + grammar over a driver seam; unions, upsert (ON CONFLICT), locking clauses, cursor pagination                                                       | Build      | database     | ✅     |
| Pagination (length-aware, simple, cursor)                                                   | LengthAware/Simple paginators + opaque-cursor `CursorPaginator`                                                                                                         | Build      | database/orm | ✅     |
| Migrations + Schema builder                                                                 | Fluent `Schema` + migration runner                                                                                                                                      | Build      | database     | ✅     |
| Seeding                                                                                     | `Seeder` base (run + nested `call`) + `runSeeders`/`Seeder.call` runner with once-dedup (mason CLI later)                                                               | Build      | database     | ✅     |
| DB connections (read/write split, multiple, transactions, deadlock retry)                   | `Connection` + driver seam + transactions/savepoints + deadlock retry + read/write split (sticky) + `DatabaseManager` (named connections, extend)                       | Build      | database     | ✅     |
| Redis integration                                                                           | Wrap ioredis                                                                                                                                                            | Engine     | database     | —      |
| Eloquent — models, mass assignment, defaults                                                | `Model` active record: fillable/guarded, fill/create/forceFill                                                                                                          | Build      | orm          | ✅     |
| Timestamps, soft deletes, pruning                                                           | created_at/updated_at + soft deletes (trashed/restore/withTrashed) + pruning (prunable/pruneAll)                                                                        | Build      | orm          | ✅     |
| CRUD, replicate, upsert                                                                     | save/create/find/all/update/delete/fresh + replicate + touch + firstOrCreate/updateOrCreate/firstOrNew + upsert + chunk/cursor/lazy + pruning                           | Build      | orm          | ✅     |
| Query scopes (local + global)                                                               | global scopes + named local scopes via `EloquentBuilder`                                                                                                                | Build      | orm          | ✅     |
| Model events / observers                                                                    | Lifecycle events (creating/created/…/restored) + `observe()` observers, cancelable via `false`                                                                          | Build      | orm          | ✅     |
| Relationships (hasOne/Many, belongsTo(Many), through, all morphs)                           | Relation classes (async — ADR-0003); all types shipped: has/belongs, belongsToMany, through, every morph                                                                | Build      | orm          | ✅     |
| Eager / lazy-eager / nested / constrained loading; withCount/withSum                        | `with` / `load` API + `withCount`/`withSum`/`withAvg`/`withMin`/`withMax` aggregates                                                                                    | Build      | orm          | ✅     |
| Associating related (attach/sync/save/create/associate), touching parents                   | Relation mutation API (attach/detach/sync/toggle, associate/dissociate, save/saveMany/create/createMany)                                                                | Build      | orm          | ✅     |
| Accessors / mutators / casts (custom, value objects, encrypted, json, enum)                 | cast system (int/float/bool/string/json/array/object/date/datetime + custom Cast, enum, encrypted) + accessors                                                          | Build      | orm          | ✅     |
| API Resources (resources, collections, conditional attrs, wrapping, pagination)             | `JsonResource`/`ResourceCollection` (when/whenLoaded, data wrapping, nested) + paginated collections (data/links/meta)                                                  | Build      | orm          | ✅     |
| Serialization (toArray/toJson, hidden/visible/appends, date format)                         | toJSON/toObject with hidden/visible/appends + casts + loaded relations                                                                                                  | Build      | orm          | ✅     |
| Factories (states, callbacks, relationships, sequences)                                     | `Factory` (count/state/sequence/make(One)/create(One)/raw + makeMany/createMany + afterMaking/afterCreating + for/has relationships); bring-your-own data, no Faker dep | Build      | orm          | ✅     |

> **`database` query layer shipped (`@mason/database` 0.1.0):** own `Connection` + `Grammar`
> (SQL compiler) + fluent `QueryBuilder` over a `Driver` seam, first driver Node's built-in
> `node:sqlite` (zero native deps). where/joins/groups/having/orders/limits, aggregates,
> insert/update/delete/insertGetId, transactions, `raw()` — 38 tests (compilation + real
> execution). Engine choice recorded in the [ADR-0002 amendment](../adr/0002-eloquent-on-typeorm.md).
> **Now also shipped:** `Schema`/`Blueprint`/`SchemaGrammar` + `Migration`/`Migrator` (DDL,
> foreign keys, ALTER ADD COLUMN, batched run/rollback), `LengthAwarePaginator`/`Paginator` +
> `paginate`/`simplePaginate`, and `DatabaseManager` (named/lazy/cached connections) — **194
> tests across the workspace**. Still 🚧: query-builder long tail (unions/upsert/locking/cursor
> pagination), read-write split + deadlock retry, seeding.

> **`orm` relationship prototype shipped (`@mason/orm` 0.0.1):** the ADR-0003 gating experiment.
> `Model` + `QueryBuilder` + `Relation` (`hasMany`/`hasOne`/`belongsTo`) over a pluggable
> `DataSource`, with the four async access patterns (`with`/`load`/`related`/throwing property)
> and **batched eager loading proven to avoid N+1** (16 tests). Decision recorded in
> [ADR-0007](../adr/0007-relationship-api-shape.md). **Now runs against real SQL**: the
> `ConnectionDataSource` adapter implements the seam over `@mason/database`, so the same
> `with`/`load`/`related` API executes through the query builder (4 integration tests).
> **Active-record layer shipped (`@mason/orm` 0.3.0, 89 tests):** mass-assignment (fillable/
> guarded), attribute casts (int/float/bool/string/json/array/object/date/datetime + custom),
> timestamps (injected clock), soft deletes (trashed/restore/withTrashed/onlyTrashed), CRUD over
> `@mason/database` (`save`/`create`/`find`/`findOrFail`/`all`/`update`/`delete`/`fresh`) with
> dirty-tracking, global + local scopes, and serialization (hidden/visible/appends). `Model.query()`
> stays the relationship builder; `Model.newQuery()` returns the new `EloquentBuilder` — the
> relationship layer is untouched (16 original tests still green). **Shipped:** factories (`Factory` +
> `defineFactory`/`factoryFor`, 11 tests), API resources (`JsonResource`/`ResourceCollection` —
> when/whenLoaded, wrapping, nesting, 7 tests), model events/observers (creating…restored, cancelable,
> `observe()` + `flushEventListeners`, 10 tests), and the relationship set `belongsToMany`,
> `morphMany`/`morphOne`/`morphTo` (pivot and polymorphic, N+1-safe eager loading, 11 tests).
>
> **Relationship set completed (10 tests):** `hasManyThrough`/`hasOneThrough` (parent → intermediate
> → related as two batched, N+1-safe queries over the no-join seam) and `morphToMany`/`morphedByMany`
> (polymorphic many-to-many — a `belongsToMany` whose pivot carries a `*_type` discriminator that
> scopes every read, delete, and insert, so one pivot table relates many model types). With these the
> Eloquent relationship surface is feature-complete: has/belongs-to, belongsToMany, both throughs, and
> every morph (`morphOne`/`morphMany`/`morphTo`/`morphToMany`/`morphedByMany`).
>
> **Association mutation shipped (14 tests):** the read-only `DataSource` seam grew `insert`/`delete`,
> so `belongsToMany` now supports `attach`/`detach`/`sync`/`toggle` (batched pivot writes, per-id
> pivot data via a `Map`, accepts ids or models); `belongsTo` gained `associate`/`dissociate` (sets
> the FK + loaded relation in memory); and the `hasOne`/`hasMany` family gained
> `save`/`saveMany`/`create`/`createMany` (set the FK, then persist through `@mason/database`). The
> relation instance is reachable for mutation via `model.relation(name)`.
>
> **Constrained eager loading shipped (5 tests):** `with`/`load` now accept constraint specs —
> `with({ posts: (q) => q.where('published', true) })` — alongside the existing string paths, and
> constraints apply at any depth (`{ 'posts.comments': (q) => q.where('approved', true) }`). The
> single constraint callback threads through every relation's `eagerLoad` (including the multi-query
> `belongsToMany`/`morphTo`/through relations).
>
> **Relationship aggregates shipped (6 tests):** `withCount`/`withSum`/`withAvg`/`withMin`/`withMax`
> store `${relation}_count` / `${relation}_${op}_${column}` on each model. Each reuses the relation's
> own `eagerLoad` (into a throwaway relation) so every relation type and per-aggregate constraint is
> honoured, then folds the rows to a number — and never clobbers a separately `with()`-loaded
> relation. With this the ORM eager-loading surface is complete.
>
> **Casts completed + `replicate`/`touch` (11 tests).** Two custom casts join the built-ins: `enumCast`
> (restricts a column to a fixed value set — member on read or `null`, throws on a bad write) and
> `encryptedCast` (transparent encrypt-at-rest over a structural `CastEncrypter`, so no ORM→encryption
> dependency). `replicate(except?)` returns an unsaved copy minus the key + timestamps, and `touch()`
> bumps and persists `updated_at`. Still 🚧 in this area: `upsert` (awaits a query-builder `upsert`)
> and model pruning.

## Console, services & security

| Laravel component                                                         | Mason approach                                                                                                                                                                                                                                                     | Difficulty | Pkg           | Status |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ------------- | ------ |
| Artisan console (commands, args/options, I/O, isolatable, signals, stubs) | Command base + signature parser + Kernel + injectable I/O (ask/secret/confirm/choice/table) + GeneratorCommand stubs (mason binary later)                                                                                                                          | Build      | console       | ✅     |
| Laravel Prompts (interactive CLI)                                         | Built deps-free over the Input/Output seams: text/password/confirm/select/multiselect/suggest/search/spin/progress + note/info/warning/error/intro/outro (line-based; TTY cursor-nav later)                                                                        | Build      | console       | ✅     |
| Task scheduling (cron, sub-minute, hooks, single-server, background)      | `CronExpression` + fluent `Schedule`/`Event` + due-resolution runner + before/after/onSuccess/onFailure + sendOutputTo/pingBefore/thenPing hooks + withoutOverlapping(TTL)/onOneServer + when/skip + between/unlessBetween + environments + full frequency helpers | Build      | scheduling    | ✅     |
| Cache (drivers, atomic locks, tagged, events, `remember`)                 | `CacheManager` + `Repository` + Array/File (node:fs) stores + atomic locks + tagged cache + remember/add/pull/many/putMany/increment/decrement (redis/memcached need drivers, out of dependency-free scope)                                                        | Build      | cache         | ✅     |
| Events / listeners (queued, subscribers, wildcard, discovery)             | `Dispatcher` (listen/dispatch/until/once/wildcard/subscribers) + fake() assertions + deferred push/flush + queued listeners (injectable queue seam)                                                                                                                | Build      | events        | ✅     |
| Queues (drivers, batching, chains, unique, rate-limit, retries, failed)   | Job + sync/array drivers + chains/batches/retries + delayed + unique + failed-job store + job middleware (no external broker — dependency-free)                                                                                                                    | Build      | queue         | ✅     |
| Mail (mailables, markdown, attachments, queued, drivers, preview)         | Mailable (from/cc/bcc/replyTo/with/view/tag/metadata/priority) + attachments + in-house markdown + render/preview + array/log transports + queued seam + `Mailer.fake()` assertions (dependency-free)                                                              | Build      | mail          | ✅     |
| Notifications (mail/database/broadcast/SMS/Slack, on-demand, queued)      | `Notification` + `Notifiable` + `NotificationSender` over array/database/mail channels + on-demand + queued seam + `shouldSend` gate + `NotificationSender.fake()` assertions (broadcast/SMS/Slack need drivers, out of dependency-free scope)                     | Build      | notifications | ✅     |
| File storage (local/S3/FTP, uploads, streaming, temp URLs, visibility)    | Disk + LocalDisk (node:fs) + MemoryDisk + scoped disk + full file/dir/metadata ops + manager (S3/FTP need deps — out of dependency-free scope)                                                                                                                     | Build      | storage       | ✅     |
| HTTP client (concurrent, retries, macros, fakes)                          | Fluent client over global `fetch`: retries w/ backoff, concurrent pool, auth/query builders, before-sending middleware, injectable fake                                                                                                                            | Build      | http-client   | ✅     |
| Localization (translations, pluralization, JSON strings)                  | `Translator`: nested keys, JSON-string keys, replacements, choice/ranges, fallback chain + FileLoader (node:fs) for grouped/JSON/namespaced (`pkg::group.key`) locale files                                                                                        | Build      | localization  | ✅     |
| Process (OS processes, async, pools)                                      | `@mason/process` over node:child_process: `PendingProcess` (command/cwd/env/timeout/input) -> `ProcessResult`/`InvokedProcess`, `Process.pool`, `Process.fake()` assertions                                                                                        | Build      | process       | ✅     |
| Context (contextual data across request/jobs)                             | `Context` over `AsyncLocalStorage` (run/get/set/has/forget/all, async-scoped + isolated)                                                                                                                                                                           | Build      | core          | ✅     |
| Concurrency                                                               | `@mason/concurrency`: shape-preserving `run`/`defer` over an async driver (event-loop fan-out) + worker-thread driver (node:worker_threads) + `ConcurrencyManager`                                                                                                 | Build      | concurrency   | ✅     |
| Rate limiting (`RateLimiter`)                                             | `RateLimiter` (named `for`/`limiter(s)`, attempt/hit/tooManyAttempts/remaining/availableIn/clear, injected clock) + `Limit` (perMinute/Hour/Day/none, by/response) + `GlobalLimit`                                                                                 | Build      | rate-limiter  | ✅     |
| Encryption                                                                | `Encrypter` AES-256-GCM over node:crypto                                                                                                                                                                                                                           | Port       | encryption    | ✅     |
| Hashing (bcrypt/argon)                                                    | `Hasher` scrypt over node:crypto (argon/bcrypt drivers later)                                                                                                                                                                                                      | Engine     | encryption    | ✅     |
| Authentication (guards, providers, remember-me, throttling, confirmation) | `AuthManager` + session/token guards + user providers + `auth` middleware + remember-me (recaller); throttling via `@mason/rate-limiter`                                                                                                                           | Build      | auth          | ✅     |
| Authorization (Gates, Policies, before/after, resource, guest)            | `Gate` + `Response` + policies (before/after, guest) + authorize() (403) + any/none + resource abilities + getPolicyFor                                                                                                                                            | Build      | authorization | ✅     |
| Email verification                                                        | `EmailVerifier` — signed, expiring, email-hash-bound verification payloads                                                                                                                                                                                         | Build      | auth          | ✅     |
| Password reset                                                            | `PasswordBroker` + token-repository seam (hashed, expiring, throttled, single-use)                                                                                                                                                                                 | Build      | auth          | ✅     |
| UUID / ULID                                                               | v4 + ordered v7 UUID & Crockford-Base32 ULID over node:crypto (monotonic) + isUuid/isUlid                                                                                                                                                                          | Build      | support       | ✅     |

> **Standalone service packages shipped (Tier 3/5 down-payment):** `@mason/validation` (rule
> validator + error bag, 69 tests), `@mason/events` (Dispatcher: wildcard/once/until/subscribers,
> 42), `@mason/cache` (Repository + ArrayStore + locks + `remember`, deterministic via injected
> clock, 61), `@mason/encryption` (AES-256-GCM Encrypter + scrypt Hasher, 43), `@mason/http-client`
> (fluent client over `fetch` with retries/timeout + injectable fake, 51), `@mason/logging`
> (PSR levels + handlers + channels, 67), `@mason/localization` (Translator + choice/ranges, 52),
> `@mason/storage` (Disk + LocalDisk + MemoryDisk + manager, 80), `@mason/queue` (jobs + sync/array
> drivers + chains/batches/retries, 43), `@mason/mail` (Mailable + transports + array/log, 46),
> `@mason/console` (command base + signature parser + Kernel, 81), `@mason/scheduling`
> (`CronExpression` + fluent `Schedule`, 75), `@mason/authorization` (Gate + policies, 62),
> `@mason/pennant` (feature flags: per-scope, rich values, variants/Lottery, 103), `@mason/bus` (command bus + middleware, 40),
> `@mason/rate-limiter` (`RateLimiter` + `Limit`, 52). Each depends only on `@mason/support`.
> **Workspace total: 23 packages, 1,286 tests, all green.**
>
> **`auth` shipped (`@mason/auth` 0.1.0):** the `Authenticatable` / `UserProvider` / `Guard`
> contracts, an in-memory `ArrayUserProvider` over `GenericUser` (passwords verified through
> `@mason/encryption`), the stateful `SessionGuard` and stateless `TokenGuard`, an `AuthManager`
> (named guards + default), and the `authenticateSession` / `authenticateToken` HTTP middleware (the
> user is attached to the request and read via `getUser(req)`; `401` via `AuthenticationError`). 24
> tests.
>
> **Password reset shipped (`@mason/auth`, 8 tests):** a `PasswordBroker` over a `TokenRepository`
> seam (in-memory `ArrayTokenRepository`) drives the forgot-password flow — resolve the user, throttle
> re-sends, mint a single-use token (stored only as a `@mason/encryption` hash, expiry + throttle on an
> injected clock), hand it to a sender callback, then verify it before a callback persists the new
> password (`PasswordStatus` reports sent / reset / invalid-user / invalid-token / invalid-password /
> throttled). Transport-agnostic.
>
> **Remember-me + email verification shipped (9 tests) — `@mason/auth` is now feature-complete.**
> _Remember-me:_ the `UserProvider` gained `retrieveByToken`/`updateRememberToken` and `GenericUser`
> implements `Rememberable`; `SessionGuard.remember(user)` issues a recaller (`id|token`, token stored
> for the app to cookie) and `loginUsingRecaller(value)` re-authenticates from it (constant-time token
> match). _Email verification:_ `EmailVerifier` mints signed, expiring payloads (HMAC over the user id,
> a hash of the email, and an expiry) and verifies them before marking the user verified — forgery- and
> stale-email-proof, idempotent, on an injected clock. Login throttling composes `@mason/rate-limiter`
> rather than duplicating it.
>
> **Service-layer batch (notifications + logging/cache context + core Context).** **`@mason/notifications`**
> ships (new, dependency-free): `Notification` + `Notifiable` + `NotificationSender` over array,
> database (injected store), and mail (injected transport, fluent `MailMessage`) channels, with
> on-demand recipients — 35 tests. **`@mason/logging`** gained shared context
> (`withContext`/`shareContext`/`flushSharedContext`), a `StackHandler` (fan-out), and a JSON
> formatter — 94 tests. **`@mason/cache`** gained tagged caching (`tags([...]).flush()` via
> tag-versioning) plus bulk/convenience ops (`putMany`/`many`/`pull`/`add`) — 102 tests.
> **`@mason/core`** gained `Context` over `AsyncLocalStorage` (async-scoped contextual data, isolated
> between concurrent scopes) — 31 tests. The real external **drivers** (pino, ioredis, BullMQ,
> nodemailer) remain deferred pending a dependency decision.

## Frontend / full-stack rendering

| Laravel component                                                               | Mason approach                                                                                                                                                                                                     | Difficulty | Pkg  | Status |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ---- | ------ |
| Blade (directives, components, slots, layouts, stacks, dynamic, attribute bags) | Own compiler: interpolation, full control flow (incl. isset/empty/switch/once/error), class/style + boolean attrs, verbatim, includes, layouts, stacks, components/slots with AttributeBag (dynamic `<x-*>` later) | Build      | view | ✅     |
| Vite integration (HMR, manifest, `@vite`-equiv)                                 | `Vite`: manifest reader + `@vite` tag rendering (build + hot/dev), modulepreload, react-refresh, `asset`/`content`, CSP nonce, SRI integrity, tag-attribute seams                                                  | Build      | vite | ✅     |

> **`view` Tier-7 down-payment shipped (`@mason/view` 0.1.0):** a Blade-equivalent compiler —
> `{{ }}` (HTML-escaped) / `{!! !!}` (raw) / `{{-- --}}` interpolation and `@if`/`@elseif`/`@else`/
> `@unless`/`@foreach` (incl. `key => value`) / `@for` / `@while` control flow, compiled to a render
> function (templates are trusted code; only data is escaped — via a `with`-scope Proxy so undefined
> vars render empty). A `ViewEngine` adds a named-template registry, shared data, and `@include`
> partials, layout inheritance (`@extends`/`@section`/`@yield`, nested), named stacks
> (`@push`/`@prepend`/`@stack`, resolved tree-wide), and components with slots (`@component`/`@slot`,
> isolated scope, slots passed as raw `HtmlString`). 39 tests.
>
> **`vite` integration shipped (`@mason/vite` 0.1.0):** the `Illuminate\Foundation\Vite` equivalent —
> a `manifest.json` reader and a `Vite` class that renders `@vite`-style tags in both modes: **build**
> (hashed `<script type="module">` per entry, `<link rel="stylesheet">` for the entry + imported-chunk
> CSS, `<link rel="modulepreload">` for static imports, optional CDN `assetUrl`) and **hot/dev**
> (dev-server URLs + the `@vite/client` runtime + a `@viteReactRefresh` preamble). Filesystem access is
> an injectable seam, so it is fully unit-tested without disk (18 tests). Renderer-agnostic — emit it
> from a Blade template with `{!! vite.tags(['resources/js/app.ts']) !!}`.

## First-party ecosystem packages

| Laravel package   | Mason equivalent                                                                                                                                                                                                     | Difficulty                                                                                                            | Pkg              | Status  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------- | ------- | --- |
| Breeze            | `create-mason-app` + Breeze stacks                                                                                                                                                                                   | Build                                                                                                                 | create-mason-app | —       |
| Jetstream         | Teams/2FA/API tokens/profile/sessions starter                                                                                                                                                                        | Build                                                                                                                 | create-mason-app | —       |
| Fortify           | Headless auth: register/login/logout/reset/update-password/profile/confirm actions + TOTP 2FA (RFC 6238) + recovery codes; over `@mason/auth`                                                                        | Build                                                                                                                 | fortify          | ✅      |
| Sanctum           | Token/SPA auth: `PersonalAccessToken` + `TokenGuard` (SHA-256, constant-time, abilities, expiry) + `ArrayTokenStore` seam + `HasApiTokens`                                                                           | Build                                                                                                                 | sanctum          | ✅      |
| Passport          | OAuth2 server: authorization_code (+PKCE), client_credentials, refresh_token, password grants; opaque hashed tokens; scopes; `ResourceServer`                                                                        | Hard                                                                                                                  | passport         | ✅      |
| Socialite         | OAuth2 authorization-code client over `@mason/http-client`: `redirect`/`user`, PKCE, GitHub/Google presets, driver manager                                                                                           | Build                                                                                                                 | socialite        | ✅      |
| Cashier           | Billing (Stripe/Paddle)                                                                                                                                                                                              | Build                                                                                                                 | cashier          | —       |
| Spark             | SaaS starter on billing                                                                                                                                                                                              | Build                                                                                                                 | create-mason-app | —       |
| Scout             | Search: `Searchable` + `Builder` (where/orderBy/take/paginate) + in-memory `CollectionEngine` (Algolia/Meili/DB drivers need deps, out of scope)                                                                     | Build                                                                                                                 | scout            | ✅      |
| Reverb            | WebSocket server (RFC 6455) over node:http: handshake + frame codec + Pusher-style channel protocol (subscribe/broadcast/client-events), deps-free                                                                   | Hard                                                                                                                  | reverb           | ✅      |
| Echo              | Server-side broadcasting ships as `@mason/broadcasting` (public/private/presence channels, drivers, channel auth, fake); pairs with `@mason/reverb`. Browser Echo client is a frontend concern (out of scope)        | Build                                                                                                                 | broadcasting     | ✅      |
| Horizon           | Headless queue supervisor + metrics over `@mason/queue`: `Supervisor`/`MasterSupervisor` (scale, simple/auto balancing, pause/continue/terminate) + `MetricsRecorder` (throughput/runtime/wait); web UI out of scope | Build                                                                                                                 | horizon          | ✅      |
| Telescope         | Headless recorder: `Telescope` + watchers + `EntryStore` (record/batch/tag/filter/prune; query by type/tag/batch); web UI out of scope                                                                               | Build                                                                                                                 | telescope        | ✅      |
| Pulse             | Headless performance recorder: `Pulse` + recorders (slow query/request/exception/cache/usage) + `PulseStore` aggregates (count/min/max/sum/avg/p95, period buckets, top-N); web UI out of scope                      | Build                                                                                                                 | pulse            | ✅      |
| Pennant           | Feature flags                                                                                                                                                                                                        | `FeatureManager` (per-scope resolution, caching/resolve-once, overrides, rich values, deterministic variants/Lottery) | Build            | pennant | ✅  |
| Nightwatch        | Monitoring agent + dashboard                                                                                                                                                                                         | Build                                                                                                                 | nightwatch       | —       |
| Tinker            | REPL over `node:vm`: persistent shared scope, `evaluate`/`register`/`setVariable`, app-as-`app` binding, cross-realm error re-hosting; `node:repl` interactive wrapper                                               | Build                                                                                                                 | tinker           | ✅      |
| Sail              | Docker-compose scaffolding                                                                                                                                                                                           | Port                                                                                                                  | (scaffold)       | —       |
| Dusk              | Wrap Playwright                                                                                                                                                                                                      | Engine                                                                                                                | dusk             | —       |
| Pint              | Biome/ESLint config + `mason format`                                                                                                                                                                                 | Engine                                                                                                                | (toolchain)      | —       |
| Envoy             | SSH task runner (node-ssh)                                                                                                                                                                                           | Build                                                                                                                 | envoy            | —       |
| Octane            | Warm-boot `OctaneWorker` (boot once, per-request scoped-state flush) + lifecycle hooks/ticks + `node:cluster` `OctaneServer` over the http kernel                                                                    | Build                                                                                                                 | octane           | ✅      |
| Nova              | Admin panel (standalone product)                                                                                                                                                                                     | Build                                                                                                                 | admin            | —       |
| UI (legacy)       | Skip (superseded by Breeze)                                                                                                                                                                                          | —                                                                                                                     | —                | —       |
| Valet / Homestead | Skip (Node tooling differs)                                                                                                                                                                                          | —                                                                                                                     | —                | —       |

## Platform / commercial horizon (products, not packages)

Optional, post-everything ventures — these are **businesses**, not framework packages.

| Laravel product   | Mason equivalent (if ever) |
| ----------------- | -------------------------- |
| Forge             | Provisioning control panel |
| Vapor             | Serverless deploy tooling  |
| Envoyer           | Deploy pipeline product    |
| Nightwatch (SaaS) | Hosted observability       |

---

## Build sequence (13 tiers)

See roadmap Part IV. Each tier produces something usable; you can pause at any tier boundary.

0. Foundations · 1. Core runtime · 2. Database & ORM (flagship) · 3. HTTP & web ·
1. Console & scheduling · 5. Core services · 6. Auth & security · 7. Full-stack rendering ·
2. Starter kits **(v1.0)** · 9. Real-time · 10. Search & commerce · 11. Observability & ops ·
3. Dev tooling · 13. Admin & platform.

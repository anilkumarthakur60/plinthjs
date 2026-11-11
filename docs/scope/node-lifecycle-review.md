# Node full-stack lifecycle review

> A deep recheck of Plinth **as a production Node.js framework** - bootstrap → request →
> long-running processes → shutdown - plus the app `create-plinth-app` actually generates.
> Run 2026-06-11 by seven source reviewers + one empirical smoke agent (a real scaffolded app
> was booted and exercised); **every critical/high finding below survived an independent
> adversarial verification pass against the source** (none were refuted). the reference framework feature
> parity was NOT the question here - that audit lives in `parity-audit.md`.

## The one-sentence verdict

The feature surface is at framework-style and the per-request machinery is genuinely well built,
but the framework still _assumes PHP's die-after-each-request world_: state scoping, connection
handling, shutdown, supervision, and the generated config tree all need the long-lived-Node-process
treatment before a scaffolded app is honest in production.

## Status of the one out-of-the-box breakage

The smoke run found the scaffolded login/register/API-validation returning **HTTP 500** (the
validation overhaul made `Validator.fails()/errors()/validate()` async; the generated controllers
still called them synchronously). **Fixed the same day** in `create-plinth-app/src/templates.ts`
(awaited validator calls, async `flashErrors`) and re-verified empirically: fresh scaffold,
migrate+seed, login 302→dashboard 200, invalid email 302-with-flash (no 500). A scaffold-and-
typecheck CI step is still recommended so template/API drift cannot ship again (see roadmap).

## Recommended execution order

**P0 - make a scaffolded app honest in production:**

1. Request-scoped container state via the existing `AsyncLocalStorage` `Context` (scoped() currently leaks across concurrent requests).
1. Connection-pinned transactions: an `acquire()` seam on `Driver` so a transaction holds ONE connection (MySQL transactions are silently broken today), and per-request connection checkout for the shared-Connection savepoint corruption.
1. Request body size limit with 413 (verified: one 200 MB POST takes RSS from 78 MB to 698 MB).
1. Graceful shutdown helper in @plinthjs/http (SIGTERM/SIGINT → stop accepting → drain in-flight → close DB → `app.terminate()`), wired into every generated entry.
1. Errors must land somewhere by default: report sink defaults to `console.error`, scaffold wires `config/logging.ts` to a real @plinthjs/logging channel, APP_DEBUG drives a dev error page.
1. Fix the malformed-Cookie-header 500 and the malformed-request-target 500 (parse defensively → 400).
1. HTTP throttle middleware on @plinthjs/rate-limiter; apply to login/register in the starter (Breeze parity: 5/min).
1. Wire `config/session.ts` into `SessionManager`/`startSession` (driver, lifetime, cookie name, Secure, SameSite, domain) + trust-proxy so Secure works behind TLS terminators; add session GC lottery; exempt `/up` from sessions.
1. Validate APP_KEY at boot (fail closed in production), use it for cookie integrity / `SESSION_ENCRYPT`.

**P1 - finish the long-running story:**

1. A durable queue driver - the scaffold already migrates a `jobs` table; add a database-backed queue + a redis driver, and make the Queue contract async-friendly so durable drivers are possible.
1. A real `queue:work` daemon: poll/sleep/backoff loop, job timeout, SIGTERM drain (finish current job), max-jobs/max-time/memory-limit recycling - then a scaffolded worker entry.
1. A scheduler driver: `schedule:run` console command + a minute loop (`schedule:work`), overlap locks that work cross-process, timezone support.
1. Octane worker recycling (max-requests/memory) and a supervised-restart backoff.

**P2 - productize:**

1. Publish @plinthjs/\* to npm (or ship the --link story prominently); `engines: { node: ">=22.13" }` everywhere (node:sqlite hard-requires it).
1. A production run path that does not need tsx: make `build` emit something `node dist/index.js` runs and document it (it works today but nothing points at it), plus a `migrate` path for deploys.
1. CJS types in the exports map (currently "Masquerading as ESM"), repository/homepage/keywords metadata, READMEs for the 22 packages missing one.
1. CORS middleware (API stack ships none), security-headers middleware (nosniff/frame-ancestors/Referrer-Policy/HSTS), maintenance mode end-to-end (down file + middleware + commands).
1. Static file serving for public/ (the shipped robots.txt currently 404s).
1. CI guard: scaffold each stack, `tsc --noEmit` it, boot it, hit /up + login - every commit.

## Bootstrap & container lifecycle

**Done right:**

- The container itself is genuinely solid for a zero-dep build: contextual bindings driven by a real buildStack, rebinding/refresh, extenders, before/after-resolving hooks, tagging, and correct rebound semantics (bind() drops the stale shared instance and fires rebinding callbacks - packages/core/src/container.ts:85-91).
- Context is built on AsyncLocalStorage (packages/core/src/context.ts:11-15), exactly the right Node primitive for request-scoped data - the framework already owns the tool needed to fix its request-scoping gap.
- The generated bootstrap gets dotenv-before-config right for the HTTP path: `import './env.js'` is the first statement of bootstrap/app.ts (templates.ts:189) so config modules' module-scope env() reads see .env values, and real environment variables correctly take precedence over the file (templates.ts:244).
- HttpKernel renders errors inside the pipeline so global middleware always receive a real Response from next() and can still save sessions/set cookies on failure, and report() is isolated from render() so a throwing reporter cannot break rendering (packages/http/src/kernel.ts:91-98, 104-126) - robust design for an always-on process.
- The deferred-provider sync-resolution deviation is explicitly documented at the API surface rather than hidden (packages/core/src/application.ts:192-197).
- Octane's worker flushes per-request container state in a finally block so flushing survives a throwing kernel/hook (packages/cluster/src/worker.ts:189-192) - the right instinct about long-lived Node processes, even though the scope granularity is wrong (see findings).
- Config cache snapshots are structuredClone'd both on hydrate and produce (packages/core/src/config.ts:36, 197) so the live repository never shares mutable structure with the cache artifact.
- Lifecycle callback firing iterates by fixed length, deliberately preventing reentrant callback registration from extending the current pass (packages/core/src/application.ts:441-448, 309-315).
- The node:http adapter's dispatch catch distinguishes headersSent stream failures (destroy the socket) from pre-header failures (clean 500) (packages/http/src/server.ts:33-41).

**Verified critical/high findings** (each survived an adversarial re-check):

### [CRITICAL] Request 'scope' is container-global, not async-context-scoped: scoped() bindings leak across concurrent requests in a long-lived Node process

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/cluster/src/worker.ts:202-204`
- **Problem:** a request-per-process runtime gets per-request isolation for free because the process dies per request; Node does not, and Plinth keys 'scope' to the shared container instead of the async execution context. (1) In the default scaffolded server (public/index.ts -> serve(kernel)), forgetScopedInstances is never called, so the documented per-request `scoped()` API silently behaves as a process-wide `singleton()` - a scoped 'current user'/'request context' service is shared across all users' requests. (2) Even under Octane, node:http interleaves concurrent requests on one Application: two in-flight requests share the same scoped instance, and request A's finally-flush drops cached scoped instances out from under still-running request B, which then lazily rebuilds a fresh instance mid-request (torn state). Both modes can cross-contaminate per-user state - corruption, potentially a security issue.
- **Fix:** Make scope async-context-based, the Node idiom (Adonis/Nest request scope): back scoped instance storage with AsyncLocalStorage (core already ships Context over ALS in context.ts) - Container.make stores/reads scoped instances from an ALS store, and HttpKernel.handle (and queue job execution) opens a fresh store per request via storage.run(). Remove the global flush-after-response model, or at minimum document loudly that scoped() is unsafe under the default server and only valid with serialized request handling.
- **Verifier:** Confirmed on every cited point, plus empirically reproduced.

### [HIGH] No graceful shutdown: SIGTERM kills in-flight requests, and Application.terminate()/terminating() callbacks never run in the default HTTP or console lifecycle

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/server.ts:46-55`
- **Problem:** Every production Node deployment (Docker/k8s/PaaS) sends SIGTERM on deploy; with no handler the process dies immediately, dropping in-flight requests and never draining DB pools, queue workers, or log buffers. Separately, the terminating() lifecycle hook the framework exposes (application.ts:303-316) is dead code in a scaffolded app: providers can register terminating callbacks that will never fire under the default server or the artisan console (the console entry uses an ad-hoc closeDatabase() instead, templates.ts:1638,1659). Fastify (onClose/close), Nest (enableShutdownHooks), and Adonis (shutdown hooks) all treat this as core lifecycle.
- **Fix:** Define Node semantics for terminate (process shutdown, not per-request) and wire it: have serve()/the scaffolded entry register process.once('SIGTERM'|'SIGINT') handlers that stop accepting (server.close()), call server.closeIdleConnections() and force-close stragglers after a deadline (server.closeAllConnections()), then await app.terminate() before exiting. Expose this as a first-class `app.shutdown()`/`serve(..., { gracefulTimeout })` API so providers' terminating() callbacks (DB pool close, queue drain, log flush) actually run.
- **Verifier:** Confirmed on every point.

### [HIGH] env() coerces any numeric-looking string to Number, silently corrupting secrets - a deviation from conventional env semantics

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/core/src/config.ts:284-286`
- **Problem:** A numeric-looking secret is mangled before any code sees it: DB_PASSWORD=0123 becomes the number 123 (leading zeros dropped - String() round-trip in AppServiceProvider yields "123", silent auth failure); any token longer than ~15 digits loses precision through float64 Number; MAIL_PASSWORD, API keys, and OTP-like values are all at risk. The failure mode is a confusing downstream credential error with no hint that env parsing rewrote the value.
- **Fix:** Drop the implicit numeric coercion from env() to match convention (booleans/null/empty only; quoting preserved). Where numbers are wanted, coerce at the consumption site (config already has typed accessors; or add env.number(key, def)). If backward compatibility matters, only coerce when the value round-trips exactly: `String(Number(raw)) === raw`.
- **Verifier:** Fully verified, and slightly understated.

**Medium / low:**

| Sev    | Finding                                                                                                                                                                        | Fix                                                                                                                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| medium | Provider registration dedupes by instance identity, not class - the same provider class registers and boots twice                                                              | Index registered providers by constructor as is conventional: keep a Map<ServiceProviderClass, ServiceProvider> and have register() return the existing instance for an already-registered class (with an optional force fla…  |
| medium | Lazily-loaded deferred providers swallow async register()/boot() errors with a no-op catch                                                                                     | Fail fast and loud: on the sync make() path, if register()/boot() returns a Promise, throw a descriptive error naming the provider ('deferred providers resolved via make() must register synchronously') instead of atta…     |
| medium | Application does not override bound() to include deferred services, so bound()-gated wiring misses deferred providers                                                          | Override bound() (and has()) on Application to return true when `this.deferredServices.has(abstract)`; audit other bound() probes (kernel.ts:72) once fixed.                                                                   |
| medium | Maintenance mode is decorative: nothing in the request pipeline checks it, there is no down/up command, and the scaffold config references a 'file' driver that does not exist | Either implement it Node-properly - a preventRequestsDuringMaintenance middleware in @plinthjs/http that checks a storage/framework/down JSON file (with secret-bypass and Retry-After from MaintenancePayload), plus plinth … |
| medium | serve() never handles the 'error' event: a failed listen (EADDRINUSE) crashes via unhandled error and the returned promise never settles                                       | Wire the promise properly: `server.once('error', reject)` before listen, remove the listener on success, and keep (or let callers attach) a post-listen 'error' handler. This makes the templates' existing catch block a…     |
| medium | Container performs no circular-resolution detection despite maintaining a buildStack - cycles die as RangeError stack overflow with no token chain                             | At the top of the binding-resolution path, if `this.buildStack.includes(id)` throw a BindingResolutionError variant rendering the chain (`A -> B -> A`) via identifierName. Cheap (stack is tiny) and turns the worst DI …     |
| low    | The dotenv-before-config invariant rests on ESM import statement order, and the console entry already evaluates app modules before .env is loaded                              | Load the env file imperatively and unconditionally at the very top of each entry before any app import - Node >=20.12 ships `process.loadEnvFile('.env')` (zero-dep, matches Plinth's constraint) - or document `node --en…    |
| low    | Config caching APIs ship with no consumer: there is no config:cache command or cached-boot path anywhere                                                                       | Either ship the workflow (a `config:cache`/`config:clear` command serializing Config.cache() to bootstrap/cache/config.json, with createApplication preferring the snapshot and env() reads becoming invalid post-cache, …     |
| low    | Facade layer is unwired in generated apps and its Proxy cannot front callables despite claiming to                                                                             | Add an apply trap that resolves the service and invokes it (or delete the misleading comment and throw on apply); have createApplication()/Application's constructor call Facade.setContainer(this) so facades work out o…     |

## HTTP request lifecycle

**Done right:**

- Streaming write path honors backpressure correctly when a client is connected: writeStreamTo awaits once(res,'drain') after a false res.write (response.ts:546-549), and HEAD on a streaming route emits no body because Node suppresses body writes for HEAD (verified live).
- Error rendering is isolated and pipeline-internal: the kernel reports inside a try/catch that never lets a throwing report break rendering (kernel.ts:91-98), and renders errors _inside_ the middleware pipeline so global middleware always receive a real Response from next() and can still post-process a failed request (kernel.ts:106-134).
- The mid-stream failure path is honest about headersSent: the server destroys the socket rather than trying to write a 500 over an already-committed response (server.ts:33-41), which is the correct signal once the head is gone.
- The multipart parser is binary-safe and defensive: it operates on the raw Buffer (never a utf8-decoded string), copies part bytes out of the source buffer, and is documented/implemented to never throw on malformed framing (multipart.ts:114-144).
- Binary file responses round-trip through latin1 with a matching Content-Length so every byte survives the string body and the wire length is correct (response.ts:261-269, 524-529).
- The kernel is socket-free and fully testable: handle(request) runs the entire pipeline without a server, and writeTo refuses to flush a streamed response so a stream is never silently dropped (response.ts:518-521).

**Verified critical/high findings** (each survived an adversarial re-check):

### [HIGH] Whole request body is buffered into memory with no size limit (DoS / OOM)

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/request.ts:149-162`
- **Problem:** Every inbound request is fully drained into memory before the kernel runs. There is no max-body-size check, no Content-Length pre-check, and no 413 path (grep for 413/PayloadTooLarge/content-length limit across packages and templates finds none). A single client POSTing (or slow-loris streaming) a multi-GB body - or many concurrent large bodies - exhausts heap and crashes the process. Fastify/Nest/Express-body-parser all default to a ~1-100MB cap precisely for this. Also, the body is decoded to a utf8 string AND kept as a Buffer, doubling peak memory for large uploads.
- **Fix:** Enforce a configurable byte limit while draining: track a running total in the for-await loop and abort with a 413 PayloadTooLarge once exceeded (and reject early when Content-Length already exceeds the cap). Expose the limit via HttpKernelOptions/serve(). Avoid eagerly producing both a utf8 string and a Buffer for large/binary bodies.
- **Verifier:** Confirmed.

### [HIGH] Malformed Cookie value crashes the request with a 500 (every cookie-reading request is exposed)

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/request.ts:634-647`
- **Problem:** cookies() calls decodeURIComponent() with no try/catch. A client sending `Cookie: a=%zz` (any invalid percent-escape) makes decodeURIComponent throw URIError, which propagates out of the handler/middleware and is rendered as a 500. Verified live against the built server: `GET /cookie` with `Cookie: a=%zz` returns `HTTP/1.1 500 Internal Server Error`. Because session/auth middleware read cookies on essentially every request, any unauthenticated client can force a 500 on protected routes by sending one malformed cookie - a trivial, reliable DoS and a misclassified error (should never be a 5xx).
- **Fix:** Decode each cookie value in a try/catch and fall back to the raw value on failure (this is what most cookie parsers do). Apply the same guard anywhere request-supplied percent-encoding is decoded.
- **Verifier:** CONFIRMED.

### [HIGH] req.ip() is unusable for direct connections and spoofable behind a proxy (no socket plumbing, no trust-proxy)

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/request.ts:649-657`
- **Problem:** Request.fromNode never plumbs the connection's socket.remoteAddress, so ip() relies entirely on client-supplied X-Forwarded-For / X-Real-IP headers. Consequence (a): for a directly-connected client (no proxy) ip() returns undefined - there is no real peer address available at all. Consequence (b): when a proxy is present there is no trust-proxy / trusted-hop configuration, so any client can spoof their IP by simply sending an X-Forwarded-For header. The rate-limiter's own documented usage is `Limit::perMinute(5)->by($request->ip())` (packages/rate-limiter/src/limit.ts:112), so throttling-by-IP is either a no-op (undefined key) or attacker-bypassable. The same unconditional XFF trust applies to scheme()/secure() (request.ts:267-275), making HTTPS detection and any 'secure cookie' decision spoofable too.
- **Fix:** Plumb socket.remoteAddress through fromNode as the base ip, and add a trustProxy/trustedProxies option (off, or a CIDR/list) that gates whether X-Forwarded-For/-Proto/-Host are honored and how many right-most hops are trusted - the model Fastify/Express/Adonis use. Default to NOT trusting forwarded headers.
- **Verifier:** CONFIRMED on every substantive point.

### [HIGH] Streaming responses leak (and hang) when the client disconnects mid-stream

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/response.ts:538-550`
- **Problem:** writeStreamTo never observes client disconnect. When the peer goes away mid-stream, res.write() stops draining and the loop blocks forever on `once(res, 'drain')` (drain never fires on a dead socket), so the async generator is suspended indefinitely and never returns its finally block. Verified live with an infinite SSE generator: after the client socket was destroyed, the generator stayed alive/stuck instead of stopping. For SSE and long-lived streams this leaks the generator, the 'drain' listener, the Request closure, and - critically - any underlying resource the generator owns (DB cursor, file handle). Over time this is an unbounded resource leak. The streaming tests only use a FakeRes whose write() always returns true (streaming.test.ts:28-31), so neither backpressure-on-abort nor disconnect is exercised.
- **Fix:** Race the write/drain against an aborted signal: listen for res/req 'close' (or use res.closed / req.aborted) and break the loop, then call iterator.return?.() so the generator's finally runs and resources are released. once(res,'drain') should also be raced with a 'close' so it cannot hang.
- **Verifier:** Verified, including a live repro.

**Medium / low:**

| Sev    | Finding                                                                                                      | Fix                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| medium | Terminable middleware run BEFORE the response is flushed, adding their full cost to client latency           | Flush the response to the socket first, then run terminate() hooks (e.g. have the server write the response and invoke a kernel.terminate(req, res) afterwards, or fire terminate on res 'finish'). Keep terminate errors… |
| medium | Malformed request target yields a 500 (and protocol-relative targets are silently mis-routed) instead of 400 | Wrap URL parsing in try/catch and return a 400 BadRequest for unpar16seable targets; normalize/guard against authority being absorbed from the path (parse only the path+query of the origin-form target, e.g. reject or … |
| medium | No graceful shutdown, signal handling, or timeout configuration in the server adapter or scaffold            | Add graceful shutdown: on SIGTERM/SIGINT call server.close(), stop the accept loop, drain in-flight, and use closeIdleConnections()/a deadline to force-close lingering keep-alive sockets; expose it as a helper and wir… |
| low    | No process-level uncaughtException/unhandledRejection guidance in framework or scaffold                      | Ship a small process-error bootstrap (log through the app's ExceptionHandler report sink, then begin graceful shutdown on uncaughtException) and include it in the scaffolded entrypoint, or document the recommended pat… |
| low    | HEAD responses lose the Content-Length a GET would have advertised                                           | When converting to a HEAD response, compute Content-Length from the would-be body's byte length and set it before nulling the body (skip when a stream/Content-Length is already present).                                 |

## The generated application (create-plinth-app)

**Done right:**

- The .env story is 12-factor correct: src/bootstrap/env.ts is imported before any config module evaluates, real environment variables take precedence over the file, and a missing .env degrades to defaults (templates.ts:241-248); env() in @plinthjs/core coerces 'true'/'false'/'null'/numerics so .env strings behave as typed config (packages/core/src/config.ts:267-287).
- The auth slice is security-correct for a starter: session id regenerated on login and invalidated on logout (fixation defense, templates.ts:2601, 2610), constant-time remember-token comparison via crypto.timingSafeEqual (templates.ts:2202-2207), scrypt password hashing with no native deps, CSRF verified on all mutating verbs, and flashed old-input explicitly excludes password/password_confirmation/\_token (templates.ts:2352).
- The dev loop is genuinely good: views are re-read per request outside production (cacheViews(), templates.ts:2307-2309) so .plinth edits show without restart, and state survives `tsx watch` restarts because sqlite is a file and sessions are file-backed.
- The SPA stack's /build asset fallback does proper path-traversal containment (normalize + startsWith(BUILD_DIR + sep), templates.ts:2695-2697) instead of naive joins.
- The `artisan` launcher is a clever plain-JS shim that registers tsx/esm and works under bare `node artisan` as well as `npx tsx artisan` (verified by executing an equivalent extensionless ESM file under plain node, which ran successfully).
- The scaffolder CLI itself is well engineered: pure scaffold() behind an injectable FsSeam, --dry-run via a plan filesystem, refusal to overwrite non-empty directories, npm-name validation, non-interactive TTY fallback with explicit defaulting notes, and best-effort git/install that degrades to printed hints (index.ts:408-499, scaffold.ts:119-146).
- The console entry explicitly closes the DB after kernel.run so a pooled MySQL driver doesn't keep the process alive (templates.ts:1655-1659) - a real Node lifecycle detail most ports from PHP-style frameworks miss.
- The framework's ExceptionHandler architecture (report/render split, reportable callbacks, exception mapping, duplicate suppression, container-resolvable handler) is production-grade - the problem is only that the scaffold never wires it.

**Verified critical/high findings** (each survived an adversarial re-check):

### [CRITICAL] Unhandled exceptions in a generated app vanish without a trace - no error logging anywhere by default

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/exceptions.ts:120`
- **Problem:** Every uncaught controller/middleware error in a scaffolded app is rendered as a generic 500 and reported to a no-op sink. Nothing is written to stdout, stderr, or storage/logs - in dev or prod. An operator of a real app has literally zero error telemetry: a crashing endpoint produces no console line, no log file, no stack, ever. The framework even ships @plinthjs/logging with a file handler, but it is not a dependency of any generated stack and is never wired. This fails the baseline of every Node framework (Fastify/Nest/Adonis all log errors by default).
- **Fix:** In the generated public/index.ts (and src/console.ts), wire the handler at boot: `kernel.getExceptionHandler().reportUsing((error, ctx) => logger.error(error, ctx))`, backed by @plinthjs/logging's consoleLogger in dev and the file/daily channel from config/logging.ts in prod (add @plinthjs/logging to the generated package.json). At minimum, the framework default sink should be `console.error` - silent-by-default is never acceptable for a server.
- **Verifier:** Confirmed in full, including by runtime repro.

### [HIGH] APP_DEBUG and config('app.debug') are dead - no debug error page in development

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:2643`
- **Problem:** The .env.example prominently ships APP_DEBUG=true and config/app.ts maps it (templates.ts:79, 314), but no code path ever consumes it. A developer's first runtime error renders the bare `<h1>500 Internal Server Error</h1>` page (exceptions.ts:329-331) with no message, no stack - combined with the no-op report sink, the only debugging tool is console.log. A dev error page (Ignition page in dev, generic in prod) is the single most-touched DX surface of the framework.
- **Fix:** In public/index.ts construct the handler from config: `new ExceptionHandler(app.config.get('app.debug', false))` and pass it via `exceptionHandler:`. Better: have the framework provide a dev error page (stack frames, request summary - Youch-style, buildable dependency-free) when debug is true.
- **Verifier:** CONFIRMED by full code-path trace plus a live repro.

### [HIGH] No graceful shutdown anywhere: SIGTERM/SIGINT never handled, server never closed, pools never drained

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/server.ts:46`
- **Problem:** In any real deployment (Docker, k8s, systemd, PaaS) SIGTERM is the deploy signal. A scaffolded Plinth app dies via Node's default handler: in-flight requests are severed mid-response, keep-alive sockets are dropped, the session save in the middleware `finally` may never run, and the MySQL pool is never `end()`ed on the HTTP path (closeDatabase() is only called from the console entry). Every rolling deploy produces user-facing 502s/ECONNRESET. Fastify/Nest/Adonis all ship close hooks; this is table stakes for a production Node framework.
- **Fix:** Generated entry should do: `const server = await serve(kernel, port); for (const sig of ['SIGTERM','SIGINT']) process.once(sig, () => { server.close(() => { void closeDatabase().finally(() => process.exit(0)) }); setTimeout(() => process.exit(1), 10_000).unref() })`. Ideally @plinthjs/http exposes this as `serve(kernel, port, { gracefulShutdown: true })` plus Application lifecycle hooks (app.terminating()).
- **Verifier:** Confirmed.

### [HIGH] No production run or migrate path: `start` and `artisan` require tsx (a devDependency); the tsup `build` output is never used by anything

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:3016`
- **Problem:** A standard production deploy (`npm ci --omit=dev && npm start`) fails: tsx is absent. The `build` script's dist/index.js is referenced by no script and no README section, so it is decorative. Worse, even if you run the bundle with `node dist/index.js`, migrations are impossible in production: artisan and loadMigrations() both depend on tsx transpiling `.ts` sources that tsup did not bundle. There is no documented or working answer to 'how do I run this app and its migrations on a server' - the very first question of any real deployment. The reference skeleton has no such gap (PHP needs no build), so this is precisely where the port needed Node-specific design.
- **Fix:** Either commit to the tsx runtime (move tsx to dependencies, document `NODE_ENV=production tsx public/index.ts` + `tsx artisan migrate`, drop tsup) or commit to a build (add `start:prod`: `node dist/index.js`, build artisan/console + migrations as additional tsup entries with a static migration manifest instead of readdirSync of .ts). Today the scaffold half-does both and neither works.
- **Verifier:** Confirmed in full; refutation attempts failed.

### [HIGH] Session files are created on every request (including health checks) and never garbage-collected - unbounded disk growth

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/session/src/middleware.ts:66`
- **Problem:** Every cookie-less hit - every crawler, every uptime probe, every curl - writes a new file into storage/framework/sessions that nothing ever deletes. A k8s liveness probe on /up at 10s intervals alone creates ~8,600 files/day; a public site creates orders of magnitude more. The disk (or inode table) eventually fills and takes the app down. The reference framework handles exactly this with lottery-based GC in StartSession; Plinth ported the store's gc() but not the trigger.
- **Fix:** Port the lottery: startSession should accept `{ lottery: [2, 100], lifetime }` and call `store.gc(lifetime)` probabilistically after save (fire-and-forget with .catch). Also exempt /up from the session middleware in the generated app, and only Set-Cookie/persist when the session was actually started or mutated.
- **Verifier:** Fully verified, no refutation found.

### [HIGH] Most of the generated config tree is decorative: session, hashing, logging, cache, queue, mail, filesystems config files are never read

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:2131`
- **Problem:** Eleven config files and ~25 .env knobs are merged into Application config but bound to nothing. The security-relevant one is SESSION_SECURE_COOKIE: an operator deploying behind HTTPS sets it to true and the session cookie still ships without `Secure` because startSession's default `secure: false` (packages/session/src/middleware.ts:52) is never overridden. Session lifetime is likewise fixed at the middleware's 7200s default regardless of SESSION_LIFETIME=120. This is the ported-config trap: the config tree looks load-bearing but is scenery, which is worse than absent config because it silently lies.
- **Fix:** Wire what ships: AuthServiceProvider should read config('session._') and config('hashing._') when constructing the store/manager/hasher, and the entry should pass `startSession(manager, { cookie, lifetime: minutes*60, secure, sameSite })` from config. Delete (or comment-as-future) the config files for subsystems the scaffold doesn't install - config/cache.ts, queue.ts, mail.ts, filesystems.ts, logging.ts - until each has a real consumer.
- **Verifier:** CONFIRMED on every cited point; could not refute.

### [HIGH] Request bodies are buffered in full with no size limit - single-request memory exhaustion

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/request.ts:149`
- **Problem:** Every scaffolded app accepts unauthenticated POSTs of arbitrary size on /login, /register, /api/greet, etc.; a client streaming a few GB OOM-kills the process. Express defaults body-parser to 100kb, Fastify to 1MiB; a production framework must cap this at the edge. The generated app has no way to defend itself short of fronting a proxy.
- **Fix:** Enforce a default limit in Request.fromNode (e.g. 1MiB, configurable via HttpKernel/serve options and surfaced in the generated config tree), rejecting oversize bodies with 413 before buffering, and check Content-Length up front.
- **Verifier:** Confirmed end to end.

**Medium / low:**

| Sev    | Finding                                                                                                                                               | Fix                                                                                                                                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| medium | API stack ships with no CORS and no rate limiting - and the framework has no CORS middleware to wire                                                  | Add a `cors()` middleware to @plinthjs/http (origins/methods/headers/credentials + preflight short-circuit) and a `throttle(limiter)` HTTP middleware bridging @plinthjs/rate-limiter, then wire both in the API stack's entry … |
| medium | public/ is not actually served: the shipped robots.txt 404s on every stack and the plinth stack has no static-file handling at all                    | Add a `staticFiles(dir, { index: false })` middleware/fallback to @plinthjs/http (reusing the traversal containment already written in routesWebSpa) and wire it in the web stacks' entry for public/; or stop shipping publ…    |
| medium | Scaffold ships queue/cache/jobs infrastructure (migrations + config) that the generated app cannot use, and no queue worker or scheduler entry exists | Either complete the story (add @plinthjs/queue + @plinthjs/scheduling deps, a QueueWorkCommand + ScheduleRunCommand registered in routes/console.ts, and a `queue:work` long-running loop with the same graceful-shutdown handl… |
| medium | artisan failure path is an unhandled rejection: unknown commands and throwing handlers dump raw stacks and skip closeDatabase()                       | Wrap the dispatch in the generated console.ts: `try { process.exitCode = await kernel.run(...) } catch (e) { output.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1 } finally { await closeDataba…       |
| low    | Router construction is duplicated between public/index.ts and src/bootstrap/router.ts - two sources of truth for routes                               | Have public/index.ts import and use buildRouter() from src/bootstrap/router.ts, making bootstrap/router.ts the single route-assembly point (mirroring how bootstrap/app.ts is the single app-assembly point).                    |
| low    | Registration has a select-then-insert race on email uniqueness that surfaces as an unlogged 500                                                       | Wrap the insertGetId in try/catch and translate a constraint violation into the same flashError('That email address is already registered.') redirect - also a good teaching example in starter code.                            |
| low    | mysql2 is a hard dependency of every generated stack, including pure-SQLite apps                                                                      | Move mysql2 to an install-on-demand path: either prompt for the database in create-plinth-app and only add mysql2 when MySQL is chosen, or document `npm install mysql2` in config/database.ts and make MySqlDriver's requ…      |

## Long-running processes (queue, scheduler, octane, console)

**Done right:**

- OctaneWorker's per-request isolation is genuinely correct for a warm-boot Node server: the scoped-instance flush runs in a `finally` so it happens even when the kernel throws (packages/cluster/src/worker.ts:189-193), and tick timers are `unref()`d so they never hold the process open (worker.ts:239).
- Octane's cluster path is carefully guarded: `node:cluster` is lazily imported only when workers > 1 and never forks under a test runner (packages/cluster/src/server.ts:56-62, 82-85), and the worker is booted before the socket opens so the first request is served warm (server.ts:89-95).
- Queue retry semantics (tries, maxExceptions, backoff arrays, release-does-not-consume-an-attempt) are factored into shared helpers (`runWithRetries`/`runOnce`, packages/queue/src/queue.ts:126-194) used by both drivers so semantics cannot drift, and time is injected everywhere via a Clock seam - deterministic and testable, very Node-idiomatic.
- ArrayQueue.work() measures due-ness against the instant the drain started (queue.ts:413-427), so a job that perpetually releases itself cannot spin a drain forever - a real footgun pre-empted.
- The cron engine implements the obscure dom/dow 'either field matches when both are restricted' convention correctly and bounds nextRunDate scanning so an impossible expression throws instead of spinning (packages/scheduling/src/cron.ts:157-162, 174-183).
- Scheduling overlap locks carry a TTL so a crashed run cannot wedge the lock forever (packages/scheduling/src/lock.ts:39-67), mirroring the usual mutex expiry.
- The scaffolded console entry explicitly closes the database connection after a command so a pooled MySQL driver doesn't keep the process alive (create-plinth-app/src/templates.ts:1657-1659) - a real Node CLI footgun addressed.

**Verified critical/high findings** (each survived an adversarial re-check):

### [CRITICAL] No real queue:work daemon; the only loop (Supervisor.run) busy-spins on microtasks and starves the event loop at 100% CPU

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/queue-supervisor/src/supervisor.ts:312`
- **Problem:** There is no long-lived worker anywhere - ArrayQueue.work() is a one-shot drain, and the only continuous driver, Supervisor.run(), has no sleep/poll interval. On an empty queue every await resolves as a microtask, so the loop never yields to the macrotask queue: timers, I/O, and even signal-handler JS callbacks are starved while a core is pegged at 100%. The process effectively hangs. The reference Worker::daemon() sleeps (--sleep=3) when no job is available and re-polls; nothing equivalent exists. There are also no --max-jobs / --max-time / memory-limit recycling knobs (grep maxJobs/maxTime/memory across packages/queue and packages/queue-supervisor: zero hits), so a worker can never self-recycle for a process manager to restart.
- **Fix:** Build a real worker loop: `await setTimeout(pollMs)` from node:timers/promises whenever a tick processes zero jobs; add maxJobs/maxTimeSeconds options and an RSS check (process.memoryUsage().rss) that exits cleanly with a distinct code so pm2/systemd/k8s restart the process - the reference framework's stopIfNecessary() translated to Node.
- **Verifier:** Claim fully verified, every sub-claim reproduced from source.

### [CRITICAL] Queue is in-memory only: no durable driver exists, the Queue contract structurally precludes one, and all queued jobs are lost on process exit

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/queue/src/queue.ts:36`
- **Problem:** A production queue must survive deploys and crashes. Here every queued job lives only in the worker process's heap: a restart (which finding 1 makes mandatory) silently destroys pending work. There is no job payload serialization (class name + args) at all, which is the prerequisite for any durable backend, and the sync pop()/size() signatures make a Redis or database driver impossible without breaking the contract. The scaffolded app makes this worse: config/queue.ts advertises `database: { driver: 'database', table: 'jobs', retryAfter: 90 }` (create-plinth-app/src/templates.ts:533-539) and ships a jobs/failed_jobs migration (templates.ts:875-886), but setting QUEUE_CONNECTION=database can only ever throw `Queue connection [database] is not defined.` (manager.ts:95) - the driver does not exist anywhere in the repo.
- **Fix:** Make the Queue contract async (pop(): Promise<QueuedJob | undefined>, size(): Promise<number>), add a job registry + JSON payload serialization, and implement the database driver against the already-scaffolded jobs table. Until then, remove the phantom `database` connection from the scaffold.
- **Verifier:** Every element verified against source.

### [HIGH] No SIGTERM/SIGINT handling or graceful drain in any long-running surface - workers, octane, scheduler all die mid-flight

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/cluster/src/server.ts:146`
- **Problem:** Under pm2/systemd/k8s, shutdown is a SIGTERM followed by SIGKILL after a grace period. Node's default SIGTERM behavior terminates the process immediately: in-flight HTTP responses are cut, a job in the middle of handle() is killed without firing failed()/JobFailed, and Application.terminate()/worker terminate hooks never run. The reference Worker traps SIGTERM and finishes the current job ($shouldQuit); Octane drains workers. Additionally, even when stop() is called manually, `server.close()` without `closeIdleConnections()` waits forever on keep-alive sockets (Node ≥18.2 provides it), so a clean drain can stall past the kill deadline.
- **Fix:** Add a shutdown coordinator: process.once('SIGTERM'|'SIGINT') → stop accepting (server.close() + server.closeIdleConnections()), let the in-flight job/request finish, run terminate hooks, exit 0 - with a hard deadline (e.g. 30s) that force-exits non-zero. Expose the same hook for the worker loop ('finish current job, then stop').
- **Verifier:** CONFIRMED.

### [HIGH] No job timeout enforcement; one hung job permanently wedges every worker slot because Supervisor.tick awaits Promise.all of all slots

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/queue-supervisor/src/supervisor.ts:300`
- **Problem:** The reference Worker enforces $timeout per job (pcntl_alarm kills the child and records the job as failed). Plinth has nothing: a handle() that never resolves (stuck await on a dead socket - routine in Node) blocks ArrayQueue.work() forever, and because Supervisor.tick() folds every slot through one Promise.all, a single hung job halts processing on ALL queues the supervisor watches, silently and permanently. Scheduled events have the same gap - Event.run awaits the callback with no deadline.
- **Fix:** Add Job.timeout (seconds), enforced Node-idiomatically: pass an AbortSignal into handle(signal) and race it with timers/promises setTimeout; on expiry count a failed attempt (failOnTimeout semantics), fire JobFailed/release, and recycle the worker if the underlying promise can't be cancelled. Same deadline option for scheduled events.
- **Verifier:** CONFIRMED, including empirically.

### [HIGH] Scheduler has no driver: no schedule:run command, no minute loop, no cron integration anywhere - runDueEvents is a function nobody calls

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/scheduling/src/schedule.ts:145`
- **Problem:** The reference framework ships ScheduleRunCommand (invoked by one crontab line) plus schedule:work for development. Plinth ships only the registry and the due-matching math: there is no command, no loop, no crontab story, and the scaffolded app never imports @plinthjs/scheduling at all (grep '@plinthjs/scheduling' in templates.ts: zero hits). Worse, isDue is minute-granular (cron.ts:149-163), so any hand-rolled loop that isn't aligned to minute boundaries will silently skip minutes or run an event twice - exactly the subtle drift logic a framework must own.
- **Fix:** Ship a `schedule:run` console command (single tick for `* * * * *` crontab use) and a `schedule:work` daemon that sleeps to the next minute boundary (timers/promises setTimeout to :00, dedupe the last-run minute to guard against drift), and register both in the scaffold's routes/console.ts.
- **Verifier:** Confirmed on every point.

### [HIGH] withoutOverlapping/onOneServer are single-process only, and the synchronous LockStore contract makes a cross-process (Redis/cache) mutex impossible to plug in

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/scheduling/src/lock.ts:26`
- **Problem:** The doc tells users to 'inject a cross-process store (Redis, a cache store …)' (schedule.ts:33-35), but no async I/O can satisfy a synchronous acquire() in Node - there is no sync Redis/DB call. So on any multi-server (or even multi-process pm2) deployment, onOneServer() and withoutOverlapping() silently provide zero protection: the same task runs concurrently on every box, which is precisely the data-corruption scenario these guards exist to prevent. The contract is un-implementable as documented.
- **Fix:** Make LockStore.acquire/release async (Event.run already awaits everything around it) and ship an adapter over @plinthjs/cache's Lock (which already has atomic add + owner tokens), so onOneServer actually works across processes.
- **Verifier:** Verified.

**Medium / low:**

| Sev    | Finding                                                                                                                                                                             | Fix                                                                                                                                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| medium | Octane has no worker recycling (max-requests/memory), and the cluster respawn is an unconditional refork with no backoff and no shutdown path                                       | Recycle the worker (or child) after N requests / RSS threshold via a clean exit the primary detects; add exponential backoff + a max-respawns-per-minute cap on the exit handler; implement primary-side stop() that remo…       |
| medium | The scaffolded app cannot run a queue worker or scheduler at all - no queue:work, no worker entry, no @plinthjs/queue wiring despite shipping queue config and a jobs migration     | Once findings 1/2/5 land in @plinthjs/queue and @plinthjs/scheduling, scaffold QueueWorkCommand and ScheduleRunCommand/ScheduleWorkCommand registered in routes/console.ts, plus README guidance for pm2/systemd/k8s (stop sign… |
| medium | Console entry has no error boundary: a throwing or unknown command rejects the top-level await - raw stack trace, exit via unhandled-rejection path, and closeDatabase() is skipped | Wrap kernel.run in try/catch/finally in the console entry (render the message via Output, set exitCode = 1, always await closeDatabase()), and/or have Kernel.run catch command throws and unknown names, print, and retu…       |
| low    | Scheduler is UTC-only: no timezone support on events or the schedule, so dailyAt('13:30') means 13:30 UTC regardless of app timezone                                                | Add event.timezone(tz: string) implemented dependency-free with Intl.DateTimeFormat('en-US', { timeZone, ... }).formatToParts to extract local minute/hour/day fields for matching - no library needed, and DST-correct.         |

## Distribution & developer experience

**Done right:**

- Modern packaging baseline done right: every package ships dual ESM/CJS via tsup with types-first exports conditions, `sideEffects: false`, `files: ["dist"]`, a `./package.json` export, sourcemaps, and `treeshake: true` (packages/\*/package.json + packages/core/tsup.config.ts). arethetypeswrong is green for node10, node16-ESM, and bundler resolution.
- The sqlite driver knows real bundler behavior: it resolves `node:sqlite` through `createRequire` with a dynamic specifier specifically because esbuild strips the `node:` prefix (packages/database/src/sqlite-driver.ts:12-19) - a subtle, correct Node/bundler interop fix.
- create-plinth-app is a well-behaved npm-create citizen: proper `bin` + `type: module`, TTY detection with sane non-interactive defaults, `--dry-run` backed by an injectable FsSeam, `process.exitCode` instead of `process.exit`, and a realpath-based entry-point guard that survives the symlinked bins used by npx/npm-link (create-plinth-app/src/index.ts:507-515).
- The generated app scaffolds testing out of the box: vitest in devDependencies, `"test": "vitest run"`, plus a Feature test that boots the real application and a Unit test for the factory (templates.ts:1664-1687) - contrary to the suspicion that no tests are scaffolded.
- Generated-app dev loop is Node-idiomatic: `tsx watch public/index.ts`, a strict tsconfig (strict, noUncheckedIndexedAccess, verbatimModuleSyntax), a .env loader where real env vars take precedence and a missing .env is non-fatal (templates.ts:241-248), and `.plinth` views are recompiled per request outside production so edits show without a restart (templates.ts:2302-2322).
- Console lifecycle hygiene: the scaffolded console entry sets `process.exitCode` from the kernel and explicitly closes the DB connection so a pooled MySQL driver can't keep the event loop alive and hang the process (templates.ts:1655-1659).
- Container tokens are TS-idiomatic, not stringly-typed magic: `Identifier<T>` flows through generic `bind<T>`/`make<T>` (packages/core/src/container.ts:85,151), and resolution failures throw an actionable message ('No binding registered for [...] and it is not constructable.', container.ts:59).
- Misconfiguration telemetry is good where it matters: the Encrypter validates the 32-byte AES-256-GCM key with a clear error (packages/encryption/src/encrypter.ts:45-65) and the scaffolded app ships an `artisan key:generate` command (templates.ts:1206-1208).
- Release plumbing exists: changesets is wired at the root (`changeset`, `version-packages`, `release` scripts) and every package has `publishConfig.access: public`.

**Verified critical/high findings** (each survived an adversarial re-check):

### [CRITICAL] Nothing is published: `npm create plinth-app` 404s and generated apps pin unpublishable `@plinthjs/*@^0.1.0`

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:37`
- **Problem:** The product's headline flow (README.md:28, `npm create plinth-app blog`) does not work for anyone outside this monorepo: the scaffolder itself isn't on npm, and even if it were, the app it generates depends on 10+ `@plinthjs/*@^0.1.0` packages that don't exist on the registry, so the post-scaffold `npm install` fails (the CLI's catch then tells the user to run the same failing install themselves, index.ts:486). The `--link` escape hatch emits `workspace:*` ranges that only resolve inside this pnpm workspace. The npm `@plinth` scope ownership is explicitly unverified, so even the package names are provisional.
- **Fix:** Settle the scope (claim `@plinth` or rename), run the existing changesets pipeline to publish all packages + create-plinth-app, add a CI release workflow, and have create-plinth-app derive the dep range from its own package.json version at build time (e.g. tsup `define`) instead of a hardcoded '^0.1.0' that will drift. Until then, the README should not advertise `npm create plinth-app` as a working command.
- **Verifier:** All cited evidence verified live: templates.ts:37 has PLINTH_DEP_RANGE = '^0.1.0'; index.ts:14-15 admits the packages must be published; fresh `npm view` checks (2026-06-11) confirm E404 for create-plinth-app, @plinthjs/core, @plinthjs/support, @plinthjs/http, and a registry scope search (scope:plinth) returns .

### [HIGH] No `engines` declaration anywhere while node:sqlite hard-requires Node >=22.13, and @plinthjs/database crashes at import time on older Node

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/database/src/sqlite-driver.ts:16-19`
- **Problem:** `node:sqlite` exists only from Node 22.5 (flagged) and is unflagged from 22.13/23.4. Because the require happens at module evaluation, merely `import`-ing @plinthjs/database - which every scaffolded stack does, including apps configured for MySQL - crashes on Node 20 with Node's raw `No such built-in module: node:sqlite` and on 22.5–22.12 demands `--experimental-sqlite`. No package, the scaffolder, or the generated app declares `engines`, so npm/pnpm give no warning at install; the root monorepo even advertises `>=20`, which its own code cannot satisfy. A first-time user on Node 20/22 LTS gets a cryptic builtin-module error as their first Plinth experience.
- **Fix:** Declare `"engines": { "node": ">=22.13" }` (or >=23) in every published package, create-plinth-app, and the generated app templates; fix the root engines field. Move the `node:sqlite` require into the SqliteDriver constructor (lazy) and wrap it to throw a friendly 'SQLite needs Node >= 22.13 - you are on vX; upgrade Node or set DB_CONNECTION=mysql' error. Optionally add a one-line `process.versions.node` preflight to create-plinth-app so the scaffold itself warns early.
- **Verifier:** Verified line-by-line.

### [HIGH] Generated app has no production run path: `start` requires tsx from devDependencies; the `build` output is orphaned

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:3016-3018`
- **Problem:** A standard Node production deploy (`npm ci --omit=dev && npm start`) fails: tsx is pruned with devDependencies, so `start` (and `artisan`, needed for `migrate` on deploy) dies with command-not-found. The `build` script exists but nothing ever runs its output, it emits no sourcemaps (so production stack traces would point at bundled lines anyway), and it doesn't build the console entry - meaning the only way to run a Plinth app in production today is to ship the full dev toolchain and transpile on every boot. Fastify/Adonis/Nest starters all ship a working build→node dist path.
- **Fix:** Make `start` run the compiled output with mapped stack traces - `"start": "node --enable-source-maps dist/index.js"` - add `--sourcemap` to the build, build the artisan/console entry too (or document `npm run artisan` as dev-only and provide a compiled `dist/console.js`), and keep `dev` on tsx. If transpile-on-boot is the intended interim story, move tsx to dependencies and say so in the README.
- **Verifier:** Verified in full.

**Medium / low:**

| Sev    | Finding                                                                                                                                               | Fix                                                                                                                                                                                                                         |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| medium | CJS consumers get broken types: exports map ships ESM-only `types` while the generated `.d.cts` sits unreferenced in dist (attw: Masquerading as ESM) | Nest the conditions per entry: `"import": { "types": "./dist/index.d.ts", "default": "./dist/index.js" }, "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }` across all packages (one shared sc…  |
| medium | Container tokens use `Symbol('plinth.app')` with dual ESM+CJS builds - a dual-package identity hazard                                                 | Either ship ESM-only (preferred; removes the second realm entirely), or use `Symbol.for('plinth.app')`-style registry symbols for all well-known tokens so identity survives duplicate module instantiation, and add a loa… |
| medium | Publishing metadata and newcomer docs are missing: zero `repository`/`homepage`/`keywords` fields and 22 of 43 packages have no README                | Before publishing: stamp `repository` (with `directory` per package), `homepage`, `bugs`, `keywords`, and `funding` into every manifest via a shared script; require at least a usage-stub README per package (a lint/CI …  |
| low    | Scaffolder's install/git step cannot spawn package managers on Windows and hides install output everywhere                                            | Spawn with `shell: process.platform === 'win32'` (or resolve the `.cmd` path explicitly), and use `stdio: 'inherit'` (or pipe + surface stderr on failure) for the install step so users see progress and the actual error. |
| low    | `node artisan` without tsx dies with Node's raw "Unknown file extension .ts" instead of a helpful hint                                                | Track whether `register('tsx/esm')` succeeded; if it didn't and `process.features.typescript` (or a version check) says native type-stripping is unavailable, print 'artisan needs tsx - run `npm install`, or use `npx t…  |
| low    | Every scaffolded app unconditionally depends on mysql2, contradicting the README's own instructions and the zero-dep pitch                            | Drop mysql2 from the default templates and either (a) prompt for the database in create-plinth-app and add the driver only when MySQL is chosen, or (b) keep the README's 'npm install mysql2 when you switch' instruction… |

## Data layer lifecycle

**Done right:**

- Query observability seam is real: Connection.listen() emits {sql, bindings, durationMs} with wall-clock timing for every executed query, and Connection.pretend() gives dry-run capture (packages/database/src/connection.ts:153-231) - the right hook for slow-query logging.
- serve() never lets a request error kill the process: dispatch failures render a 500, and a mid-stream failure destroys the socket instead of sending a corrupt body (packages/http/src/server.ts:32-42); combined with the kernel's catch sites, a database outage yields graceful 500s, not a crash.
- Savepoint-based nested transactions with a deadlock/serialization retry classifier covering SQLite/MySQL/Postgres message shapes, plus after-commit callbacks that are level-tagged and correctly discarded on rollback (packages/database/src/connection.ts:64-77, 356-394, 406-426) - correct semantics for a single-owner connection.
- DatabaseManager has a proper lazy-create/purge/disconnectAll lifecycle (packages/database/src/manager.ts:124-141), and Application exposes terminating()/terminate() callbacks (packages/core/src/application.ts:300-313).
- Session stores are defensively written: FileSessionStore sanitizes ids to [A-Za-z0-9_-] so cookie-supplied ids cannot path-traverse (packages/session/src/store.ts:223-225); DatabaseSessionStore parameterizes all bindings, validates the table identifier, and falls back to update on a lost insert race (packages/session/src/database-store.ts:139-142, 185-190).
- The scaffolded artisan entry explicitly closes the database after each command so a pooled MySQL driver does not hang the process (create-plinth-app/src/templates.ts:1657-1659) - correct Node process hygiene.
- node:sqlite is resolved via createRequire with a dynamic specifier so bundlers cannot strip the node: prefix (packages/database/src/sqlite-driver.ts:12-19), and the generated MySQL driver normalizes Date/ISO-8601 bindings to MySQL DATETIME format (create-plinth-app/src/templates.ts:660-678).

**Verified critical/high findings** (each survived an adversarial re-check):

### [CRITICAL] MySQL transactions are silently broken: no connection pinning - begin/commit run on arbitrary pooled connections

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:649-652`
- **Problem:** mysql2's pool.query() acquires a connection, runs one statement, and releases it. So Connection.beginTransaction() sends 'begin' on pooled connection A (which is returned to the pool with an open transaction, poisoning it for later requests), the transaction body's queries run on whatever connection is free (autocommitted, outside any transaction), and 'commit'/'rollback' land on yet another connection as no-ops. In a quiet process the pool's LIFO reuse makes it work by accident in dev, then silently breaks under production concurrency: rollBack() undoes nothing, partial writes are committed, and Migrator.run()'s per-migration transactions (packages/database/src/migrations.ts:76) are fictional on MySQL from day one. This is the exact transaction-pinning failure the Driver seam design ignores.
- **Fix:** Extend the Driver contract with a transaction-scoped handle (e.g. begin(): Promise<TransactionHandle> or acquire()/release()), implemented in MySqlDriver via pool.getConnection() with connection.beginTransaction()/commit()/rollback() and release in finally - the Knex/AdonisJS Lucid/TypeORM queryRunner pattern. Connection must route every statement to the pinned handle while transactionLevel > 0, and the tx object passed to transaction() callbacks must be bound to that handle.
- **Verifier:** VERIFIED REAL.

### [CRITICAL] One process-wide Connection shared by all concurrent requests: interleaved transactions corrupt each other via savepoints

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/database/src/connection.ts:118`
- **Problem:** The one-connection-per-request assumption was ported into a long-lived concurrent Node process. When request A awaits inside db.transaction() and request B calls db.transaction(), B's begin becomes 'savepoint trans2' inside A's transaction; A's commit then emits 'release savepoint trans2' - A believes its data is durable but nothing committed; B's commit later commits both requests' work (or B's rollback discards A's writes queued after the savepoint). Any third request's plain queries also silently execute inside A's open transaction. transaction(tx => ...) passes `this` as tx (connection.ts:406-411), so even the dedicated API provides zero isolation. The ORM has no transaction API at all (grep 'transaction' in packages/orm/src: no non-test hits), so models always ride this shared state. This silently corrupts data under any concurrent load - the single most production-disqualifying issue in the framework.
- **Fix:** Make transactions own a dedicated driver handle and a fresh Connection-like tx object (per finding 1), and use node:async_hooks AsyncLocalStorage to route implicit queries (ORM statics, container-resolved DB) to the ambient transaction - the established pattern in AdonisJS Lucid, MikroORM (RequestContext), and Fastify ecosystems. At minimum, document loudly that the singleton Connection's transaction API is not concurrency-safe.
- **Verifier:** Confirmed by source inspection and a runtime repro executed against the built @plinthjs/database package.

### [HIGH] Migrator wraps every migration in a transaction unconditionally - MySQL's implicit-commit DDL leaves failed deploys wedged

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/database/src/migrations.ts:76-79`
- **Problem:** MySQL DDL performs an implicit commit, so the 'transaction' around a multi-table migration (e.g. the scaffolded create-users migration creating users + password_reset_tokens + sessions, templates.ts:807-832) is fictional: each schema.create() commits everything so far. If the third create fails, the first two tables persist while the migrations row was never inserted - re-running `artisan migrate` then fails with 'table already exists' and the deploy is wedged until someone hand-edits the database. The rollback emitted on failure rolls back nothing. (On the pooled MySQL driver this is further compounded by finding 1.)
- **Fix:** Only wrap migrations in a transaction when the dialect supports transactional DDL (sqlite, pgsql) - branch on connection.dialect or add supportsSchemaTransactions() to the grammar - and support a per-migration withinTransaction opt-out.
- **Verifier:** Every citation verifies.

### [HIGH] Session GC never runs anywhere, and the default file store never checks expiry on read - sessions are immortal and disk grows unboundedly

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/session/src/store.ts:137-154`
- **Problem:** The reference session middleware runs gc via the [2,100] lottery, and its FileSessionHandler::read() rejects files older than the lifetime. Plinth has neither for its default driver: server-side, a file session (and ArraySessionStore session) remains valid forever - a stolen or replayed plinth_session cookie works indefinitely regardless of the 7200s cookie Max-Age - and storage/framework/sessions accumulates one file per visitor forever. DatabaseSessionStore does check last_activity on read (database-store.ts:105), but its gc() is also never scheduled, so the sessions table grows without bound too.
- **Fix:** Enforce lifetime in FileSessionStore.read()/ArraySessionStore.read() (compare touchedAt to a configured lifetimeSeconds, like DatabaseSessionStore), and trigger gc from the startSession middleware via a configurable lottery or a setInterval-based sweeper with .unref() - both are Node-idiomatic and dependency-free.
- **Verifier:** Verified in full.

### [HIGH] No graceful shutdown in the HTTP entry: no SIGTERM/SIGINT handling, server never closed, database never closed, app.terminate() never called

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:2648-2650`
- **Problem:** Under Kubernetes, PM2, systemd, or Heroku, deploys send SIGTERM; with no handler Node hard-exits: in-flight requests are cut mid-response, session saves in startSession's finally are abandoned, mysql2 pool sockets die mid-query, and the SQLite handle is never closed. Every production Node framework (Fastify close hooks, Nest enableShutdownHooks, Adonis shutdown lifecycle) treats this as table stakes; the framework even has the terminate() mechanism - it is simply unwired.
- **Fix:** In the scaffolded entry (or a serve() option), register process.once('SIGTERM'/'SIGINT') handlers that stop accepting connections (server.close + closeIdleConnections, with a deadline calling closeAllConnections), then await app.terminate() and closeDatabase(), then exit. Wire DB closing through app.terminating() instead of a module-level mutable in the provider.
- **Verifier:** Claim confirmed on every point.

**Medium / low:**

| Sev    | Finding                                                                                                                                         | Fix                                                                                                                                                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| medium | No migration lock or isolation against concurrent deploys                                                                                       | Add an isolation mechanism: MySQL GET_LOCK()/Postgres pg_advisory_lock around the run, or BEGIN IMMEDIATE for SQLite, or reuse the cache_locks table the scaffold already migrates - and expose it as migrate --isolated …                 |
| medium | SQLite production posture missing: no WAL/busy_timeout pragma support, and the scaffold's foreignKeyConstraints knob is dead                    | Extend SqliteDriverOptions with pragmas (journal_mode defaulting to 'wal' for file databases, busy_timeout ~5000ms, synchronous, foreignKeys) applied via db.exec() after open - the better-sqlite3/Rails 7.1+ production…                 |
| medium | Synchronous node:sqlite calls block the event loop with no mitigation or guidance                                                               | Document the blocking contract on SqliteDriver, and use the existing Connection.listen durationMs hook to log slow queries by default in the scaffold. Optionally offer …                                                                  |
| medium | Sticky read/write split is permanent: after the first write ever, the read replica is abandoned for the connection's lifetime                   | Scope stickiness to a request/operation context (AsyncLocalStorage-held flag reset per request, as in finding 2's context work), or expose a recordsModified reset hook the HTTP kernel calls per request, as conventional frameworks do … |
| medium | Generated MySQL driver: hardcoded pool size and no timezone/dateStrings handling - DATETIME round-trips shift and row types diverge from SQLite | Pass timezone: 'Z' and dateStrings: true (matching the app's ISO-string convention and the SQLite driver's behavior) plus charset from config, and read connectionLimit from a DB_POOL_SIZE env/config key.                                |
| medium | Scaffold session config is dead: SESSION_DRIVER/SESSION_LIFETIME ignored, file store hardcoded, cookie never Secure                             | Have AuthServiceProvider build the store from config('session.driver') (file/database/cache - all stores already exist in @plinthjs/session), pass lifetime through to both the store and startSession, and derive secure fr…              |
| low    | Client-supplied session ids are adopted verbatim with no format validation                                                                      | Add the conventional check in SessionManager.start: if the supplied id does not match /^[A-Za-z0-9]{40}$/ (or the generator's shape), discard it and mint a fresh id.                                                                      |

## Production security posture

**Done right:**

- Session fixation is correctly handled: both login and register mint a fresh id AND rotate the CSRF token after authenticating - authenticatedSessionController calls `session.regenerate(app().make<SessionManager>(SESSION_MANAGER).newId())` (templates.ts:2601) and Session.regenerate() also calls regenerateToken() (session.ts:305-308). Logout uses invalidate() which flushes the bag and rotates the id (session.ts:314-317).
- CSRF verification is correct and constant-time: verifyToken() length-guards then defers to crypto.timingSafeEqual (csrf.ts:29-34); tokens are 30 bytes of node:crypto randomness as base64url (csrf.ts:19-21), safe to embed in HTML. The starter ships `cookie: false` so no readable XSRF cookie leaks (templates.ts:2645).
- Session cookies default to HttpOnly and SameSite=Lax (middleware.ts:57-63), a sane CSRF-resistant baseline.
- Encrypter uses AES-256-GCM (AEAD) with a random 12-byte IV, validates key length, and exposes a constant-time hashEquals (encrypter.ts:140-224). Hasher is self-describing, verifies with timingSafeEqual, and supports needsRehash (hasher.ts:144-178).
- FileSessionStore sanitizes session ids to [A-Za-z0-9_-] before they touch the filesystem, neutralizing path traversal (store.ts:223-225).
- Exception rendering fails closed: the scaffold's default ExceptionHandler has debug=false, so 5xx internals are replaced with a generic reason phrase and HTML is escaped (exceptions.ts:336-341, 369-376) - no stack leakage out of the box.
- .env is git-ignored in both server and SPA stacks (templates.ts:156, 164); password/\_token fields are excluded from flash-back (templates.ts:2352, exceptions.ts:140).
- Signed/temporary URLs are HMAC-SHA256 over the full payload and verified with timingSafeEqual (router.ts:243-251).

**Verified critical/high findings** (each survived an adversarial re-check):

### [HIGH] Login flow has zero brute-force protection - no rate limiting anywhere in the HTTP layer

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/create-plinth-app/src/templates.ts:2596`
- **Problem:** The reference starter kit's login calls ensureIsNotRateLimited() (5 attempts/min by email+IP). Plinth's auth starter lets an attacker make unlimited password guesses against a known/seeded account. Combined with scrypt-only credential checks for existing users (the hash runs only when the email exists, so response timing also leaks user existence), this is an out-of-the-box credential-stuffing and user-enumeration surface on the one endpoint that matters most.
- **Fix:** Ship an HTTP throttle middleware in @plinthjs/http built on @plinthjs/rate-limiter (key by ip+route, return 429 with Retry-After), and apply it to the login/register POST routes in the starter (e.g. `throttle({ max: 5, decay: 60 })`). Mirror the conventional lockout + 'Too many attempts' message.
- **Verifier:** Verified, all sub-claims accurate.

### [HIGH] Request body is buffered into memory with no size limit (memory-exhaustion DoS)

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/http/src/request.ts:150`
- **Problem:** node:http imposes no body-size limit, so a single large or slow POST (or many concurrent ones) buffers unbounded into RAM and can OOM the process. Fastify defaults bodyLimit to 1 MB and Express/body-parser to 100 KB precisely for this. A production Plinth app has no defense - this is a trivial unauthenticated DoS, and it sits in front of CSRF/auth so even login is exposed.
- **Fix:** Enforce a configurable max body size in fromNode: reject with 413 once accumulated bytes exceed the limit (default ~1 MB, raise per-route for uploads), and honor an oversize Content-Length early. Expose it via config (e.g. `http.maxBodySize`).
- **Verifier:** VERIFIED REAL.

### [HIGH] Session cookie is never marked Secure behind TLS, and the entire config/session block is dead config

- **Where:** `/Users/anilkumarthakur/Documents/js-framework/packages/session/src/middleware.ts:52`
- **Problem:** A production Plinth app runs over HTTPS behind a TLS-terminating proxy (the README/serve uses plain node:http). The session cookie goes out without the Secure attribute, so any accidental http:// hit leaks the session id over plaintext - and there is no HSTS to prevent the downgrade (see security-headers finding). Worse, the developer's config/session.ts knobs (SESSION_SECURE_COOKIE, SESSION_LIFETIME=120, SESSION_DOMAIN) silently do nothing because startSession is wired with no options; the only way to set Secure is editing public/index.ts source.
- **Fix:** Pass the session config into startSession in the generated public/index.ts (read app config), and add a trust-proxy option so Secure is set when X-Forwarded-Proto=https. Default SESSION_SECURE_COOKIE handling to true in production (APP_ENV=production).
- **Verifier:** Confirmed on all points.

**Medium / low:**

| Sev    | Finding                                                                                                        | Fix                                                                                                                                                                                                                           |
| ------ | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| medium | APP_DEBUG is disconnected from the exception handler - the knob does nothing                                   | Bind EXCEPTION_HANDLER (or construct the handler) from `config('app.debug')` in the generated bootstrap, so debug pages work in local and the prod default is debug=false. Default APP_DEBUG to false and document turnin…    |
| medium | scrypt cost (N=2^14) is below current OWASP password-storage guidance                                          | Raise the default cost to 2^16–2^17 (benchmark to keep make() ~50-100ms on target hardware), and surface a `Hash::verifyConfiguration()` call or doc note. needsRehash() already supports transparent upgrade on next login.  |
| medium | Seeded demo account uses a trivial password and is printed on the login page                                   | Guard the seeder to refuse running when APP_ENV=production, generate a random demo password and print it once to the console instead of hardcoding/displaying it, and never bake credentials into the login template.         |
| medium | Session garbage collection is never scheduled - session files grow unbounded                                   | Add probabilistic gc to startSession (call store.gc(lifetime) with a configurable lottery), or wire a scheduled `session:gc` task; honor SESSION_LIFETIME as the max-age.                                                     |
| medium | The starter sets no security response headers (HSTS, X-Content-Type-Options, frame-ancestors, Referrer-Policy) | Provide a `securityHeaders()` middleware in @plinthjs/http and include it in the generated stack: X-Content-Type-Options: nosniff, X-Frame-Options: SAMEORIGIN (or CSP frame-ancestors 'self'), Referrer-Policy: strict-orig… |
| medium | APP_KEY fails open: never validated at boot, and the default placeholder is not a valid key                    | Validate APP_KEY at bootstrap (use Encrypter.supported(); throw a clear startup error in production if absent/invalid), wire the configured key into cookie signing and the EncryptedSessionStore when SESSION_ENCRYPT=tr…    |

## Empirical smoke run (a real scaffolded app)

**Worked:**

- Artisan worked flawlessly with correct exit codes and clean output: `migrate` (3 migrations), `migrate:status` (ASCII table), `db:seed` ('Database seeding completed successfully.'), `route:list` (full table), `key:generate` (wrote base64 APP_KEY to .env), `make:controller PostController` (created the file).
- Zero-config SQLite via node:sqlite boots with no native deps. After SIGTERM/kill the storage/database.sqlite file was NOT locked (re-opened cleanly with DatabaseSync) and the seeded user row survived (count=1).
- File-backed sessions survive a full server restart: a cookie obtained before SIGTERM still authenticated to GET /dashboard -> 200 after a fresh `node`/`tsx` boot. Good for stateless/rolling deploys.
- CSRF enforcement is correct and strict: POST /login with a wrong \_token -> 419, with no token -> 419, and a malformed urlencoded body -> 419; the valid-token flow logged in (302 -> /dashboard).
- Solid HTTP hygiene: unknown path -> 404, `HEAD /` -> 200 with no body, keep-alive connection reuse served two requests on one socket (200 200), and `GET /up` health probe returned in ~8ms.
- Production build path works: `tsup public/index.ts --format esm` then `node dist/index.js` boots, loads the compiled config tree, resolves externalized @plinthjs/\* deps, and serves the entire login->dashboard flow (302 then 200) under plain node (no tsx).

**Failed / un-production-like:**

- **[critical]** Scaffolded app's headline auth/JSON endpoints return HTTP 500 out of the box (Validator API is async, generated code calls it synchronously) - and the app fails its own `npm run typecheck` - **FIXED same day** (see top)
  - Because `validator.fails()` returns a Promise, `if (validator.fails())` is ALWAYS truthy, so every login/register/greet submission diverts into the error branch and then calls `.keys()`/`.all()`/`.first()` on a Promise, throwing -> 500. This breaks the single most advertised flow ('sign in with test@example.com / password') for BOTH the web and api starters, on a clean scaffold, with zero user err
- **[high]** Unhandled 500s are completely silent - no stdout/stderr/file log; the app never wires a report sink or @plinthjs/logging
  - A production Plinth app that throws any unhandled error returns a blank 'Internal Server Error' page and logs NOTHING anywhere - no stack, no request context, no file. This is unacceptable operationally: an operator has no diagnostic trail for 500s. APP_DEBUG=true also has no effect on the response (always the generic 500), so even local debugging is blind. The shipped config/logging.ts is dead con
- **[high]** No request body size limit - a single large POST exhausts server memory (DoS)
  - Any unauthenticated client can drive the process toward OOM with one (or a few concurrent) large requests; the CSRF rejection happens only after the body is fully read into memory, so CSRF is no defense. Production Node frameworks cap this by default (Express body-parser 100kb, Fastify 1MB). Plinth caps nothing.
- **[medium]** No graceful shutdown: SIGTERM drops in-flight requests instantly; the server handle is discarded
  - Under a container orchestrator (k8s rolling deploy sends SIGTERM), every in-flight request is killed mid-response and there is no drain window. There is also no hook to close the DB/connection pool on exit. This is the opposite of production-idiomatic Node lifecycle (stop accepting, finish in-flight, then exit).
- **[medium]** config/session.ts is dead config - session driver and cookie security settings are never applied
  - Setting SESSION_SECURE_COOKIE=true (the expected production-behind-HTTPS toggle) does nothing - the session cookie is emitted without the Secure flag in every environment. SESSION_DRIVER (database/cookie), SESSION_LIFETIME, SESSION_COOKIE, and SESSION_DOMAIN are equally inert. An operator hardening cookies via .env is silently ignored, which is both a security and an expectation gap.
- **[medium]** Health endpoint /up sits behind the global session middleware and mints/persists a session file on every probe, with no GC scheduled
  - A k8s liveness/readiness probe (or any cookieless crawler/bot) writes a brand-new orphan session file on every hit, and the generated app never garbage-collects them. At a 10s probe interval that is ~8,600 orphan files/day growing unbounded (inode/disk exhaustion over time). Emitting a Set-Cookie on a health endpoint is also pointless.

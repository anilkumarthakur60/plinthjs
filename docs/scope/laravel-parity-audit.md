# Laravel 13.8 parity audit

> A file-by-file / method-by-method completeness audit of Plinth against the real Laravel 13.8
> source (`laravel/framework` vendor tree + a fresh `laravel new` skeleton), run 2026-06-11.
> Reference: a fresh Laravel 13.8 app with the full `Illuminate/*` vendor source.
>
> **Methodology & reliability.** Thirteen parallel auditors each compared one slice of
> Illuminate's public API to the corresponding `@plinthjs/*` package, then the highest-impact
> claims were hand-verified against the Plinth source. Method-level "missing" claims from the
> sweep had a meaningful false-negative rate (e.g. `Collection.pluck`, `orm whereHas/paginate`,
> `http bearerToken/wantsJson`, `Str.random/mask/plural` were all reported missing but exist).
> Everything in the **Verified gaps** sections below was confirmed by hand against the source.
> Items in "Reported (unverified)" lists came from the sweep and are plausible but were not
> individually re-checked — re-verify before acting on them.

## Resolution — all gaps closed (2026-06-11, same day)

Every verified gap below was implemented the same day across 16 work areas; the sections that
follow are kept as the audit record. Final state: **workspace fully green — `pnpm check`
(typecheck 55/55, ESLint `--max-warnings 0`, Prettier) and 4,278 tests across 55 task runs.**

Highlights per hotspot:

1. **Validation** — full rule catalogue (date/file/database/comparison/acceptance/string
   families, `exists`/`unique` over a `PresenceVerifier` seam, `Password` + `Rule`/`File`
   builders, `sometimes/after/stopOnFirstFailure/bail/safe`), async closure rules, wildcards.
2. **View/Blade** — the `@`-literal **throw bug is fixed** (unknown directives pass through;
   `@@` escapes), plus `$loop`, `@forelse`, `@csrf`/`@method`, `@auth`/`@guest`,
   `@can`/`@cannot`/`@canany`, `@json`/`@js` (Laravel `JSON_HEX_*` escaping), `@session`,
   `@env`/`@production`, include variants, once-stacks, `@verbatim`, custom-directive API.
3. **Database** — chunk/chunkById/each (drain-safe), when/unless/tap, whereDate family,
   whereExists/subqueries (selectSub/fromSub/joinSub/crossJoin), JSON wheres + `->` paths,
   empty-insert `default values` (MySQL `() values ()`), Blueprint long-tail column
   types/modifiers/indexes (`index()`, `useCurrent()`, generated columns, FK shorthands),
   **PostgresGrammar + PostgresSchemaGrammar**, `toRawSql`, Migrator additions.
4. **Scaffolder** — all 9 Laravel default tables (users + password_reset_tokens + sessions,
   cache + cache_locks, jobs + job_batches + failed_jobs), full `.env.example`, `/up` health
   route, storage `.gitignore`s, `robots.txt`; verified by a real `/tmp` scaffold + migrate.
5. **Cross-cutting** — events fire across auth/cache/queue/mail/logging (seam dispatchers),
   `afterCommit` in queue/bus/database, `Encrypter` `previousKeys` rotation, session
   cache/database/encrypted stores, http-client/storage/redis/localization/console depth.

The five hotspots, as originally found (historical):

1. **Validation rule catalogue** (~24 rules vs Laravel's ~111) — ✅ closed
2. **View/Blade directive coverage** (+ the `@`-literal compiler bug) — ✅ closed
3. **Query-builder long tail + schema-builder column types/indexes** — ✅ closed
4. **Scaffolder skeleton completeness** (default migrations, .env keys) — ✅ closed
5. **Cross-cutting: events emission + transaction-awareness (afterCommit)** — ✅ closed

## Verdict (as audited, before the fill)

The framework core is genuinely broad — container, routing, ORM relations/events/factories,
console, scheduling, process, concurrency, auth flows, encryption, cache + tags + locks, and
the scaffolder are at or near practical parity. The real distance to "complete full-stack
framework" is concentrated in **five hotspots**, in priority order:

1. **Validation rule catalogue** (~24 rules vs Laravel's ~111)
2. **View/Blade directive coverage** (+ the `@`-literal compiler bug)
3. **Query-builder long tail + schema-builder column types/indexes**
4. **Scaffolder skeleton completeness** (default migrations, .env keys)
5. **Cross-cutting: events emission + transaction-awareness (afterCommit)**

---

## 1. Validation — the biggest gap (verified)

`@plinthjs/validation` implements **24 rules**: required, string, integer, numeric, boolean,
array, email, url, min, max, between, in, regex, same, different, confirmed, nullable,
sometimes, and the six `required_if/unless/with/with_all/without/without_all`. Wildcard
(`items.*.name`) validation, FormRequest, ErrorBag, and custom messages are at parity.

Laravel ships ~111 rules. Missing families, by impact:

| Family              | Rules                                                                                                                                                                                                                                    | Notes                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Date/time           | `date, date_format, date_equals, before, after, before_or_equal, after_or_equal, timezone`                                                                                                                                               | High — bookings/scheduling apps blocked            |
| Database            | `exists, unique`                                                                                                                                                                                                                         | High — needs a connection seam into the validator  |
| File                | `file, image, mimes, mimetypes, extensions, dimensions`                                                                                                                                                                                  | High — pairs with `UploadedFile` (already in http) |
| Comparison          | `gt, gte, lt, lte, size, multiple_of, decimal, digits, digits_between, min_digits, max_digits, distinct`                                                                                                                                 | Medium                                             |
| Acceptance/presence | `accepted(_if), declined(_if), present(_if/_unless/_with…), missing(_if…), prohibited(_if/_unless), prohibits, exclude(_if/_unless/_with/_without), required_array_keys, required_if_accepted/declined`                                  | Medium                                             |
| String/format       | `alpha, alpha_dash, alpha_num, ascii, starts_with, ends_with, doesnt_start_with, doesnt_end_with, contains, lowercase, uppercase, ip, ipv4, ipv6, mac_address, uuid, ulid, json, hex_color, active_url, not_regex, in_array, list, enum` | Medium — mostly single-regex predicates            |
| Password            | `password/current_password` + the `Password` builder (min/letters/mixedCase/numbers/symbols)                                                                                                                                             | Medium — hasher exists in `@plinthjs/encryption`   |
| Validator API       | `sometimes(field, rules, cb)`, `after()`, `stopOnFirstFailure()`, `bail`, `safe().only/except`                                                                                                                                           | Low-medium                                         |

## 2. View/Blade — second biggest gap (verified)

Compiler supports 46 directives (if/elseif/else/unless/isset/empty/switch-case-default/
for/foreach/while/break/once/extends/section/yield/include/push/prepend/stack/component/slot/
error/class/style/checked/selected/disabled/readonly/required + end-pairs), `{{ }}`/`{!! !!}`
echoes, and `@{{` escaping.

**Confirmed bug:** unknown directives **throw** (`Unknown template directive: @example`),
where Blade leaves them as literal text — so `test@example.com` in a template crashes the
render. (Bit us in the auth starter; we worked around via view data.) Fix: pass unknown
directives through as text (Blade behaviour), keep an opt-in strict mode if desired.

Missing directives, by impact:

- **`$loop` variable** in `@foreach`/`@forelse` (index/first/last/iteration/count/…) — and
  `@forelse`/`@empty`-for-loops itself, plus `@continue`.
- **Auth/authz set:** `@auth/@guest`, `@can/@cannot/@canany` (gate exists in
  `@plinthjs/authorization`; needs shared-data wiring).
- **Form set:** `@csrf`, `@method` (both currently hand-written in starter templates).
- **Include variants:** `@includeIf/@includeWhen/@includeUnless/@includeFirst/@each`.
- **Data:** `@json`, `@js`.
- **Env:** `@env/@production`; sections: `@hasSection/@sectionMissing/@parent`;
  stacks: `@pushOnce/@prependOnce`.
- **Extensibility:** custom directive registration (`Blade::directive`/`Blade::if`
  equivalents) — would let apps fill remaining gaps themselves.
- i18n: `@lang/@choice` (translator exists in `@plinthjs/localization`).

## 3. Database — query/schema long tail (verified)

Query builder has the core (all where variants incl. between/column/raw, joins, unions,
aggregates, ordering, limits, locking, insert/upsert/update/delete, paginate/simplePaginate/
cursorPaginate, toSql). **Missing** (zero grep hits in `query-builder.ts`):

- **Iteration:** `chunk, chunkById, lazy, cursor, each`
- **Conditionals:** `when, unless, tap`
- **Date wheres:** `whereDate, whereTime, whereDay, whereMonth, whereYear`
- **Subqueries:** `whereExists/whereNotExists, selectSub, fromSub, joinSub, crossJoin`
- **JSON:** `whereJsonContains, whereJsonLength` (+ `->` path compilation)
- **Misc:** `whereLike, whereAny/whereAll/whereNone, whereNot, sole, insertOrIgnore,
updateOrInsert, incrementEach/decrementEach (builder-level), toRawSql, dump/dd`

Schema/Blueprint has: id/increments/integer/bigInteger/string/text/boolean/float/decimal/
date/dateTime/timestamp/json/uuid/foreignId + timestamps + nullable/default/unique/primary/
unsigned/autoIncrement + foreign().references().on().onDelete/onUpdate. **Missing:**

- **Column types:** char, tinyText/mediumText/longText, tiny/small/medium integers +
  unsigned\* shortcuts, enum, set, binary, year, time, ipAddress, macAddress, ulid,
  `softDeletes()`, `rememberToken()`, `morphs()/nullableMorphs/uuidMorphs`
- **Modifiers:** useCurrent/useCurrentOnUpdate, comment, charset/collation, after/first,
  storedAs/virtualAs, change()
- **Indexes:** `index()/unique()` as table-level index definitions, fullText,
  dropIndex/dropUnique/dropForeign/dropColumn/renameColumn, renameIndex
- **Dialect:** Postgres grammar (MySQL + SQLite exist; pgsql appears in the generated
  `config/database.ts` but the framework has no Postgres grammar — either build it or drop
  the config entry)
- **Migrator:** `reset`, `pretend`; Connection: query log/listen, `pretend`,
  `selectOne/scalar`, table prefix

## 4. Scaffolder skeleton vs `laravel new` (verified)

`create-plinthjs-app` parity is good (config tree, artisan suite, tests, auth starter — several
things _beyond_ the Laravel skeleton). Real gaps:

1. **Default migrations.** Laravel ships 3 migrations creating **9 tables**: users +
   password_reset_tokens + sessions; cache + cache_locks; jobs + job_batches + failed_jobs.
   Plinth ships only `users`. Add the other two migrations (framework already has the
   password-broker/queue/cache concepts that would use them).
2. **`.env.example` keys** missing vs Laravel: `BCRYPT_ROUNDS`-equivalent (scrypt params),
   `LOG_STACK`, `SESSION_ENCRYPT/PATH/DOMAIN`, `BROADCAST_CONNECTION`, `FILESYSTEM_DISK`,
   `REDIS_HOST/PORT/PASSWORD`, `MAIL_HOST/PORT/USERNAME/PASSWORD/SCHEME`. (AWS\_\*/MEMCACHED
   are N/A — no such drivers by design.)
3. **`config/app.ts`** missing `cipher`, `previous_keys`, `maintenance` keys (pairs with the
   encryption key-rotation gap below).
4. **Health endpoint** — Laravel 11+ wires `/up`; add a default health route.
5. **Cosmetics:** `public/favicon.ico` + `robots.txt`, per-dir `storage/**/.gitignore`,
   richer `.gitattributes`.

(Reported "missing vite.config" is wrong for the plinth stack — server-rendered, none needed;
vue/react stacks already generate one wired to `@plinthjs/vite-plugin`.)

## 5. Cross-cutting (verified where noted)

- **Events emission:** auth (Login/Logout/Attempting/Failed/Registered/PasswordReset),
  queue/job lifecycle, cache hit/miss, mail/notification sent, MessageLogged — none are
  dispatched even though `@plinthjs/events` exists. One wiring pass would light up
  telescope/pulse/horizon-style observability across the board.
- **Transaction-awareness:** no `afterCommit` / `ShouldDispatchAfterCommit` /
  `ShouldQueueAfterCommit` anywhere (verified no hits in queue). Jobs/events fired inside an
  uncommitted transaction can observe uncommitted data.
- **Encryption key rotation:** no `previousKeys` support in the Encrypter (verified) —
  rotating `APP_KEY` orphans old payloads/sessions.
- **Session:** no database/cache-backed session store (file/array only), no `EncryptedStore`,
  no session blocking; `hasAny()` trivially missing.
- **Cache:** no `flexible()` (SWR), no typed getters (`string()/integer()/…`), no `touch()`.
- **Queue:** job contract + middleware seam + unique jobs + batches exist; missing the named
  middleware (`WithoutOverlapping`, `RateLimited`, `ThrottlesExceptions`, `Skip`), batch
  `cancel()/progress()/allowFailures()/add()`, persistent `BatchRepository`, a standalone
  database/redis queue driver (ArrayQueue.work() + horizon supervisor cover in-process).
- **Auth:** `attemptWhen`, `logoutOtherDevices`, `logoutCurrentDevice`, HTTP Basic,
  `viaRequest`/RequestGuard, `rehashPasswordIfRequired`; Gate `allowIf/denyIf/has`,
  `denyWithStatus/denyAsNotFound`.
- **Http:** route constraints (`where/whereNumber/whereUuid/whereIn`), `fallback()`,
  singleton resources, `Router.view()`, streaming responses (`stream/streamDownload/
streamJson`), `action()`/`asset()` URL helpers; client `attach()` (multipart),
  `withBody()`, `connectTimeout()`, `withUserAgent()`. (`bearerToken`/`wantsJson`/
  `expectsJson` exist — earlier reports wrong.)
- **Support:** missing classes `Fluent`, `MessageBag`/`ViewErrorBag`, `Uri`, `Js`, `Sleep`,
  `Benchmark`, `Timebox`, `Lottery`, `ValidatedInput` (verified by class grep). `Optional`
  is arguably N/A in TS (`?.`). Method-level Str/Arr/Collection coverage is far better than
  the sweep claimed — re-enumerate before adding anything there.
- **Core:** typed config getters (`config.string()/integer()/boolean()`), exception-handler
  `map()/level()/throttle()/dontFlash/renderForConsole`, middleware priority.

## Reported (unverified — re-check before acting)

- Redis: sorted sets (z\*), streams (x\*), scan/keys, watch/unwatch, evalsha, mget/mset.
- Storage: visibility, read/writeStream, `url()/temporaryUrl()`, `putFile/putFileAs`,
  `json()`, `checksum`, mimeType.
- Mail: `Attachment.fromUrl`, multi-mailer `MailManager.extend`, `alwaysFrom/alwaysTo`,
  Envelope/Content object pattern (Plinth's fluent style is a deliberate idiom difference).
- Notifications: database-notification `markAsRead/unread` query helpers, broadcast channel,
  `MailMessage.line()/action()` DSL.
- Localization: full CLDR plural rules (Slavic/Arabic forms), `trans()`-style helpers.
- Logging: Context repository depth (hidden/dehydrate), daily-retention `days`.
- Console: `hasArgument`, prompts `textarea/pause/form`; Scheduling: `exec()`, conditional
  ping variants; Process: `idleTimeout/tty/pipe/concurrently`.

## Suggested execution order

1. Validation rule catalogue (regex/comparison/date families first; then exists/unique via a
   connection seam; then file rules + Password builder)
2. View compiler: fix the `@`-literal throw; add `$loop`, `@forelse`, `@csrf`, `@method`,
   `@auth/@guest`, `@can`, `@json`, include variants, custom-directive registration
3. Query-builder long tail (chunk/when/whereDate/whereExists/subqueries) + Blueprint types,
   modifiers, and index API
4. Scaffolder: the two missing default migrations, .env keys, app config keys, `/up` route
5. Events emission wiring + `afterCommit` seam + Encrypter `previousKeys`
6. The per-package small items (session hasAny + DB store, cache flexible/typed getters,
   auth/Gate methods, http route constraints + streaming, queue named middleware + batch ops)

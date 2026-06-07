/**
 * `Context` — contextual data that flows along an async request/job chain
 * (`Illuminate\Support\Facades\Context`). Values stashed inside a {@link Context.run} scope are
 * visible to every nested async call in that scope and isolated from other concurrent scopes,
 * built over a single {@link AsyncLocalStorage} keyed `Map`.
 *
 * Outside any `run` scope the store is absent: getters return empty/`undefined` and setters are
 * safe no-ops (a value set with no active scope has nowhere to live, so it is silently dropped —
 * call {@link Context.run} to open a scope first).
 */
import { AsyncLocalStorage } from 'node:async_hooks'

type ContextStore = Map<string, unknown>

const storage = new AsyncLocalStorage<ContextStore>()

export const Context = {
  /**
   * Run `fn` inside a fresh context store seeded with `initial`, returning whatever `fn` returns
   * (a value when sync, the pending promise when async). The Laravel equivalent of populating the
   * context for the lifetime of a request/job.
   */
  run<T>(initial: Record<string, unknown>, fn: () => T): T {
    const store: ContextStore = new Map(Object.entries(initial))
    return storage.run(store, fn)
  },

  /** Read a value by key, `undefined` when absent or outside a `run` scope (the `Context::get`). */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- caller-supplied return cast; public API
  get<T>(key: string): T | undefined {
    return storage.getStore()?.get(key) as T | undefined
  },

  /** Store a value by key in the active scope; a no-op outside a `run` scope (the `Context::add`). */
  set(key: string, value: unknown): void {
    storage.getStore()?.set(key, value)
  },

  /** True when `key` is present in the active scope (the `Context::has`). */
  has(key: string): boolean {
    return storage.getStore()?.has(key) ?? false
  },

  /** Remove a key from the active scope; a no-op outside a `run` scope (the `Context::forget`). */
  forget(key: string): void {
    storage.getStore()?.delete(key)
  },

  /** A plain-object snapshot of the active scope, or `{}` outside a `run` scope (the `Context::all`). */
  all(): Record<string, unknown> {
    const store = storage.getStore()
    return store ? Object.fromEntries(store) : {}
  },
}

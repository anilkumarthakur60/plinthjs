/**
 * `TokenStore` - the persistence seam for personal access tokens.
 *
 * Plinth keeps the framework dependency-free, so the
 * store is an interface the application implements against its own ORM. {@link ArrayTokenStore} is
 * an in-memory implementation suitable for tests and ephemeral use.
 */
import type { PersonalAccessToken } from './token'

/** A value, or a promise of it: lets a store answer synchronously (memory) or asynchronously (database). */
export type MaybePromise<T> = T | Promise<T>

/**
 * The seam between the guard/factory and however tokens are persisted (a
 * `personal_access_tokens` repository). Lookups are by token id (the part before the `|`).
 */
export interface TokenStore {
  /** Find a token by its id, or `undefined` if none is stored. */
  find(id: string): MaybePromise<PersonalAccessToken | undefined>
  /** Persist (insert or replace) a token, keyed by its id. */
  save(token: PersonalAccessToken): MaybePromise<void>
  /** Delete the token with the given id, if present. The revoke equivalent. */
  delete(id: string): MaybePromise<void>
  /** Every stored token. */
  all(): MaybePromise<PersonalAccessToken[]>
}

/**
 * Free-function form of {@link TokenStore.find}: look a token up by id, or `undefined`. Exists so
 * callers can read a store without tripping `unicorn/no-array-callback-reference`, which cannot tell
 * a repository's `.find(id)` apart from `Array.prototype.find` (the collision is resolved here once).
 */
export function findToken(
  store: TokenStore,
  id: string,
): MaybePromise<PersonalAccessToken | undefined> {
  // eslint-disable-next-line unicorn/no-array-callback-reference -- repository lookup, not Array#find
  return store.find(id)
}

/**
 * An in-memory {@link TokenStore} backed by a `Map`. Not persistent across processes - intended for
 * tests, fixtures, and short-lived use. Real persistence is implemented by the application.
 */
export class ArrayTokenStore implements TokenStore {
  private readonly tokens = new Map<string, PersonalAccessToken>()

  /** Seed the store with an optional initial set of tokens. */
  constructor(initial?: Iterable<PersonalAccessToken>) {
    if (initial !== undefined) {
      for (const token of initial) this.tokens.set(token.id, token)
    }
  }

  find(id: string): PersonalAccessToken | undefined {
    return this.tokens.get(id)
  }

  save(token: PersonalAccessToken): void {
    this.tokens.set(token.id, token)
  }

  delete(id: string): void {
    this.tokens.delete(id)
  }

  all(): PersonalAccessToken[] {
    return [...this.tokens.values()]
  }

  /** Remove every stored token. Convenience for resetting between tests. */
  flush(): void {
    this.tokens.clear()
  }

  /** The number of stored tokens. */
  get size(): number {
    return this.tokens.size
  }
}

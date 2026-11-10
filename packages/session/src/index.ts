/**
 * @plinthjs/session — the Laravel `Illuminate\Session` equivalent.
 *
 * A swappable {@link SessionStore} contract (with the in-memory {@link ArraySessionStore}, the
 * JSON-file {@link FileSessionStore}, the seam-backed {@link CacheSessionStore} and
 * {@link DatabaseSessionStore}, and the {@link EncryptedSessionStore} decorator), the
 * {@link Session} value object carrying the attribute bag, flash data, and CSRF token, and the
 * {@link SessionManager} that loads/ages/saves sessions over a store. CSRF helpers
 * ({@link generateToken} / {@link verifyToken}) and cookie utilities ({@link parseCookies} /
 * {@link serializeCookie}, plus optional {@link sign} / {@link unsign}) round it out. Everything that
 * observes time or entropy takes an injected `now` clock / id generator and reads `node:crypto`,
 * so flash lifetimes, garbage collection, and id rotation are deterministic in tests.
 */

import { CacheSessionStore } from './cache-store'
import { DatabaseSessionStore } from './database-store'
import { EncryptedSessionStore } from './encrypted-store'
import { SessionManager } from './manager'
import { ArraySessionStore } from './store'

import type { CacheSessionStoreOptions, SessionCache } from './cache-store'
import type { DatabaseSessionStoreOptions, SessionDatabase } from './database-store'
import type { SessionEncrypter } from './encrypted-store'
import type { SessionManagerOptions } from './manager'
import type { ArraySessionStoreOptions, SessionStore } from './store'

/** The Plinth version this build of `session` ships with. */
export const VERSION = '0.1.0'

/**
 * Convenience: a {@link SessionManager} backed by a fresh {@link ArraySessionStore}, sharing one
 * injected clock across both. The quick-start equivalent of Laravel's array session driver.
 */
export function arraySession(options: ArraySessionStoreOptions & SessionManagerOptions = {}): {
  manager: SessionManager
  store: ArraySessionStore
} {
  const store = new ArraySessionStore(options.now === undefined ? {} : { now: options.now })
  return { manager: new SessionManager(store, options), store }
}

/**
 * Convenience: a {@link SessionManager} backed by a {@link CacheSessionStore} over the given
 * {@link SessionCache} seam (e.g. a `@plinthjs/cache` repository) — the `'redis'`/`'memcached'`
 * config-driver equivalent.
 */
export function cacheSession(
  cache: SessionCache,
  options: CacheSessionStoreOptions & SessionManagerOptions = {},
): { manager: SessionManager; store: CacheSessionStore } {
  const store = new CacheSessionStore(cache, options)
  return { manager: new SessionManager(store, options), store }
}

/**
 * Convenience: a {@link SessionManager} backed by a {@link DatabaseSessionStore} over the given
 * {@link SessionDatabase} seam (e.g. a `@plinthjs/database` connection), sharing one injected clock
 * across both — the `'database'` config-driver equivalent.
 */
export function databaseSession(
  database: SessionDatabase,
  options: DatabaseSessionStoreOptions & SessionManagerOptions = {},
): { manager: SessionManager; store: DatabaseSessionStore } {
  const store = new DatabaseSessionStore(database, options)
  return { manager: new SessionManager(store, options), store }
}

/**
 * Convenience: a {@link SessionManager} over an {@link EncryptedSessionStore} wrapping `inner`
 * with the given {@link SessionEncrypter} (e.g. a `@plinthjs/encryption` `Encrypter`) — the
 * `session.encrypt = true` config equivalent.
 */
export function encryptedSession(
  inner: SessionStore,
  encrypter: SessionEncrypter,
  options: SessionManagerOptions = {},
): { manager: SessionManager; store: EncryptedSessionStore } {
  const store = new EncryptedSessionStore(inner, encrypter)
  return { manager: new SessionManager(store, options), store }
}

export { CacheSessionStore, type CacheSessionStoreOptions, type SessionCache } from './cache-store'
export {
  DatabaseSessionStore,
  type DatabaseSessionStoreOptions,
  type SessionDatabase,
  type SessionDatabaseBinding,
  type SessionRowContext,
} from './database-store'
export { EncryptedSessionStore, type SessionEncrypter } from './encrypted-store'
export {
  parseCookies,
  serializeCookie,
  sign,
  unsign,
  type CookieOptions,
  type SameSite,
} from './cookie'
export { generateToken, verifyToken } from './csrf'
export {
  type CsrfOptions,
  getSession,
  session,
  startSession,
  type StartSessionOptions,
  verifyCsrfToken,
} from './middleware'
export { SessionManager, type SessionManagerOptions } from './manager'
export { Session } from './session'
export {
  ArraySessionStore,
  type ArraySessionStoreOptions,
  type Clock,
  FileSessionStore,
  type FileSessionStoreOptions,
  type SessionStore,
} from './store'

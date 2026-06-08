/**
 * @mason/session — the Laravel `Illuminate\Session` equivalent.
 *
 * A swappable {@link SessionStore} contract (with the in-memory {@link ArraySessionStore} and the
 * JSON-file {@link FileSessionStore}), the
 * {@link Session} value object carrying the attribute bag, flash data, and CSRF token, and the
 * {@link SessionManager} that loads/ages/saves sessions over a store. CSRF helpers
 * ({@link generateToken} / {@link verifyToken}) and cookie utilities ({@link parseCookies} /
 * {@link serializeCookie}, plus optional {@link sign} / {@link unsign}) round it out. Everything that
 * observes time or entropy takes an injected `now` clock / id generator and reads `node:crypto`,
 * so flash lifetimes, garbage collection, and id rotation are deterministic in tests.
 */

import { SessionManager } from './manager'
import { ArraySessionStore } from './store'

import type { SessionManagerOptions } from './manager'
import type { ArraySessionStoreOptions } from './store'

/** The Mason version this build of `session` ships with. */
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

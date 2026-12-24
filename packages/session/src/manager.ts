/**
 * The session manager - the conventional API plus the lifecycle the
 * `StartSession` middleware drives. {@link SessionManager.start} loads a {@link Session} from the
 * backing {@link SessionStore} (or mints a fresh empty one) and ages its flash data exactly once;
 * {@link SessionManager.save} writes the attribute bag back. Session ids come from `node:crypto`,
 * so they are unguessable; the clock is injected only so any timing the manager performs stays
 * deterministic in tests.
 */

import { randomBytes } from 'node:crypto'

import { Session } from './session'

import type { Clock, SessionStore } from './store'

/** Byte length of a generated session id - 20 bytes -> 40 hex characters, the conventional id width. */
const ID_BYTES = 20

/** Options for a {@link SessionManager} - injects the clock so any timing is deterministic. */
export interface SessionManagerOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /** Mints a session id; injected so tests can assert deterministic rotation. Defaults to random hex. */
  generateId?: () => string
}

/**
 * `SessionManager` - orchestrates {@link Session} instances over a {@link SessionStore}. It owns id
 * generation and the once-per-request flash aging, so the {@link Session} stays a pure value object.
 * Construct it with a store and (optionally) an injected clock/id generator.
 */
export class SessionManager {
  private readonly now: Clock
  private readonly generateId: () => string

  /**
   * @param store   The backing handler the session bag is read from and written to.
   * @param options Injects the clock and id generator for deterministic tests.
   */
  constructor(
    private readonly store: SessionStore,
    options: SessionManagerOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.generateId = options.generateId ?? defaultGenerateId
  }

  /** Delete sessions that have not been used for `maxLifetimeSeconds`. */
  async prune(maxLifetimeSeconds: number): Promise<void> {
    await this.store.gc(maxLifetimeSeconds)
  }

  /**
   * Begin a session. With an `id`, the bag is loaded from
   * the store; when the id is unknown to the store (or absent) a fresh id and empty bag are minted,
   * so a browser can never choose its own session id. Either way the session's flash data is aged once so prior-request flashes are
   * promoted to "old" (visible this request) and stale ones are swept away.
   */
  async start(id?: string): Promise<Session> {
    const data = id === undefined ? null : await this.store.read(id)
    // An id the store has never seen is attacker-suppliable (session fixation), so never adopt it:
    // only ids the store knows keep their identity; everything else gets a fresh server-minted id.
    const sessionId = id !== undefined && data !== null ? id : this.generateId()
    const session = new Session(sessionId, data ?? {})
    // Teach the session to mint its own ids so app code can call regenerate()/invalidate() bare.
    session.useIdGenerator(() => this.generateId())
    session.ageFlashData()
    return session
  }

  /**
   * Persist a session's attribute bag back to the store. The manager
   * is the only writer, so flash bookkeeping and the CSRF token ride along in the bag automatically.
   */
  async save(session: Session): Promise<void> {
    // Drop entries left behind by regenerate()/invalidate() so the old id stops resolving.
    for (const retired of session.takeRetiredIds()) {
      if (retired !== session.getId()) await this.store.destroy(retired)
    }
    await this.store.write(session.getId(), session.all())
  }

  /** The injected clock's current epoch-ms reading - exposed for callers coordinating timing. */
  timestamp(): number {
    return this.now()
  }

  /** Mint a fresh, unguessable session id using the injected generator. */
  newId(): string {
    return this.generateId()
  }
}

/** Real-entropy id generator used when none is injected - 40 hex chars from `node:crypto`. */
function defaultGenerateId(): string {
  return randomBytes(ID_BYTES).toString('hex')
}

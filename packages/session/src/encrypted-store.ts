/**
 * The encrypting session decorator — the Laravel `Illuminate\Session\EncryptedStore` equivalent.
 * {@link EncryptedSessionStore} wraps any {@link SessionStore} and runs the JSON-serialized
 * attribute bag through a structural {@link SessionEncrypter} seam (the `@plinthjs/encryption`
 * `Encrypter` shape — `encryptString`/`decryptString`) before/after delegating, so the inner store
 * only ever sees ciphertext. A payload that fails to decrypt (tampered, wrong key, corrupt) reads
 * as `null`, starting a fresh session instead of throwing — Laravel's `DecryptException` fallback.
 */

import type { SessionStore } from './store'

/**
 * The structural encrypter seam — the raw-string half of `@plinthjs/encryption`'s `Encrypter`, which
 * is assignable as-is. `decryptString` must throw on a tampered or otherwise undecryptable
 * payload; the store converts that throw into a fresh-session `null`.
 */
export interface SessionEncrypter {
  /** Encrypt a raw string, returning an opaque ciphertext payload. */
  encryptString(value: string): string
  /** Decrypt a payload produced by {@link SessionEncrypter.encryptString}; throws on tamper. */
  decryptString(payload: string): string
}

/** The single key the ciphertext rides under inside the inner store's bag. */
const PAYLOAD_KEY = 'payload'

/**
 * `EncryptedSessionStore` — the `Illuminate\Session\EncryptedStore` equivalent as a decorator. On
 * write the bag is JSON-serialized, encrypted, and handed to the inner store as the one-key bag
 * `{ payload: <ciphertext> }`; on read the ciphertext is decrypted and parsed back. Any failure
 * along that path — missing payload, decryption throw, corrupt JSON, non-record shape — resolves
 * to `null` so the manager simply starts a fresh session. `destroy` and `gc` delegate untouched,
 * so lifetime/garbage-collection semantics are exactly those of the wrapped store:
 *
 * ```ts
 * const encrypter = new Encrypter(key) // @plinthjs/encryption — matches the seam structurally
 * const store = new EncryptedSessionStore(new FileSessionStore('/tmp/sessions'), encrypter)
 * const manager = new SessionManager(store)
 * ```
 */
export class EncryptedSessionStore implements SessionStore {
  /**
   * @param inner     The store actually persisting data; it only ever receives ciphertext.
   * @param encrypter The encrypter seam (e.g. a `@plinthjs/encryption` `Encrypter`).
   */
  constructor(
    private readonly inner: SessionStore,
    private readonly encrypter: SessionEncrypter,
  ) {}

  /** {@inheritDoc SessionStore.read} */
  async read(id: string): Promise<Record<string, unknown> | null> {
    const envelope = await this.inner.read(id)
    if (envelope === null) return null
    const ciphertext = envelope[PAYLOAD_KEY]
    if (typeof ciphertext !== 'string') return null
    let json: string
    try {
      json = this.encrypter.decryptString(ciphertext)
    } catch {
      // Tampered/undecryptable payload — start a fresh session rather than throwing.
      return null
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return null
    }
    if (!isBag(parsed)) return null
    return { ...parsed }
  }

  /** {@inheritDoc SessionStore.write} */
  async write(id: string, data: Record<string, unknown>): Promise<void> {
    const ciphertext = this.encrypter.encryptString(JSON.stringify(data))
    await this.inner.write(id, { [PAYLOAD_KEY]: ciphertext })
  }

  /** {@inheritDoc SessionStore.destroy} */
  async destroy(id: string): Promise<void> {
    await this.inner.destroy(id)
  }

  /** {@inheritDoc SessionStore.gc} */
  async gc(maxLifetimeSeconds: number): Promise<void> {
    await this.inner.gc(maxLifetimeSeconds)
  }
}

/** Narrow parsed JSON to a plain attribute bag (a non-array object record). */
function isBag(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

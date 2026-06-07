/**
 * Encryption contract — the Laravel `Illuminate\Contracts\Encryption\Encrypter` equivalent. An
 * {@link Encrypter} performs authenticated symmetric encryption: any JSON-safe value is serialized
 * and encrypted to an opaque string by {@link Encrypter.encrypt}, and revived by
 * {@link Encrypter.decrypt} (which is expected to throw if the payload is tampered or the key wrong).
 */

/**
 * The encrypter — the `Illuminate\Contracts\Encryption\Encrypter` equivalent and the `Crypt` facade
 * surface. Values round-trip through JSON, so {@link Encrypter.decrypt} returns `unknown`.
 */
export interface Encrypter {
  /** Serialize and encrypt a value into an opaque payload string. The `encrypt()` equivalent. */
  encrypt(value: unknown): string
  /** Decrypt and deserialize a payload produced by {@link Encrypter.encrypt}. The `decrypt()` equivalent. */
  decrypt(payload: string): unknown
}

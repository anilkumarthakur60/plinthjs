/**
 * Cast contracts — the Laravel `Illuminate\Contracts\Database\Eloquent\CastsAttributes` equivalent.
 * A {@link Cast} transforms an attribute between its database-shaped value and its in-memory
 * representation on read/write; {@link CastEncrypter} is the minimal encrypt/decrypt surface an
 * encrypting cast needs. The owning model is passed as `unknown` to keep this package decoupled.
 */

/**
 * A custom attribute cast — the `CastsAttributes` equivalent. {@link Cast.get} runs on read,
 * {@link Cast.set} on write. The `model` is the owning record, typed `unknown` so this contract
 * stays free of any ORM dependency.
 */
export interface Cast {
  /** Transform the DB-shaped value into its in-memory representation. The `get` equivalent. */
  get(value: unknown, model: unknown): unknown
  /** Transform an in-memory value back into its DB-shaped representation. The `set` equivalent. */
  set(value: unknown, model: unknown): unknown
}

/**
 * The minimal encrypt/decrypt surface an encrypting cast needs — a structural subset of the
 * encryption `Encrypter`. Kept here so a cast can depend on it without importing the encrypter type.
 */
export interface CastEncrypter {
  /** Serialize and encrypt a value into an opaque payload string. */
  encrypt(value: unknown): string
  /** Decrypt and deserialize a payload produced by {@link CastEncrypter.encrypt}. */
  decrypt(payload: string): unknown
}

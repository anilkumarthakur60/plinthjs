/**
 * `Encrypter` — authenticated symmetric encryption over `node:crypto`.
 * The Laravel `Illuminate\Encryption\Encrypter` equivalent: a 32-byte application key,
 * AES-256-GCM with a random IV, and an authentication tag verified on decrypt. Values are
 * JSON-serialized before encryption and revived afterwards, so any JSON-safe value round-trips.
 */
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto'

/** The cipher Plinth uses. AES-256-GCM gives confidentiality plus a built-in auth tag (AEAD). */
const CIPHER = 'aes-256-gcm'
/** Required key length for AES-256, in bytes. */
const KEY_BYTES = 32
/** Recommended GCM IV length, in bytes. */
const IV_BYTES = 12
/** GCM authentication tag length, in bytes. */
const TAG_BYTES = 16
/** Prefix used by `base64:`-encoded keys — the Laravel `APP_KEY` convention. */
const BASE64_PREFIX = 'base64:'

/**
 * The on-the-wire shape of an encrypted payload, before base64-wrapping. Mirrors Laravel's
 * `{ iv, value, mac }` envelope, adapted to GCM (the auth tag replaces a separate HMAC).
 */
interface EncryptedEnvelope {
  /** Base64 initialization vector. */
  iv: string
  /** Base64 GCM authentication tag. */
  tag: string
  /** Base64 ciphertext. */
  ciphertext: string
}

/**
 * Thrown when a payload cannot be decrypted: a malformed envelope, the wrong key, or a tampered
 * IV/tag/ciphertext (the auth tag fails to verify). The Laravel `DecryptException` equivalent.
 */
export class DecryptionError extends Error {
  override readonly name = 'DecryptionError'

  constructor(message = 'The payload is invalid or could not be authenticated.') {
    super(message)
  }
}

/** Thrown when constructing an {@link Encrypter} with a key of the wrong length. */
export class InvalidKeyError extends Error {
  override readonly name = 'InvalidKeyError'

  constructor(message = `Encryption key must be ${KEY_BYTES} bytes for AES-256-GCM.`) {
    super(message)
  }
}

/** Normalize a `Buffer | string` key into a validated 32-byte Buffer. */
function normalizeKey(key: Buffer | string): Buffer {
  const buffer =
    typeof key === 'string'
      ? key.startsWith(BASE64_PREFIX)
        ? Buffer.from(key.slice(BASE64_PREFIX.length), 'base64')
        : Buffer.from(key, 'utf8')
      : Buffer.from(key)

  if (buffer.length !== KEY_BYTES) {
    throw new InvalidKeyError()
  }
  return buffer
}

/**
 * Authenticated AES-256-GCM encrypter. The Laravel `Illuminate\Encryption\Encrypter` equivalent.
 */
export class Encrypter {
  private readonly key: Buffer

  private readonly previousKeys: readonly Buffer[]

  /**
   * @param key A 32-byte key, either a raw `Buffer`, a 32-byte UTF-8 string, or a
   * `base64:<...>` string (the Laravel `APP_KEY` convention). Throws {@link InvalidKeyError}
   * if it does not decode to exactly 32 bytes.
   * @param previousKeys Rotated-out keys (same accepted formats) that {@link decrypt} /
   * {@link decryptString} fall back to, in order, when the current key fails. The Laravel
   * `APP_PREVIOUS_KEYS` equivalent. Each must also decode to exactly 32 bytes.
   */
  constructor(key: Buffer | string, previousKeys: readonly (Buffer | string)[] = []) {
    this.key = normalizeKey(key)
    this.previousKeys = previousKeys.map((previous) => normalizeKey(previous))
  }

  /**
   * Return a new `Encrypter` with the same current key and the given previous keys. The Laravel
   * `Encrypter::previousKeys()` equivalent, expressed immutably in Plinth's `with*` style.
   */
  withPreviousKeys(keys: readonly (Buffer | string)[]): Encrypter {
    return new Encrypter(this.key, keys)
  }

  /** The current encryption key. The Laravel `Encrypter::getKey()` equivalent. */
  getKey(): Buffer {
    return Buffer.from(this.key)
  }

  /**
   * The current key followed by every previous key, in fallback order. The Laravel
   * `Encrypter::getAllKeys()` equivalent.
   */
  getAllKeys(): Buffer[] {
    return [this.key, ...this.previousKeys].map((key) => Buffer.from(key))
  }

  /** The previous (rotated-out) keys. The Laravel `Encrypter::getPreviousKeys()` equivalent. */
  getPreviousKeys(): Buffer[] {
    return this.previousKeys.map((key) => Buffer.from(key))
  }

  /** Generate a fresh 32-byte key. The Laravel `Encrypter::generateKey()` equivalent. */
  static generateKey(): Buffer {
    return randomBytes(KEY_BYTES)
  }

  /** Generate a fresh key as a `base64:<...>` string, ready to drop into config. */
  static generateKeyBase64(): string {
    return `${BASE64_PREFIX}${Encrypter.generateKey().toString('base64')}`
  }

  /** True if `key` is a valid 32-byte key (raw, utf-8, or `base64:`-prefixed). */
  static supported(key: Buffer | string): boolean {
    try {
      normalizeKey(key)
      return true
    } catch {
      return false
    }
  }

  /**
   * JSON-serialize and encrypt a value. Returns a base64-encoded envelope containing the random
   * IV, the GCM auth tag, and the ciphertext. The Laravel `Encrypter::encrypt()` equivalent.
   */
  encrypt(value: unknown): string {
    return this.encryptString(JSON.stringify(value))
  }

  /**
   * Decrypt a payload produced by {@link encrypt} and JSON-parse the result. Throws
   * {@link DecryptionError} on tamper or wrong key. The Laravel `Encrypter::decrypt()` equivalent.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T is the caller-supplied cast type for the deserialized value; removing it loses call-site inference
  decrypt<T = unknown>(payload: string): T {
    return JSON.parse(this.decryptString(payload)) as T
  }

  /**
   * Encrypt a raw string without JSON-serializing it. The Laravel `Encrypter::encryptString()`
   * equivalent — use when the plaintext is already a string and you want it back verbatim.
   */
  encryptString(value: string): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(CIPHER, this.key, iv, { authTagLength: TAG_BYTES })
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()

    const envelope: EncryptedEnvelope = {
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    }
    return Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64')
  }

  /**
   * Decrypt a raw-string payload produced by {@link encryptString}. Tries the current key first,
   * then each previous key in order, and throws {@link DecryptionError} only once every key has
   * failed (tamper, or no matching key). The Laravel `Encrypter::decryptString()` equivalent.
   */
  decryptString(payload: string): string {
    const envelope = this.parse(payload)
    const iv = Buffer.from(envelope.iv, 'base64')
    const tag = Buffer.from(envelope.tag, 'base64')
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64')

    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new DecryptionError()
    }

    for (const key of [this.key, ...this.previousKeys]) {
      try {
        const decipher = createDecipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES })
        decipher.setAuthTag(tag)
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
        return plaintext.toString('utf8')
      } catch {
        // A bad key or tampered ciphertext/tag fails the GCM tag check in `final()`;
        // fall through to the next rotated-out key.
      }
    }
    throw new DecryptionError()
  }

  /** Decode and validate the base64 envelope, raising {@link DecryptionError} if it is malformed. */
  private parse(payload: string): EncryptedEnvelope {
    let decoded: unknown
    try {
      decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    } catch {
      throw new DecryptionError()
    }

    if (!isEnvelope(decoded)) {
      throw new DecryptionError()
    }
    return decoded
  }

  /**
   * Constant-time equality for two strings, exposed for callers that need to compare opaque
   * tokens without leaking length-independent timing. The Laravel `hash_equals()` analog.
   */
  static hashEquals(a: string, b: string): boolean {
    const left = Buffer.from(a, 'utf8')
    const right = Buffer.from(b, 'utf8')
    if (left.length !== right.length) return false
    return timingSafeEqual(left, right)
  }
}

/** Structural guard for a decoded envelope — all three fields must be present strings. */
function isEnvelope(value: unknown): value is EncryptedEnvelope {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record['iv'] === 'string' &&
    typeof record['tag'] === 'string' &&
    typeof record['ciphertext'] === 'string'
  )
}

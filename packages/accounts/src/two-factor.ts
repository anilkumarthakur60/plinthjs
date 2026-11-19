/**
 * Two-factor authentication - the Accounts TOTP layer, implemented over `node:crypto` with no
 * extra dependencies.
 *
 * {@link TwoFactorAuthenticationProvider} is a standards-compliant RFC 6238 TOTP engine: it mints a
 * random base32 secret, derives the current one-time password (HMAC-SHA1 over the time counter, with
 * the RFC 4226 dynamic-truncation step), verifies a submitted code within a small clock-drift
 * `window`, and builds the `otpauth://` provisioning URI that authenticator apps scan as a QR code.
 * {@link generateRecoveryCodes} / {@link replaceRecoveryCode} cover the single-use backup codes.
 * {@link TwoFactorManager} ties it to a {@link UserRepository}: enable (store an unconfirmed secret),
 * confirm (verify a code, then issue recovery codes), challenge (login-time code/recovery check), and
 * disable. Base32 is implemented in-package; the clock and secret/recovery generators are injected so
 * the whole flow is deterministic under test.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import { AccountUser as AccountUserClass } from './repository'

import type { AccountUser, Hasher, TwoFactorState, UserRepository } from './repository'

/** RFC 4648 base32 alphabet (no padding emitted for secrets). */
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** Encode bytes to an unpadded RFC 4648 base32 string. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      output += BASE32_ALPHABET[(value >>> bits) & 0x1f]!
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f]!
  return output
}

/** Decode an RFC 4648 base32 string (padding and case-insensitive) to bytes. */
export function base32Decode(encoded: string): Uint8Array {
  const cleaned = encoded.toUpperCase().replaceAll(PADDING, '')
  let bits = 0
  let value = 0
  const output: number[] = []
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index === -1) throw new Error(`Invalid base32 character: ${char}`)
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bits -= 8
      output.push((value >>> bits) & 0xff)
    }
  }
  return Uint8Array.from(output)
}

/** Matches base32 `=` padding (built via RegExp to dodge `no-control-regex` lint noise). */
const PADDING = new RegExp('=+$', 'g')

/** Tunable TOTP parameters - the values baked into the provisioning URI and the OTP derivation. */
export interface TotpOptions {
  /** Secret length in bytes before base32 encoding. Default `20` (160-bit, the RFC recommendation). */
  secretBytes?: number
  /** Number of digits in each one-time password. Default `6`. */
  digits?: number
  /** Time step in seconds. Default `30`. */
  period?: number
  /** Injected clock for deterministic codes. Default `() => Date.now()`. */
  now?: () => number
}

/** Default time step, in seconds. */
const DEFAULT_PERIOD = 30
/** Default number of OTP digits. */
const DEFAULT_DIGITS = 6
/** Default secret length, in bytes. */
const DEFAULT_SECRET_BYTES = 20
/** Default drift tolerance, in time steps, applied either side of the current step. */
const DEFAULT_WINDOW = 1

/**
 * An RFC 6238 TOTP engine (HMAC-SHA1). Stateless apart from its configured `digits`/`period` and the
 * injected clock - pass a user's stored secret to each call.
 */
export class TwoFactorAuthenticationProvider {
  private readonly secretBytes: number
  private readonly digits: number
  private readonly period: number
  private readonly now: () => number

  constructor(options?: TotpOptions) {
    this.secretBytes = options?.secretBytes ?? DEFAULT_SECRET_BYTES
    this.digits = options?.digits ?? DEFAULT_DIGITS
    this.period = options?.period ?? DEFAULT_PERIOD
    this.now = options?.now ?? ((): number => Date.now())
  }

  /** Generate a fresh random base32 secret key to share with the authenticator app. */
  generateSecretKey(): string {
    return base32Encode(randomBytes(this.secretBytes))
  }

  /**
   * The one-time password for `secret` at `timestamp` (epoch ms; defaults to the injected clock).
   * Deterministic: the same secret and timestamp always yield the same zero-padded code.
   */
  getCurrentOtp(secret: string, timestamp?: number): string {
    const counter = Math.floor((timestamp ?? this.now()) / 1000 / this.period)
    return this.generateOtp(secret, counter)
  }

  /**
   * Whether `code` is valid for `secret`, accepting ±`window` time steps of clock drift (default
   * `1`). Compared in constant time; a malformed code returns `false`.
   */
  verify(secret: string, code: string, window?: number): boolean {
    const normalized = code.replaceAll(WHITESPACE, '')
    if (normalized.length !== this.digits) return false
    const counter = Math.floor(this.now() / 1000 / this.period)
    const tolerance = window ?? DEFAULT_WINDOW
    for (let offset = -tolerance; offset <= tolerance; offset += 1) {
      if (timingSafeStringEqual(this.generateOtp(secret, counter + offset), normalized)) return true
    }
    return false
  }

  /**
   * The `otpauth://totp/...` provisioning URI for `secret`, encoding `issuer`, `account`, and the
   * algorithm/digits/period - what an authenticator app reads from a QR code.
   */
  qrCodeUrl(issuer: string, account: string, secret: string): string {
    const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
    const params = new URLSearchParams({
      secret,
      issuer,
      algorithm: 'SHA1',
      digits: String(this.digits),
      period: String(this.period),
    })
    return `otpauth://totp/${label}?${params.toString()}`
  }

  /** The configured number of OTP digits. */
  getDigits(): number {
    return this.digits
  }

  /** The configured time step, in seconds. */
  getPeriod(): number {
    return this.period
  }

  /** Derive the OTP for a specific counter via HMAC-SHA1 + RFC 4226 dynamic truncation. */
  private generateOtp(secret: string, counter: number): string {
    const key = Buffer.from(base32Decode(secret))
    const message = Buffer.alloc(8)
    // 53-bit-safe big-endian write of the counter into the 8-byte message buffer.
    message.writeUInt32BE(Math.floor(counter / 2 ** 32), 0)
    message.writeUInt32BE(counter >>> 0, 4)

    const digest = createHmac('sha1', key).update(message).digest()
    const offset = digest.at(-1)! & 0x0f
    const binary =
      ((digest[offset]! & 0x7f) << 24) |
      ((digest[offset + 1]! & 0xff) << 16) |
      ((digest[offset + 2]! & 0xff) << 8) |
      (digest[offset + 3]! & 0xff)

    return (binary % 10 ** this.digits).toString().padStart(this.digits, '0')
  }
}

/** Matches all whitespace inside a submitted code (built via RegExp per the lint policy). */
const WHITESPACE = new RegExp(String.raw`\s+`, 'g')

/** Options for {@link generateRecoveryCodes}. */
export interface RecoveryCodeOptions {
  /** How many codes to generate. Default `8`. */
  count?: number
  /** Bytes of entropy per half-segment. Default `5` (→ 8 base32 chars per half). */
  bytesPerHalf?: number
}

/** Default recovery-code count. */
const DEFAULT_RECOVERY_COUNT = 8
/** Default entropy bytes per code half. */
const DEFAULT_RECOVERY_BYTES = 5

/**
 * Generate `count` (default 8) single-use recovery codes of the form `XXXXXXXX-XXXXXXXX` - backup
 * credentials for when the authenticator device is unavailable.
 */
export function generateRecoveryCodes(options?: RecoveryCodeOptions): string[] {
  const count = options?.count ?? DEFAULT_RECOVERY_COUNT
  const bytes = options?.bytesPerHalf ?? DEFAULT_RECOVERY_BYTES
  const codes: string[] = []
  for (let index = 0; index < count; index += 1) {
    codes.push(`${base32Encode(randomBytes(bytes))}-${base32Encode(randomBytes(bytes))}`)
  }
  return codes
}

/**
 * Return a copy of `codes` with `used` swapped for `replacement` - recovery codes are single-use, so
 * a consumed code is replaced rather than merely removed. Returns the list unchanged if `used` is
 * absent.
 */
export function replaceRecoveryCode(codes: string[], used: string, replacement: string): string[] {
  return codes.map((code) => (code === used ? replacement : code))
}

/** Options for {@link TwoFactorManager}. */
export interface TwoFactorManagerOptions {
  /** Storage seam for persisting 2FA state onto users. */
  repository: UserRepository
  /** Password hasher used to store recovery codes (never plaintext). */
  hasher: Hasher
  /** The TOTP engine. Default a fresh {@link TwoFactorAuthenticationProvider}. */
  provider?: TwoFactorAuthenticationProvider
  /** Injected clock for the `confirmedAt` timestamp. Default `() => Date.now()`. */
  now?: () => number
  /** How many recovery codes to issue on confirmation. Default `8`. */
  recoveryCodeCount?: number
}

/** The result of a successful {@link TwoFactorManager.confirm} - the user and their plaintext codes. */
export interface TwoFactorConfirmation {
  /** The now-confirmed user. */
  user: AccountUser
  /** The plaintext recovery codes to show the user once (only hashes are persisted). */
  recoveryCodes: string[]
}

/**
 * Drives the enroll → confirm → challenge → disable two-factor lifecycle over a
 * {@link UserRepository}, the Accounts two-factor controllers' server side. Secrets and
 * recovery-code hashes are written onto each {@link AccountUser}'s `twoFactor` state.
 */
export class TwoFactorManager {
  private readonly repository: UserRepository
  private readonly hasher: Hasher
  private readonly provider: TwoFactorAuthenticationProvider
  private readonly now: () => number
  private readonly recoveryCodeCount: number

  constructor(options: TwoFactorManagerOptions) {
    this.repository = options.repository
    this.hasher = options.hasher
    this.provider = options.provider ?? new TwoFactorAuthenticationProvider()
    this.now = options.now ?? ((): number => Date.now())
    this.recoveryCodeCount = options.recoveryCodeCount ?? DEFAULT_RECOVERY_COUNT
  }

  /** The underlying TOTP engine, e.g. to build a {@link TwoFactorAuthenticationProvider.qrCodeUrl}. */
  getProvider(): TwoFactorAuthenticationProvider {
    return this.provider
  }

  /**
   * Begin enrollment: generate and store a secret in the *unconfirmed* state (no recovery codes
   * yet). The user must then verify a code via {@link confirm} before 2FA takes effect.
   */
  async enable(user: AccountUser): Promise<string> {
    const secret = this.provider.generateSecretKey()
    await this.persist(user, { secret, recoveryCodes: null, confirmedAt: null })
    return secret
  }

  /**
   * Confirm enrollment by verifying `code` against the pending secret. On success, marks 2FA
   * confirmed, issues hashed recovery codes, and returns the plaintext codes to display once. Returns
   * `null` if there is no pending secret or the code is wrong.
   */
  async confirm(user: AccountUser, code: string): Promise<TwoFactorConfirmation | null> {
    const state = user.twoFactor
    if (state?.secret == null || !this.provider.verify(state.secret, code)) return null

    const plain = generateRecoveryCodes({ count: this.recoveryCodeCount })
    await this.persist(user, {
      secret: state.secret,
      recoveryCodes: plain.map((recovery) => this.hasher.make(recovery)),
      confirmedAt: this.now(),
    })
    return { user, recoveryCodes: plain }
  }

  /** Whether `user` has completed two-factor enrollment (a confirmed secret). */
  isEnabled(user: AccountUser): boolean {
    const state = user.twoFactor
    return state?.secret != null && state.confirmedAt !== null
  }

  /**
   * Validate a login-time `code` for a confirmed user: first as a TOTP, then as a single-use recovery
   * code (which, on a match, is consumed and replaced). Returns `false` if 2FA is not confirmed or
   * nothing matches.
   */
  async challenge(user: AccountUser, code: string): Promise<boolean> {
    const state = user.twoFactor
    if (state?.secret == null || state.confirmedAt === null) return false
    if (this.provider.verify(state.secret, code)) return true
    return this.consumeRecoveryCode(user, state.recoveryCodes ?? [], code)
  }

  /** Disable two-factor for `user`, clearing the secret and recovery codes. */
  async disable(user: AccountUser): Promise<void> {
    await this.persist(user, { secret: null, recoveryCodes: null, confirmedAt: null })
  }

  /** Set the in-memory state and write the same values through the repository. */
  private async persist(user: AccountUser, state: TwoFactorState): Promise<void> {
    user.twoFactor = state
    await this.repository.update(
      user.getAuthIdentifier(),
      AccountUserClass.twoFactorAttributes(state),
    )
  }

  /** Find a matching hashed recovery code; if found, replace it with a fresh one and persist. */
  private async consumeRecoveryCode(
    user: AccountUser,
    hashes: string[],
    code: string,
  ): Promise<boolean> {
    const match = hashes.find((hashed) => this.hasher.check(code, hashed))
    if (match === undefined) return false
    const fresh = generateRecoveryCodes({ count: 1 })[0]!
    const state = user.twoFactor
    if (state !== undefined) {
      await this.persist(user, {
        ...state,
        recoveryCodes: replaceRecoveryCode(hashes, match, this.hasher.make(fresh)),
      })
    }
    return true
  }
}

/** Constant-time string comparison; `false` on a length mismatch (avoids leaking via early return). */
function timingSafeStringEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a)
  const bufferB = Buffer.from(b)
  if (bufferA.length !== bufferB.length) return false
  return timingSafeEqual(bufferA, bufferB)
}

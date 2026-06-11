/**
 * Email verification — the Laravel `MustVerifyEmail` flow. {@link EmailVerifier} mints a signed,
 * expiring proof that a verification link was issued for a user's current email, and verifies it
 * before marking the user verified. The proof is an HMAC over the user id, a hash of the email, and
 * an expiry, so it cannot be forged and is invalidated if the email changes. Signing/clock are
 * injected, so it is deterministic and transport-agnostic (embed the payload in your verify URL).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { Verified } from './events'

import type { AuthEvents, Authenticatable } from './contracts'

/** A user whose email address can be verified. The Laravel `MustVerifyEmail` contract. */
export interface MustVerifyEmail {
  /** The email address being verified. */
  getEmailForVerification(): string
  /** Whether the email has already been verified. */
  hasVerifiedEmail(): boolean
  /** Mark the email as verified (persist `email_verified_at`). */
  markEmailAsVerified(): void | Promise<void>
}

/** A verifiable user — an {@link Authenticatable} that also implements {@link MustVerifyEmail}. */
export type VerifiableUser = Authenticatable & MustVerifyEmail

/** A signed, expiring verification payload — what a verification link carries. */
export interface VerificationSignature {
  /** Expiry as epoch milliseconds. */
  expires: number
  /** HMAC signature over the user id, email hash, and expiry. */
  signature: string
}

/** Options for {@link EmailVerifier}. */
export interface EmailVerifierOptions {
  /** Secret key the verification payload is HMAC-signed with. */
  secret: string
  /** Link lifetime in minutes. Default `60`. */
  expireMinutes?: number
  /** Injected clock for deterministic expiry. Default `() => new Date()`. */
  now?: () => Date
  /** Optional event dispatcher; `Verified` is dispatched when a user is first verified. */
  events?: AuthEvents
}

/** Mints and checks signed, expiring email-verification payloads. */
export class EmailVerifier {
  private readonly secret: string
  private readonly expireMinutes: number
  private readonly now: () => Date
  private readonly events: AuthEvents | undefined

  constructor(options: EmailVerifierOptions) {
    this.secret = options.secret
    this.expireMinutes = options.expireMinutes ?? 60
    this.now = options.now ?? ((): Date => new Date())
    this.events = options.events
  }

  /** A stable hash of the user's email — proves the link was issued for this exact address. */
  hashFor(user: VerifiableUser): string {
    return createHash('sha256').update(user.getEmailForVerification()).digest('hex')
  }

  /** Build a signed, expiring verification payload for `user` (embed it in the verification URL). */
  sign(user: VerifiableUser): VerificationSignature {
    const expires = this.now().getTime() + this.expireMinutes * 60_000
    return { expires, signature: this.signature(user, expires) }
  }

  /** Whether `payload` is a valid, unexpired signature for `user`'s current email. */
  isValid(user: VerifiableUser, payload: VerificationSignature): boolean {
    if (this.now().getTime() > payload.expires) return false
    return safeEqual(this.signature(user, payload.expires), payload.signature)
  }

  /**
   * Verify a payload and mark the user verified. Returns `false` on a bad or expired signature;
   * idempotent — an already-verified user returns `true` without re-marking.
   */
  async verify(user: VerifiableUser, payload: VerificationSignature): Promise<boolean> {
    if (!this.isValid(user, payload)) return false
    if (!user.hasVerifiedEmail()) {
      await user.markEmailAsVerified()
      this.events?.dispatch(new Verified(user))
    }
    return true
  }

  /** The HMAC binding the user id, email hash, and expiry. */
  private signature(user: VerifiableUser, expires: number): string {
    const data = `${String(user.getAuthIdentifier())}.${this.hashFor(user)}.${String(expires)}`
    return createHmac('sha256', this.secret).update(data).digest('hex')
  }
}

/** Constant-time comparison of two hex signatures. */
function safeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a)
  const bufferB = Buffer.from(b)
  if (bufferA.length !== bufferB.length) return false
  return timingSafeEqual(bufferA, bufferB)
}

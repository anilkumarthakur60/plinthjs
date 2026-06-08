/**
 * `SocialiteUser` — the normalised OAuth user returned by every provider, the Laravel
 * `Laravel\Socialite\Two\User` (and `Contracts\User`) equivalent. A provider maps the raw profile
 * JSON it fetched into this common shape via {@link AbstractProvider.mapUserToObject}, so callers see
 * the same `id`/`name`/`email`/`avatar` fields no matter which provider issued them, plus the OAuth
 * `token`/`refreshToken`/`expiresIn` and the untouched provider payload under {@link SocialiteUser.raw}.
 */

/**
 * The provider-agnostic fields a driver extracts from a raw profile. The Laravel
 * `User::map([...])` attribute set, minus the token fields (those are attached separately from the
 * token-exchange response). Every field is optional except — by convention — the provider `id`.
 */
export interface SocialiteUserAttributes {
  /** The provider's unique user id (stringified). The Laravel `User::$id`. */
  id: string
  /** The user's handle/login, when the provider exposes one. The Laravel `User::$nickname`. */
  nickname?: string
  /** The user's display name. The Laravel `User::$name`. */
  name?: string
  /** The user's email, when granted by scope. The Laravel `User::$email`. */
  email?: string
  /** A URL to the user's avatar. The Laravel `User::$avatar`. */
  avatar?: string
}

/** The OAuth token fields attached to a user from the token-exchange response. */
export interface SocialiteUserToken {
  /** The OAuth access token. The Laravel `User::$token`. */
  token: string
  /** The OAuth refresh token, when the provider issues one. The Laravel `User::$refreshToken`. */
  refreshToken?: string
  /** Seconds until the access token expires, when reported. The Laravel `User::$expiresIn`. */
  expiresIn?: number
}

/**
 * `SocialiteUser` — a plain, immutable view of an authenticated OAuth user. Built from a
 * {@link SocialiteUserAttributes} map (the mapped profile), the {@link SocialiteUserToken} fields, and
 * the raw provider payload. Optional fields are simply absent (never `undefined`-valued) so the shape
 * round-trips cleanly under `exactOptionalPropertyTypes`.
 */
export class SocialiteUser {
  /** The provider's unique user id. The Laravel `User::$id`. */
  readonly id: string
  /** The user's handle/login, if any. The Laravel `User::$nickname`. */
  readonly nickname?: string
  /** The user's display name, if any. The Laravel `User::$name`. */
  readonly name?: string
  /** The user's email, if any. The Laravel `User::$email`. */
  readonly email?: string
  /** A URL to the user's avatar, if any. The Laravel `User::$avatar`. */
  readonly avatar?: string
  /** The OAuth access token used to fetch this profile. The Laravel `User::$token`. */
  readonly token: string
  /** The OAuth refresh token, if issued. The Laravel `User::$refreshToken`. */
  readonly refreshToken?: string
  /** Seconds until the access token expires, if reported. The Laravel `User::$expiresIn`. */
  readonly expiresIn?: number
  /** The untouched provider profile payload. The Laravel `User::getRaw()`. */
  readonly raw: Record<string, unknown>

  /**
   * Assemble a user from its mapped `attributes`, the OAuth `token` fields, and the `raw` provider
   * payload. Optional keys present-but-`undefined` on the inputs are dropped so the instance never
   * carries `undefined`-valued optionals (required for `exactOptionalPropertyTypes`).
   */
  constructor(
    attributes: SocialiteUserAttributes,
    token: SocialiteUserToken,
    raw: Record<string, unknown>,
  ) {
    this.id = attributes.id
    if (attributes.nickname !== undefined) this.nickname = attributes.nickname
    if (attributes.name !== undefined) this.name = attributes.name
    if (attributes.email !== undefined) this.email = attributes.email
    if (attributes.avatar !== undefined) this.avatar = attributes.avatar
    this.token = token.token
    if (token.refreshToken !== undefined) this.refreshToken = token.refreshToken
    if (token.expiresIn !== undefined) this.expiresIn = token.expiresIn
    this.raw = raw
  }

  /** The provider's user id. The Laravel `User::getId()`. */
  getId(): string {
    return this.id
  }

  /** The user's handle/login, or `undefined`. The Laravel `User::getNickname()`. */
  getNickname(): string | undefined {
    return this.nickname
  }

  /** The user's display name, or `undefined`. The Laravel `User::getName()`. */
  getName(): string | undefined {
    return this.name
  }

  /** The user's email, or `undefined`. The Laravel `User::getEmail()`. */
  getEmail(): string | undefined {
    return this.email
  }

  /** The user's avatar URL, or `undefined`. The Laravel `User::getAvatar()`. */
  getAvatar(): string | undefined {
    return this.avatar
  }

  /** The untouched provider payload. The Laravel `User::getRaw()`. */
  getRaw(): Record<string, unknown> {
    return this.raw
  }
}

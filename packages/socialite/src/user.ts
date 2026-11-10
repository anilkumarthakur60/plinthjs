/**
 * `SocialiteUser` — the normalised OAuth user returned by every provider, the conventional
 * the conventional API (and `Contracts\User`) equivalent. A provider maps the raw profile
 * JSON it fetched into this common shape via {@link AbstractProvider.mapUserToObject}, so callers see
 * the same `id`/`name`/`email`/`avatar` fields no matter which provider issued them, plus the OAuth
 * `token`/`refreshToken`/`expiresIn` and the untouched provider payload under {@link SocialiteUser.raw}.
 */

/**
 * The provider-agnostic fields a driver extracts from a raw profile. The conventional
 * `User::map([...])` attribute set, minus the token fields (those are attached separately from the
 * token-exchange response). Every field is optional except — by convention — the provider `id`.
 */
export interface SocialiteUserAttributes {
  /** The provider's unique user id (stringified). */
  id: string
  /** The user's handle/login, when the provider exposes one. */
  nickname?: string
  /** The user's display name. */
  name?: string
  /** The user's email, when granted by scope. */
  email?: string
  /** A URL to the user's avatar. */
  avatar?: string
}

/** The OAuth token fields attached to a user from the token-exchange response. */
export interface SocialiteUserToken {
  /** The OAuth access token. */
  token: string
  /** The OAuth refresh token, when the provider issues one. */
  refreshToken?: string
  /** Seconds until the access token expires, when reported. */
  expiresIn?: number
}

/**
 * `SocialiteUser` — a plain, immutable view of an authenticated OAuth user. Built from a
 * {@link SocialiteUserAttributes} map (the mapped profile), the {@link SocialiteUserToken} fields, and
 * the raw provider payload. Optional fields are simply absent (never `undefined`-valued) so the shape
 * round-trips cleanly under `exactOptionalPropertyTypes`.
 */
export class SocialiteUser {
  /** The provider's unique user id. */
  readonly id: string
  /** The user's handle/login, if any. */
  readonly nickname?: string
  /** The user's display name, if any. */
  readonly name?: string
  /** The user's email, if any. */
  readonly email?: string
  /** A URL to the user's avatar, if any. */
  readonly avatar?: string
  /** The OAuth access token used to fetch this profile. */
  readonly token: string
  /** The OAuth refresh token, if issued. */
  readonly refreshToken?: string
  /** Seconds until the access token expires, if reported. */
  readonly expiresIn?: number
  /** The untouched provider profile payload. */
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

  /** The provider's user id. */
  getId(): string {
    return this.id
  }

  /** The user's handle/login, or `undefined`. */
  getNickname(): string | undefined {
    return this.nickname
  }

  /** The user's display name, or `undefined`. */
  getName(): string | undefined {
    return this.name
  }

  /** The user's email, or `undefined`. */
  getEmail(): string | undefined {
    return this.email
  }

  /** The user's avatar URL, or `undefined`. */
  getAvatar(): string | undefined {
    return this.avatar
  }

  /** The untouched provider payload. */
  getRaw(): Record<string, unknown> {
    return this.raw
  }
}

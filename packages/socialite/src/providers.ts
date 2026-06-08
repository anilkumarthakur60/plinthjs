/**
 * Concrete OAuth providers — thin subclasses of {@link AbstractProvider} that preset a service's
 * endpoint constants and map its profile shape, the Laravel `Laravel\Socialite\Two\GithubProvider` /
 * `GoogleProvider` equivalents. Each takes only credentials ({@link DriverCredentials}); the endpoints
 * and default scopes are baked in.
 */

import { AbstractProvider, stringField } from './provider'

import type { ProviderConfig } from './provider'
import type { SocialiteUserAttributes } from './user'

/**
 * The per-app credentials a concrete driver needs — the `config/services.php` entry for that provider.
 * Endpoints are supplied by the driver itself; an {@link HttpClient} may be injected for tests.
 */
export type DriverCredentials = Pick<ProviderConfig, 'clientId' | 'clientSecret' | 'redirectUrl'> &
  Partial<Pick<ProviderConfig, 'scopes' | 'scopeSeparator' | 'http'>>

/** Merge a driver's preset endpoint/scope constants with the caller's {@link DriverCredentials}. */
function driverConfig(
  credentials: DriverCredentials,
  preset: Pick<ProviderConfig, 'authUrl' | 'tokenUrl' | 'userUrl'> &
    Partial<Pick<ProviderConfig, 'scopes' | 'scopeSeparator'>>,
): ProviderConfig {
  return {
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    redirectUrl: credentials.redirectUrl,
    authUrl: preset.authUrl,
    tokenUrl: preset.tokenUrl,
    userUrl: preset.userUrl,
    scopes: credentials.scopes ?? preset.scopes ?? [],
    ...(credentials.scopeSeparator === undefined
      ? preset.scopeSeparator === undefined
        ? {}
        : { scopeSeparator: preset.scopeSeparator }
      : { scopeSeparator: credentials.scopeSeparator }),
    ...(credentials.http === undefined ? {} : { http: credentials.http }),
  }
}

/**
 * GitHub OAuth provider — the Laravel `GithubProvider`. Presets the GitHub authorize/token/user
 * endpoints, defaults the scope to `user:email`, and maps GitHub's `{ id, login, name, email,
 * avatar_url }` profile.
 */
export class GithubProvider extends AbstractProvider {
  /** Build a GitHub provider from app `credentials` (and an optional injected {@link HttpClient}). */
  constructor(credentials: DriverCredentials) {
    super(
      driverConfig(credentials, {
        authUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        userUrl: 'https://api.github.com/user',
        scopes: ['user:email'],
      }),
    )
  }

  /** Map GitHub's profile shape (`id`/`login`/`name`/`email`/`avatar_url`) to the common attributes. */
  override mapUserToObject(raw: Record<string, unknown>): SocialiteUserAttributes {
    const attributes: SocialiteUserAttributes = { id: stringField(raw, 'id') ?? '' }
    const nickname = stringField(raw, 'login')
    const name = stringField(raw, 'name')
    const email = stringField(raw, 'email')
    const avatar = stringField(raw, 'avatar_url')
    if (nickname !== undefined) attributes.nickname = nickname
    if (name !== undefined) attributes.name = name
    if (email !== undefined) attributes.email = email
    if (avatar !== undefined) attributes.avatar = avatar
    return attributes
  }
}

/**
 * Google OAuth provider — the Laravel `GoogleProvider`. Presets the Google OAuth2/OpenID endpoints,
 * defaults the scopes to `openid`/`profile`/`email`, and maps Google's `{ sub/id, name, email,
 * picture }` profile.
 */
export class GoogleProvider extends AbstractProvider {
  /** Build a Google provider from app `credentials` (and an optional injected {@link HttpClient}). */
  constructor(credentials: DriverCredentials) {
    super(
      driverConfig(credentials, {
        authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        userUrl: 'https://www.googleapis.com/oauth2/v3/userinfo',
        scopes: ['openid', 'profile', 'email'],
      }),
    )
  }

  /** Map Google's profile shape (`sub`/`name`/`email`/`picture`) to the common attributes. */
  override mapUserToObject(raw: Record<string, unknown>): SocialiteUserAttributes {
    const attributes: SocialiteUserAttributes = {
      id: stringField(raw, 'sub') ?? stringField(raw, 'id') ?? '',
    }
    const name = stringField(raw, 'name')
    const email = stringField(raw, 'email')
    const avatar = stringField(raw, 'picture')
    if (name !== undefined) attributes.name = name
    if (email !== undefined) attributes.email = email
    if (avatar !== undefined) attributes.avatar = avatar
    return attributes
  }
}

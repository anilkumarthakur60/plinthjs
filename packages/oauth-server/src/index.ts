/**
 * @plinthjs/oauth-server - an OAuth2 authorization server.
 *
 * A full OAuth2 server with zero dependencies beyond `node:crypto` and `@plinthjs/support`:
 * {@link Client} registration, the four core grants ({@link AuthorizationCodeGrant} with PKCE S256,
 * {@link ClientCredentialsGrant}, {@link RefreshTokenGrant}, {@link PasswordGrant}), a
 * {@link ScopeRegistry}, an {@link AuthorizationServer} that drives the authorize/token/revoke
 * endpoints, and a {@link ResourceServer} that protects APIs. All persistence is behind store seams
 * with in-memory `Array*` defaults; all time math uses an injected clock; all id/secret generation
 * uses injected seams.
 *
 * TOKEN SCHEME - IMPORTANT: tokens and authorization codes are OPAQUE, not JWTs. Each is a
 * high-entropy random secret whose plaintext (`id.secret`) is returned EXACTLY ONCE; only
 * `sha256(secret)` is stored. The id locates the record and the secret is verified against the hash
 * in constant time. This avoids any JWT/signing dependency, at the cost that tokens are only
 * verifiable by THIS server (no stateless/offline verification) - the deliberate trade-off for being
 * dependency-free. Client secrets are stored and verified the same way.
 *
 * Errors are OAuth-shaped: every failure throws an {@link OAuthError} carrying `{ error,
 * error_description }` and an HTTP `status`. Store methods may be sync or async ({@link MaybePromise}),
 * so every server operation returns a promise.
 */

/** The Plinth version this build of `oauth-server` ships with. */
export const VERSION = '0.1.0'

export {
  ArrayClientStore,
  Client,
  type ClientAttributes,
  type ClientStore,
  findClient,
  hashClientSecret,
  hashesMatch,
  type MaybePromise,
} from './client'
export {
  AuthorizationCodeGrant,
  ClientCredentialsGrant,
  type ClientCredentialsParams,
  type CredentialVerifier,
  deriveCodeChallenge,
  type ExchangeAuthCodeParams,
  GRANT_AUTHORIZATION_CODE,
  GRANT_CLIENT_CREDENTIALS,
  GRANT_PASSWORD,
  GRANT_REFRESH_TOKEN,
  type GrantDependencies,
  type GrantSeams,
  type GrantTtlConfig,
  type IssueAuthCodeParams,
  type IssuedTokens,
  PasswordGrant,
  type PasswordParams,
  RefreshTokenGrant,
  type RefreshTokenParams,
} from './grants'
export {
  OAUTH_ERROR_STATUS,
  OAuthError,
  type OAuthErrorBody,
  type OAuthErrorCode,
  resolveScopes,
  type ScopeDefinition,
  ScopeRegistry,
  WILDCARD_SCOPE,
} from './scopes'
export {
  AuthorizationServer,
  type AuthorizationServerConfig,
  type CompleteAuthorizationParams,
  handleTokenRequest,
  oauthErrorResponse,
  ResourceServer,
  type ResourceServerConfig,
  type TokenEndpointRequest,
  type TokenEndpointResponse,
  type ValidatedAuthorizationRequest,
} from './server'
export {
  AccessToken,
  type AccessTokenAttributes,
  ArrayAuthCodeStore,
  ArrayRefreshTokenStore,
  ArrayTokenStore,
  AuthCode,
  type AuthCodeAttributes,
  type AuthCodeStore,
  findAccessToken,
  findAuthCode,
  findRefreshToken,
  formatTokenValue,
  generateTokenSecret,
  hashTokenSecret,
  parseTokenValue,
  RefreshToken,
  type RefreshTokenAttributes,
  type RefreshTokenStore,
  type TokenStore,
} from './tokens'

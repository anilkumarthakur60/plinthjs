/**
 * @plinthjs/api-tokens - API token authentication.
 *
 * Stateless bearer-token auth with zero dependencies beyond `node:crypto` and `@plinthjs/support`.
 * Issue a token with {@link createToken} (the plaintext is returned ONCE; only its SHA-256 hash is
 * stored), persist it through a {@link TokenStore} ({@link ArrayTokenStore} ships in-memory), and
 * authenticate incoming bearer tokens with {@link TokenGuard}, which verifies the secret in
 * constant time and honours per-token {@link PersonalAccessToken.can | abilities} and expiry.
 *
 * TOKEN SCHEME: plaintext = `${id}|${secret}`; the stored hash is `sha256(secret)` in hex - the
 * secret being only the part AFTER the `|`.
 */

/** The Plinth version this build of `api-tokens` ships with. */
export const VERSION = '0.1.0'

export {
  type CreateTokenOptions,
  type CreateTokenSeams,
  createToken,
  hashSecret,
  issueToken,
  type NewAccessToken,
  parseToken,
  TOKEN_SEPARATOR,
} from './factory'
export { DatabaseTokenStore, type TokenStoreDatabase } from './database-store'
export { TokenGuard, hashesMatch } from './guard'
export {
  type HasApiTokens,
  hasApiTokens,
  type HasApiTokensCreateOptions,
  type Tokenable,
} from './has-api-tokens'
export { ArrayTokenStore, findToken, type MaybePromise, type TokenStore } from './store'
export { PersonalAccessToken, type PersonalAccessTokenAttributes, WILDCARD_ABILITY } from './token'

/**
 * @plinthjs/oauth-client - an OAuth2 authorization-code client.
 *
 * Resolve a provider through the {@link OAuthClient} manager (`github`/`google`/`oauth2`, or your own
 * via `extend`), send the user to {@link AbstractProvider.redirect}, then exchange the returned code
 * for a {@link OAuthUser} with {@link AbstractProvider.user}. All HTTP runs through an injectable
 * `@plinthjs/http-client` {@link HttpClient} (faked in tests), and all randomness comes from `node:crypto`
 * - the package is otherwise dependency-free.
 */

/** The Plinth version this build of `oauthClient` ships with. */
export const VERSION = '0.1.0'

export {
  AbstractProvider,
  type AuthorizationRequest,
  type CallbackInput,
  InvalidStateError,
  numberField,
  type PkcePair,
  type ProviderConfig,
  stringField,
  type TokenRequestFormat,
  type TokenResponse,
} from './provider'
export {
  type DriverConfig,
  type DriverFactory,
  OAuthClient,
  type OAuthClientOptions,
} from './manager'
export { type DriverCredentials, GithubProvider, GoogleProvider } from './providers'
export { OAuthUser, type OAuthUserAttributes, type OAuthUserToken } from './user'

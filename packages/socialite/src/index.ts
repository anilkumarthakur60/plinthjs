/**
 * @plinthjs/socialite — an OAuth2 authorization-code client, the Laravel Socialite equivalent.
 *
 * Resolve a provider through the {@link Socialite} manager (`github`/`google`/`oauth2`, or your own
 * via `extend`), send the user to {@link AbstractProvider.redirect}, then exchange the returned code
 * for a {@link SocialiteUser} with {@link AbstractProvider.user}. All HTTP runs through an injectable
 * `@plinthjs/http-client` {@link HttpClient} (faked in tests), and all randomness comes from `node:crypto`
 * — the package is otherwise dependency-free.
 */

/** The Plinth version this build of `socialite` ships with. */
export const VERSION = '0.1.0'

export {
  AbstractProvider,
  numberField,
  type PkcePair,
  type ProviderConfig,
  stringField,
  type TokenRequestFormat,
  type TokenResponse,
} from './provider'
export { type DriverConfig, type DriverFactory, Socialite, type SocialiteOptions } from './manager'
export { type DriverCredentials, GithubProvider, GoogleProvider } from './providers'
export { SocialiteUser, type SocialiteUserAttributes, type SocialiteUserToken } from './user'

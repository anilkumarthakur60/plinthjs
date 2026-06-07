/**
 * @mason/core — the kernel: service container, configuration, service providers, the
 * application, and facades. Depends only on `@mason/support`.
 */

export const VERSION = '0.1.0'

export { APP, Application, type ApplicationOptions, type BootCallback, CONFIG } from './application'

export {
  type CachedConfig,
  Config,
  type ConfigOptions,
  type EnvSource,
  env,
  parseDotenv,
} from './config'
export {
  BindingResolutionError,
  Container,
  type ContextualGive,
  type ContextualImpl,
  type ContextualNeeds,
  type ExtendCallback,
  type Factory,
  type Identifier,
  identifierName,
  type Newable,
  type ResolvingCallback,
} from './container'
export { Context } from './context'
export { createFacade, Facade } from './facade'
export { ServiceProvider, type ServiceProviderClass } from './provider'

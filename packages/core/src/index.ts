/**
 * @mason/core — the kernel: service container, configuration, service providers, the
 * application, and facades. Depends only on `@mason/support`.
 */

export const VERSION = '0.1.0'

export { APP, Application, type ApplicationOptions, CONFIG } from './application'

export { Config, type EnvSource, env, parseDotenv } from './config'
export {
  BindingResolutionError,
  Container,
  type ContextualGive,
  type ContextualImpl,
  type ContextualNeeds,
  type Factory,
  type Identifier,
  identifierName,
  type Newable,
} from './container'
export { Context } from './context'
export { createFacade, Facade } from './facade'
export { ServiceProvider, type ServiceProviderClass } from './provider'

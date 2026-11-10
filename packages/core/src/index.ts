/**
 * @plinthjs/core — the kernel: service container, configuration, service providers, the
 * application, and facades. Depends only on `@plinthjs/support`.
 */

export {
  APP,
  Application,
  type ApplicationOptions,
  type BootCallback,
  CONFIG,
  type MaintenancePayload,
  type TerminatingCallback,
  VERSION,
} from './application'

export {
  type CachedConfig,
  Config,
  type ConfigOptions,
  type EnvSource,
  env,
  parseDotenv,
} from './config'
export {
  type BeforeResolvingCallback,
  BindingResolutionError,
  type Callable,
  type CallableClosure,
  type CallableMethod,
  Container,
  type ContextualGive,
  type ContextualImpl,
  type ContextualNeeds,
  type ExtendCallback,
  type Factory,
  type Identifier,
  identifierName,
  type Newable,
  type RebindingCallback,
  type ResolvingCallback,
} from './container'
export { Context } from './context'
export { createFacade, Facade } from './facade'
export { type PublishableEntry, ServiceProvider, type ServiceProviderClass } from './provider'

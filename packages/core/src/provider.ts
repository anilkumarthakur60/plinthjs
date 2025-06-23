/**
 * Service providers — the convention layer over the container (and, later, over Nest modules).
 * A provider registers bindings in {@link ServiceProvider.register} and performs post-registration
 * wiring in {@link ServiceProvider.boot}. Both may be async.
 */
import type { Application } from './application'

export abstract class ServiceProvider {
  constructor(protected readonly app: Application) {}

  /** Bind services into the container. Runs for every provider before any `boot()`. */
  register(): void | Promise<void> {}

  /** Wire things together once all providers have registered. */
  boot(): void | Promise<void> {}
}

export type ServiceProviderClass = new (app: Application) => ServiceProvider

/**
 * `AuthManager` — resolves named authentication guards, the Laravel `Illuminate\Auth\AuthManager` /
 * `Auth` facade equivalent. Guards are registered as factories (so request-scoped guards are built
 * fresh each time) and resolved by name, falling back to the configured default. Factories may
 * accept the current request, which {@link AuthManager.guard} forwards — the seam
 * {@link AuthManager.viaRequest} uses to register closure-driven {@link RequestGuard} drivers.
 */
import { RequestGuard } from './guards'

import type { Guard, UserProvider } from './contracts'
import type { RequestUserResolver } from './guards'
import type { Request } from '@plinthjs/http'

/**
 * Builds a guard on demand. Request-scoped guards capture per-request state in the closure, or read
 * the request {@link AuthManager.guard} forwards (factories registered before this parameter
 * existed simply ignore it).
 */
export type GuardFactory = (request?: Request) => Guard

export class AuthManager {
  private readonly guards = new Map<string, GuardFactory>()

  constructor(private defaultGuard = 'web') {}

  /** Register a guard factory under `name`. The `Auth::extend()` equivalent. */
  extend(name: string, factory: GuardFactory): this {
    this.guards.set(name, factory)
    return this
  }

  /**
   * Register a closure-driven guard under `name` — the `Auth::viaRequest()` equivalent. The
   * callback receives the request (and `provider`, when given) and returns the authenticated user
   * or `null`; the manager builds a {@link RequestGuard} around it on every resolve.
   */
  viaRequest(name: string, callback: RequestUserResolver, provider?: UserProvider): this {
    return this.extend(name, (request?: Request) => new RequestGuard(callback, request, provider))
  }

  /**
   * Resolve a guard by name (or the default), forwarding `request` to the factory so
   * request-scoped guards (e.g. {@link AuthManager.viaRequest}) can read it. Throws if the guard is
   * not registered.
   */
  guard(name?: string, request?: Request): Guard {
    const resolved = name ?? this.defaultGuard
    const factory = this.guards.get(resolved)
    if (factory === undefined) {
      throw new Error(`Auth guard [${resolved}] is not defined.`)
    }
    return factory(request)
  }

  /** Change the default guard name. The `Auth::shouldUse()` equivalent. */
  setDefaultGuard(name: string): this {
    this.defaultGuard = name
    return this
  }

  /** The current default guard name. */
  getDefaultGuard(): string {
    return this.defaultGuard
  }
}

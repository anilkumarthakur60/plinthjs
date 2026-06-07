/**
 * `AuthManager` — resolves named authentication guards, the Laravel `Illuminate\Auth\AuthManager` /
 * `Auth` facade equivalent. Guards are registered as factories (so request-scoped guards are built
 * fresh each time) and resolved by name, falling back to the configured default.
 */
import type { Guard } from './contracts'

/** Builds a guard on demand. Request-scoped guards capture per-request state in the closure. */
export type GuardFactory = () => Guard

export class AuthManager {
  private readonly guards = new Map<string, GuardFactory>()

  constructor(private defaultGuard = 'web') {}

  /** Register a guard factory under `name`. The `Auth::extend()` equivalent. */
  extend(name: string, factory: GuardFactory): this {
    this.guards.set(name, factory)
    return this
  }

  /** Resolve a guard by name (or the default). Throws if it is not registered. */
  guard(name?: string): Guard {
    const resolved = name ?? this.defaultGuard
    const factory = this.guards.get(resolved)
    if (factory === undefined) {
      throw new Error(`Auth guard [${resolved}] is not defined.`)
    }
    return factory()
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

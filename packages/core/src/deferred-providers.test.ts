import { describe, expect, it } from 'vitest'

import { Application } from './application'
import { ServiceProvider } from './provider'

describe('deferred providers', () => {
  it('does not register a deferred provider until its provided abstract is resolved', async () => {
    const events: string[] = []
    class DeferredSvc extends ServiceProvider {
      protected override deferred = true
      override provides(): (string | symbol)[] {
        return ['svc']
      }
      override register(): void {
        events.push('register')
        this.app.singleton('svc', () => ({ value: 42 }))
      }
    }

    const app = new Application()
    await app.bootstrapWith([DeferredSvc])

    // Not registered eagerly, and not present among the booted providers.
    expect(events).toEqual([])
    expect(app.isDeferredService('svc')).toBe(true)
    expect(app.bound('svc')).toBe(false)
    expect(app.getProviders()).toHaveLength(0)

    // Resolving the provided abstract triggers lazy registration, then resolves.
    const svc = app.make<{ value: number }>('svc')
    expect(events).toEqual(['register'])
    expect(svc.value).toBe(42)
    expect(app.bound('svc')).toBe(true)
    expect(app.getProviders()).toHaveLength(1)
    // The abstract is no longer pending once loaded.
    expect(app.isDeferredService('svc')).toBe(false)
  })

  it('registers a deferred provider only once across repeated resolutions', async () => {
    let registers = 0
    class CountingDeferred extends ServiceProvider {
      protected override deferred = true
      override provides(): (string | symbol)[] {
        return ['counter']
      }
      override register(): void {
        registers++
        this.app.singleton('counter', () => ({ n: registers }))
      }
    }

    const app = new Application()
    await app.bootstrapWith([CountingDeferred])

    app.make('counter')
    app.make('counter')
    app.make('counter')

    expect(registers).toBe(1)
    expect(app.getProviders()).toHaveLength(1)
  })

  it('boots a deferred provider when the app has already booted', async () => {
    const events: string[] = []
    class BootingDeferred extends ServiceProvider {
      protected override deferred = true
      override provides(): (string | symbol)[] {
        return ['late']
      }
      override register(): void {
        events.push('register')
        this.app.bind('late', () => ({ ok: true }))
      }
      override boot(): void {
        events.push('boot')
      }
    }

    const app = new Application()
    await app.bootstrapWith([BootingDeferred])
    expect(app.isBooted()).toBe(true)
    expect(events).toEqual([])

    app.make('late')
    // Registered then immediately booted because the app was already booted.
    expect(events).toEqual(['register', 'boot'])
  })

  it('supports a single deferred provider that provides multiple abstracts', async () => {
    let registers = 0
    class MultiDeferred extends ServiceProvider {
      protected override deferred = true
      override provides(): (string | symbol)[] {
        return ['alpha', 'beta']
      }
      override register(): void {
        registers++
        this.app.bind('alpha', () => 'A')
        this.app.bind('beta', () => 'B')
      }
    }

    const app = new Application()
    await app.bootstrapWith([MultiDeferred])
    expect(app.isDeferredService('alpha')).toBe(true)
    expect(app.isDeferredService('beta')).toBe(true)

    // Resolving one abstract registers the provider and clears *both* deferred entries.
    expect(app.make<string>('alpha')).toBe('A')
    expect(registers).toBe(1)
    expect(app.isDeferredService('beta')).toBe(false)
    // Resolving the second abstract does not register again.
    expect(app.make<string>('beta')).toBe('B')
    expect(registers).toBe(1)
  })

  it('isDeferred defaults to false and an overridden isDeferred() opts in', () => {
    const app = new Application()
    class Eager extends ServiceProvider {}
    class DynamicallyDeferred extends ServiceProvider {
      override isDeferred(): boolean {
        return true
      }
      override provides(): (string | symbol)[] {
        return ['dyn']
      }
    }

    expect(new Eager(app).isDeferred()).toBe(false)
    expect(new Eager(app).provides()).toEqual([])
    expect(new DynamicallyDeferred(app).isDeferred()).toBe(true)
  })

  it('registers eager (non-deferred) providers exactly as before', async () => {
    const order: string[] = []
    class EagerA extends ServiceProvider {
      override register(): void {
        order.push('A.register')
      }
      override boot(): void {
        order.push('A.boot')
      }
    }
    class EagerB extends ServiceProvider {
      override register(): void {
        order.push('B.register')
      }
      override boot(): void {
        order.push('B.boot')
      }
    }

    const app = new Application()
    await app.bootstrapWith([EagerA, EagerB])

    expect(order).toEqual(['A.register', 'B.register', 'A.boot', 'B.boot'])
    expect(app.getProviders()).toHaveLength(2)
  })

  it('registerDeferredProvider registers and clears the deferred abstract, awaiting async work', async () => {
    const events: string[] = []
    class AsyncDeferred extends ServiceProvider {
      protected override deferred = true
      override provides(): (string | symbol)[] {
        return ['async-svc']
      }
      override async register(): Promise<void> {
        await Promise.resolve()
        events.push('register')
        this.app.singleton('async-svc', () => ({ ready: true }))
      }
    }

    const app = new Application()
    const provider = new AsyncDeferred(app)
    await app.registerDeferredProvider(provider)

    expect(events).toEqual(['register'])
    expect(app.isDeferredService('async-svc')).toBe(false)
    expect(app.make<{ ready: boolean }>('async-svc').ready).toBe(true)
  })
})

describe('deferred providers: class tokens and async register', () => {
  class Mailer {
    sent = 0
  }

  it('lazy-registers a provider that provides a class token', async () => {
    class MailProvider extends ServiceProvider {
      protected override deferred = true
      override provides(): (typeof Mailer)[] {
        return [Mailer]
      }
      override register(): void {
        this.app.singleton(Mailer, () => new Mailer())
      }
    }
    const app = new Application()
    await app.bootstrapWith([MailProvider])
    expect(app.isDeferredService(Mailer)).toBe(true)
    expect(app.make(Mailer)).toBeInstanceOf(Mailer)
    expect(app.isDeferredService(Mailer)).toBe(false)
  })

  class AsyncProvider extends ServiceProvider {
    protected override deferred = true
    override provides(): string[] {
      return ['async-svc']
    }
    override async register(): Promise<void> {
      await Promise.resolve()
      this.app.singleton('async-svc', () => ({ ok: true }))
    }
  }

  it('throws a clear error when make() meets an async register()', async () => {
    const app = new Application()
    await app.bootstrapWith([AsyncProvider])
    expect(() => app.make('async-svc')).toThrow(/async register\(\).*makeAsync/)
  })

  it('makeAsync awaits an async deferred provider', async () => {
    const app = new Application()
    await app.bootstrapWith([AsyncProvider])
    await expect(app.makeAsync<{ ok: boolean }>('async-svc')).resolves.toEqual({ ok: true })
  })
})

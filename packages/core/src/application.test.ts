import { describe, expect, it } from 'vitest'

import { APP, Application, VERSION } from './application'
import { Config } from './config'
import { ServiceProvider } from './provider'

describe('Application', () => {
  it('exposes config and is resolvable from its own container', () => {
    const app = new Application({ config: { app: { name: 'Plinth' } } })
    expect(app.config.get('app.name')).toBe('Plinth')
    expect(app.make(APP)).toBe(app)
    expect(app.make(Application)).toBe(app)
    expect(app.make(Config)).toBe(app.config)
  })

  it('runs all register() before any boot()', async () => {
    const order: string[] = []

    class A extends ServiceProvider {
      override register() {
        order.push('A.register')
      }
      override boot() {
        order.push('A.boot')
      }
    }
    class B extends ServiceProvider {
      override register() {
        order.push('B.register')
      }
      override boot() {
        order.push('B.boot')
      }
    }

    const app = new Application()
    await app.bootstrapWith([A, B])

    expect(order).toEqual(['A.register', 'B.register', 'A.boot', 'B.boot'])
    expect(app.isBooted()).toBe(true)
    expect(app.getProviders()).toHaveLength(2)
  })

  it('awaits async register and boot', async () => {
    const events: string[] = []
    class AsyncProvider extends ServiceProvider {
      override async register() {
        await Promise.resolve()
        events.push('registered')
        this.app.singleton('svc', () => ({ ok: true }))
      }
      override async boot() {
        await Promise.resolve()
        events.push('booted')
      }
    }

    const app = new Application()
    await app.bootstrapWith([AsyncProvider])
    expect(events).toEqual(['registered', 'booted'])
    expect(app.make<{ ok: boolean }>('svc').ok).toBe(true)
  })

  it('boots a provider immediately when registered after boot', async () => {
    const events: string[] = []
    class Late extends ServiceProvider {
      override register() {
        events.push('register')
      }
      override boot() {
        events.push('boot')
      }
    }

    const app = new Application()
    await app.boot()
    await app.register(Late)
    expect(events).toEqual(['register', 'boot'])
  })

  it('boot is idempotent', async () => {
    let boots = 0
    class Once extends ServiceProvider {
      override boot() {
        boots++
      }
    }
    const app = new Application()
    await app.bootstrapWith([Once])
    await app.boot()
    expect(boots).toBe(1)
  })

  describe('booting / booted callbacks', () => {
    it('fires booting before, and booted after, the providers boot', async () => {
      const order: string[] = []
      class P extends ServiceProvider {
        override boot() {
          order.push('provider.boot')
        }
      }
      const app = new Application()
      await app.register(P)
      app.booting(() => order.push('booting'))
      app.booted(() => order.push('booted'))
      await app.boot()
      expect(order).toEqual(['booting', 'provider.boot', 'booted'])
    })

    it('passes the application to the callback', async () => {
      const app = new Application()
      let received: unknown
      app.booted((a) => {
        received = a
      })
      await app.boot()
      expect(received).toBe(app)
    })

    it('booted() fires immediately when the app has already booted', async () => {
      const app = new Application()
      await app.boot()
      let fired = false
      app.booted(() => {
        fired = true
      })
      expect(fired).toBe(true)
    })

    it('booting() does not fire on an already-booted app', async () => {
      const app = new Application()
      await app.boot()
      let fired = false
      app.booting(() => {
        fired = true
      })
      expect(fired).toBe(false)
    })
  })

  describe('environment helpers', () => {
    it('returns the current env from config when called with no args', () => {
      const app = new Application({ config: { app: { env: 'staging' } } })
      expect(app.environment()).toBe('staging')
    })

    it('returns whether the current env matches any of the given names', () => {
      const app = new Application({ config: { app: { env: 'local' } } })
      expect(app.environment('local')).toBe(true)
      expect(app.environment('production', 'staging')).toBe(false)
      expect(app.environment('production', 'local')).toBe(true)
    })

    it('isLocal / isProduction / runningUnitTests reflect the env', () => {
      const local = new Application({ config: { app: { env: 'local' } } })
      expect(local.isLocal()).toBe(true)
      expect(local.isProduction()).toBe(false)
      expect(local.runningUnitTests()).toBe(false)

      const prod = new Application({ config: { app: { env: 'production' } } })
      expect(prod.isProduction()).toBe(true)

      const testing = new Application({ config: { app: { env: 'testing' } } })
      expect(testing.runningUnitTests()).toBe(true)
    })

    it('falls back to APP_ENV, then production, when config is absent', () => {
      const prev = process.env['APP_ENV']
      try {
        process.env['APP_ENV'] = 'qa'
        expect(new Application().environment()).toBe('qa')
        delete process.env['APP_ENV']
        expect(new Application().environment()).toBe('production')
        expect(new Application().isProduction()).toBe(true)
      } finally {
        if (prev === undefined) delete process.env['APP_ENV']
        else process.env['APP_ENV'] = prev
      }
    })
  })
})

describe('Application.version', () => {
  it('returns the framework VERSION constant', () => {
    const app = new Application()
    expect(app.version()).toBe(VERSION)
    expect(app.version()).toBe('0.1.0')
  })
})

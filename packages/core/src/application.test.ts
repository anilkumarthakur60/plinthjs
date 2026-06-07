import { describe, expect, it } from 'vitest'

import { APP, Application } from './application'
import { Config } from './config'
import { ServiceProvider } from './provider'

describe('Application', () => {
  it('exposes config and is resolvable from its own container', () => {
    const app = new Application({ config: { app: { name: 'Mason' } } })
    expect(app.config.get('app.name')).toBe('Mason')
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
})

import { describe, expect, it } from 'vitest'

import { Application } from './application'
import { ServiceProvider } from './provider'

describe('asset publishing', () => {
  it('records publishable paths and groups, read back via the application accessors', async () => {
    class AssetProvider extends ServiceProvider {
      override register(): void {
        this.publishes({ '/pkg/config/app.php': '/app/config/app.php' }, 'config')
        this.publishes(
          {
            '/pkg/public/css': '/app/public/vendor/css',
            '/pkg/public/js': '/app/public/vendor/js',
          },
          ['public', 'assets'],
        )
      }
    }

    const app = new Application()
    await app.register(AssetProvider)

    // Groups are recorded in declaration order, de-duplicated.
    expect(app.publishableGroups()).toEqual(['config', 'public', 'assets'])

    // All entries across the provider, regardless of group.
    const all = app.publishablePaths(AssetProvider)
    expect(all).toHaveLength(3)
    expect(all).toContainEqual({ from: '/pkg/config/app.php', to: '/app/config/app.php' })
    expect(all).toContainEqual({ from: '/pkg/public/js', to: '/app/public/vendor/js' })

    // Narrowing by group returns only that group's entries.
    expect(app.publishablePaths(AssetProvider, 'config')).toEqual([
      { from: '/pkg/config/app.php', to: '/app/config/app.php' },
    ])
    const publicEntries = app.publishablePaths(AssetProvider, 'public')
    expect(publicEntries).toHaveLength(2)
    expect(publicEntries).toContainEqual({ from: '/pkg/public/css', to: '/app/public/vendor/css' })
  })

  it('records paths with no group, queryable without a group filter', async () => {
    class UngroupedProvider extends ServiceProvider {
      override register(): void {
        this.publishes({ '/pkg/migrations': '/app/database/migrations' })
      }
    }

    const app = new Application()
    await app.register(UngroupedProvider)

    expect(app.publishableGroups()).toEqual([])
    expect(app.publishablePaths()).toContainEqual({
      from: '/pkg/migrations',
      to: '/app/database/migrations',
    })
    // No group was tagged, so a group-narrowed query yields nothing.
    expect(app.publishablePaths(UngroupedProvider, 'config')).toEqual([])
  })

  it('aggregates publishable paths across multiple providers', async () => {
    class First extends ServiceProvider {
      override register(): void {
        this.publishes({ '/a/from': '/a/to' }, 'shared')
      }
    }
    class Second extends ServiceProvider {
      override register(): void {
        this.publishes({ '/b/from': '/b/to' }, 'shared')
      }
    }

    const app = new Application()
    await app.register(First)
    await app.register(Second)

    expect(app.publishableGroups()).toEqual(['shared'])
    expect(app.publishablePaths()).toHaveLength(2)
    expect(app.publishablePaths(First)).toEqual([{ from: '/a/from', to: '/a/to' }])
    expect(app.publishablePaths(Second)).toEqual([{ from: '/b/from', to: '/b/to' }])
    // The shared group spans both providers.
    expect(app.publishablePaths(undefined, 'shared')).toHaveLength(2)
  })

  it('publishes() is chainable and returns the provider', () => {
    const app = new Application()
    class Chainable extends ServiceProvider {}
    const provider = new Chainable(app)
    expect(provider.publishes({ '/x': '/y' })).toBe(provider)
  })
})

describe('mergeConfigFrom', () => {
  it('merges defaults into a key without overriding existing values', () => {
    const app = new Application({ config: { mail: { driver: 'smtp', host: 'mail.test' } } })
    class MailProvider extends ServiceProvider {
      override register(): void {
        this.mergeConfigFrom({ driver: 'log', host: 'localhost', port: 2525 }, 'mail')
      }
    }
    void app.register(MailProvider)

    // Existing scalar values win; missing keys are filled from the defaults.
    expect(app.config.get('mail.driver')).toBe('smtp')
    expect(app.config.get('mail.host')).toBe('mail.test')
    expect(app.config.get('mail.port')).toBe(2525)
  })

  it('deep-merges nested objects, keeping existing nested values', () => {
    const app = new Application({
      config: { services: { mailer: { key: 'EXISTING' } } },
    })
    class ServicesProvider extends ServiceProvider {
      override register(): void {
        this.mergeConfigFrom(
          { mailer: { key: 'DEFAULT', secret: 'DEF_SECRET' }, search: { driver: 'null' } },
          'services',
        )
      }
    }
    void app.register(ServicesProvider)

    expect(app.config.get('services.mailer.key')).toBe('EXISTING')
    expect(app.config.get('services.mailer.secret')).toBe('DEF_SECRET')
    expect(app.config.get('services.search.driver')).toBe('null')
  })

  it('seeds the whole key when it is absent', () => {
    const app = new Application()
    class FreshProvider extends ServiceProvider {
      override register(): void {
        this.mergeConfigFrom({ ttl: 60, store: 'array' }, 'cache')
      }
    }
    void app.register(FreshProvider)

    expect(app.config.get('cache.ttl')).toBe(60)
    expect(app.config.get('cache.store')).toBe('array')
  })
})

import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { Application } from './application'

describe('Application terminable lifecycle', () => {
  it('runs terminating callbacks in registration order', async () => {
    const order: string[] = []
    const app = new Application()
    app.terminating(() => {
      order.push('a')
    })
    app.terminating(() => {
      order.push('b')
    })
    await app.terminate()
    expect(order).toEqual(['a', 'b'])
  })

  it('awaits async terminating callbacks and passes the application', async () => {
    const seen: unknown[] = []
    const app = new Application()
    app.terminating(async (a) => {
      await Promise.resolve()
      seen.push(a)
    })
    app.terminating((a) => {
      seen.push(a)
    })
    await app.terminate()
    expect(seen).toEqual([app, app])
  })
})

describe('Application.runningInConsole()', () => {
  it('honors the constructor option seam', () => {
    expect(new Application({ runningInConsole: true }).runningInConsole()).toBe(true)
    expect(new Application({ runningInConsole: false }).runningInConsole()).toBe(false)
  })

  it('defaults to false (process.argv cannot tell console from web)', () => {
    expect(new Application().runningInConsole()).toBe(false)
  })

  it('is settable and resettable to the default', () => {
    const app = new Application()
    app.setRunningInConsole(false)
    expect(app.runningInConsole()).toBe(false)
    app.setRunningInConsole(true)
    expect(app.runningInConsole()).toBe(true)
    app.setRunningInConsole(undefined)
    expect(app.runningInConsole()).toBe(false)
  })
})

describe('Application maintenance mode', () => {
  it('down / up toggle isDownForMaintenance', () => {
    const app = new Application()
    expect(app.isDownForMaintenance()).toBe(false)
    app.down()
    expect(app.isDownForMaintenance()).toBe(true)
    app.up()
    expect(app.isDownForMaintenance()).toBe(false)
  })

  it('records and clears the maintenance payload', () => {
    const app = new Application()
    app.down({ message: 'Upgrading', retryAfter: 60 })
    expect(app.maintenanceData()).toEqual({ message: 'Upgrading', retryAfter: 60 })
    app.up()
    expect(app.maintenanceData()).toBeUndefined()
  })
})

describe('Application path helpers', () => {
  const base = '/srv/app'

  it('joins segments onto the configured base path', () => {
    const app = new Application({ basePath: base })
    expect(app.path()).toBe(base)
    expect(app.path('app', 'Models')).toBe(path.join(base, 'app', 'Models'))
  })

  it('derives the conventional sub-directories', () => {
    const app = new Application({ basePath: base })
    expect(app.configPath()).toBe(path.join(base, 'config'))
    expect(app.configPath('app.php')).toBe(path.join(base, 'config', 'app.php'))
    expect(app.storagePath('logs')).toBe(path.join(base, 'storage', 'logs'))
    expect(app.databasePath('migrations')).toBe(path.join(base, 'database', 'migrations'))
    expect(app.publicPath('css')).toBe(path.join(base, 'public', 'css'))
    expect(app.bootstrapPath('cache')).toBe(path.join(base, 'bootstrap', 'cache'))
    expect(app.resourcePath('views')).toBe(path.join(base, 'resources', 'views'))
  })

  it('falls back to process.cwd() when no base path is configured', () => {
    const app = new Application()
    expect(app.path()).toBe(process.cwd())
    expect(app.configPath()).toBe(path.join(process.cwd(), 'config'))
  })

  it('preserves the existing readonly basePath property', () => {
    expect(new Application({ basePath: base }).basePath).toBe(base)
    expect(new Application().basePath).toBeUndefined()
  })
})

describe('Application srcPath', () => {
  it('resolves config, database and bootstrap under srcPath but storage/public/resources under base', () => {
    const app = new Application({ basePath: '/app', srcPath: 'src' })
    expect(app.configPath('app.ts')).toBe(path.join('/app', 'src', 'config', 'app.ts'))
    expect(app.databasePath()).toBe(path.join('/app', 'src', 'database'))
    expect(app.bootstrapPath()).toBe(path.join('/app', 'src', 'bootstrap'))
    expect(app.storagePath()).toBe(path.join('/app', 'storage'))
    expect(app.publicPath()).toBe(path.join('/app', 'public'))
    expect(app.resourcePath()).toBe(path.join('/app', 'resources'))
  })
})

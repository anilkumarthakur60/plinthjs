import { describe, expect, it } from 'vitest'

import { assertValidName, scaffold, ScaffoldError } from './scaffold.js'
import { VERSION } from './version.js'

import type { FsSeam } from './scaffold.js'

/** An in-memory {@link FsSeam} recording created dirs + written files, for assertions. */
class MemoryFs implements FsSeam {
  readonly dirs = new Set<string>()
  readonly files = new Map<string, string>()
  /** Paths that should report as already-existing non-empty directories. */
  readonly nonEmpty = new Set<string>()

  mkdir(dir: string): void {
    this.dirs.add(dir)
  }

  writeFile(path: string, contents: string): void {
    this.files.set(path, contents)
  }

  isNonEmptyDir(path: string): boolean {
    return this.nonEmpty.has(path)
  }
}

/** Collect the values of every written file into one string for placeholder scanning. */
function allContents(fs: MemoryFs): string {
  return [...fs.files.values()].join('\n')
}

describe('scaffold', () => {
  it('writes the web stack with the layout under src/ and no leftover placeholders', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'my-blog', stack: 'web', targetDir: '/out', fs })

    expect(written).toContain('src/server.ts')
    expect(written).toContain('src/console.ts')
    expect(written).not.toContain('plinth')
    expect(written).toContain('src/bootstrap/app.ts')
    expect(written).toContain('src/controllers/controller.ts')
    expect(written).toContain('src/controllers/home-controller.ts')
    expect(written).toContain('src/providers/app-service-provider.ts')
    expect(written).toContain('src/providers/mail-service-provider.ts')
    expect(written).toContain('src/providers/cache-service-provider.ts')
    expect(written).toContain('src/config/redis.ts')
    expect(written).toContain('src/database/migrations/0001_01_01_000000_create_users_table.ts')
    expect(written).toContain('src/resources/views/welcome.html')
    expect(written).toContain('storage/logs/.gitignore')
    expect(written).toContain('public/robots.txt')
    expect(written).toContain('tests/feature/example.test.ts')
    expect(written).toContain('tests/unit/example.test.ts')

    // A ready-to-run .env is generated with a fresh base64 APP_KEY (no manual app key).
    expect(written).toContain('.env')
    const env = fs.files.get('/out/.env') ?? ''
    expect(env).toMatch(/^APP_KEY=base64:[A-Za-z0-9+/]+=*$/m)
    expect(env).not.toContain('change-me-to-a-random-secret')

    // package.json carries the name and the published @plinthjs range (not workspace).
    const pkg = JSON.parse(fs.files.get('/out/package.json') ?? '{}') as {
      name: string
      dependencies: Record<string, string>
    }
    expect(pkg.name).toBe('my-blog')
    expect(pkg.dependencies['@plinthjs/view']).toBe(`^${VERSION}`)
    expect(pkg.dependencies['@plinthjs/database']).toBe(`^${VERSION}`)

    // No template placeholders survive anywhere.
    expect(allContents(fs)).not.toContain('{{name}}')
    expect(allContents(fs)).not.toContain('{{plinthVersion}}')
  })

  it('scaffolds the plinth stack with the auth + landing + dashboard starter', () => {
    const fs = new MemoryFs()
    const written = scaffold({
      name: 'my-blog',
      stack: 'web',
      frontend: 'html',
      targetDir: '/out',
      fs,
    })

    // Auth wiring: provider, database user provider, middleware, and the auth controllers.
    expect(written).toContain('src/providers/auth-service-provider.ts')
    expect(written).toContain('src/auth/database-user-provider.ts')
    expect(written).toContain('src/middleware/authenticate.ts')
    expect(written).toContain('src/middleware/redirect-if-authenticated.ts')
    expect(written).toContain('src/middleware/share-current-user.ts')
    expect(written).toContain('src/controllers/auth/registered-user-controller.ts')
    expect(written).toContain('src/controllers/auth/authenticated-session-controller.ts')
    expect(written).toContain('src/controllers/dashboard-controller.ts')
    expect(written).toContain('src/support/view.ts')
    expect(written).toContain('src/support/container.ts')

    // Views: a shared layout, the landing page, the auth forms, and the dashboard.
    expect(written).toContain('src/resources/views/layouts/app.html')
    expect(written).toContain('src/resources/views/welcome.html')
    expect(written).toContain('src/resources/views/auth/login.html')
    expect(written).toContain('src/resources/views/auth/register.html')
    expect(written).toContain('src/resources/views/dashboard.html')

    // The auth provider is registered in bootstrap/providers.ts.
    expect(fs.files.get('/out/src/bootstrap/providers.ts')).toContain('AuthServiceProvider')
    expect(fs.files.get('/out/src/bootstrap/providers.ts')).toContain('MailServiceProvider')
    expect(fs.files.get('/out/src/bootstrap/providers.ts')).toContain('CacheServiceProvider')
    expect(JSON.parse(fs.files.get('/out/package.json') ?? '{}').dependencies).toMatchObject({
      '@plinthjs/mail': expect.any(String),
      '@plinthjs/cache': expect.any(String),
      '@plinthjs/redis': expect.any(String),
    })

    // The migration adds the usual auth columns.
    const migration =
      fs.files.get('/out/src/database/migrations/0001_01_01_000000_create_users_table.ts') ?? ''
    expect(migration).toContain('remember_token')
    expect(migration).toContain('email_verified_at')

    // The auth packages are wired into package.json.
    const pkg = JSON.parse(fs.files.get('/out/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@plinthjs/auth']).toBe(`^${VERSION}`)
    expect(pkg.dependencies['@plinthjs/session']).toBe(`^${VERSION}`)
    expect(pkg.dependencies['@plinthjs/encryption']).toBe(`^${VERSION}`)
    expect(pkg.dependencies['@plinthjs/validation']).toBe(`^${VERSION}`)
  })

  it('scaffolds the full conventional config tree and a MySQL driver (SQLite stays the default)', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'shop', stack: 'web', targetDir: '/c', fs })

    // The default config set, as .ts modules.
    for (const name of [
      'app',
      'auth',
      'cache',
      'database',
      'filesystems',
      'hashing',
      'logging',
      'mail',
      'queue',
      'services',
      'session',
    ]) {
      expect(written).toContain(`src/config/${name}.ts`)
    }

    // A working mysql2-backed driver ships in the app; the framework stays dependency-free.
    expect(written).toContain('src/database/mysql-driver.ts')
    const driver = fs.files.get('/c/src/database/mysql-driver.ts') ?? ''
    expect(driver).toContain("requireModule('mysql2/promise')")
    expect(driver).toContain("readonly dialect = 'mysql'")

    // database.ts defaults to sqlite but configures mysql/mariadb/pgsql.
    const dbConfig = fs.files.get('/c/src/config/database.ts') ?? ''
    expect(dbConfig).toContain("env('DB_CONNECTION', 'sqlite')")
    expect(dbConfig).toContain("driver: 'mysql'")
    expect(dbConfig).toContain("driver: 'mariadb'")
    expect(dbConfig).toContain("driver: 'pgsql'")

    // mysql2 is declared so the MySQL path resolves once installed.
    const pkg = JSON.parse(fs.files.get('/c/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['mysql2']).toBeDefined()

    // The config tree is merged into bootstrap/app.ts.
    const bootstrap = fs.files.get('/c/src/bootstrap/app.ts') ?? ''
    expect(bootstrap).toContain('sessionConfig')
    expect(bootstrap).toContain('mailConfig')
  })

  it('ships the three default migrations (users, cache, jobs)', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'migrated', stack: 'web', targetDir: '/m', fs })

    expect(written).toContain('src/database/migrations/0001_01_01_000000_create_users_table.ts')
    expect(written).toContain('src/database/migrations/0001_01_01_000001_create_cache_table.ts')
    expect(written).toContain('src/database/migrations/0001_01_01_000002_create_jobs_table.ts')

    // The users migration also creates password_reset_tokens + sessions.
    const users =
      fs.files.get('/m/src/database/migrations/0001_01_01_000000_create_users_table.ts') ?? ''
    expect(users).toContain("schema.create('users'")
    expect(users).toContain("schema.create('password_reset_tokens'")
    expect(users).toContain("schema.create('sessions'")
    expect(users).toContain("table.string('email').primary()")
    expect(users).toContain("table.foreignId('user_id').nullable()")
    expect(users).toContain("table.integer('last_activity')")
    expect(users).toContain("schema.dropIfExists('sessions')")

    // cache (locks live in the same table).
    const cache =
      fs.files.get('/m/src/database/migrations/0001_01_01_000001_create_cache_table.ts') ?? ''
    expect(cache).toContain("schema.create('cache'")
    expect(cache).toContain("table.string('cache_key').primary()")
    expect(cache).toContain("table.bigInteger('expires_at').nullable()")
    expect(cache).toContain("schema.dropIfExists('cache')")

    // jobs + job_batches + failed_jobs.
    const jobs =
      fs.files.get('/m/src/database/migrations/0001_01_01_000002_create_jobs_table.ts') ?? ''
    expect(jobs).toContain("schema.create('jobs'")
    expect(jobs).toContain("schema.create('job_batches'")
    expect(jobs).toContain("schema.create('failed_jobs'")
    expect(jobs).toContain("table.string('uuid').unique()")
    expect(jobs).toContain("table.integer('reserved_at').unsigned().nullable()")
    expect(jobs).toContain("schema.dropIfExists('failed_jobs')")

    // Only the HTML starter has the /jobs page, but every starter keeps the history it shows.
    expect(written).toContain('src/controllers/jobs-controller.ts')
    expect(written.filter((file) => file === 'src/config/queue.ts')).toHaveLength(1)
    expect(fs.files.get('/m/src/config/queue.ts')).toContain('JOBS_ADMINS')

    // The api stack carries the same shared migrations.
    const apiFs = new MemoryFs()
    const apiWritten = scaffold({ name: 'migrated-api', stack: 'api', targetDir: '/ma', fs: apiFs })
    expect(apiWritten).toContain('src/database/migrations/0001_01_01_000001_create_cache_table.ts')
    expect(apiWritten).toContain('src/database/migrations/0001_01_01_000002_create_jobs_table.ts')
    expect(apiWritten).toContain(
      'src/database/migrations/0001_01_01_000003_create_job_runs_table.ts',
    )
    expect(apiWritten).not.toContain('src/controllers/jobs-controller.ts')
  })

  it('fills the skeleton gaps: env keys, app config, /up route, and public/storage files', () => {
    const fs = new MemoryFs()
    scaffold({ name: 'parity', stack: 'web', targetDir: '/p', fs })

    // .env.example carries the default key set.
    const dotenv = fs.files.get('/p/.env.example') ?? ''
    for (const line of [
      'LOG_STACK=single',
      'SESSION_ENCRYPT=false',
      'SESSION_PATH=/',
      'SESSION_DOMAIN=null',
      'FILESYSTEM_DISK=local',
      'QUEUE_CONNECTION=sync',
      'CACHE_STORE=file',
      'REDIS_HOST=127.0.0.1',
      'REDIS_PASSWORD=null',
      'REDIS_PORT=6379',
      'MAIL_ENCRYPTION=tls',
      'MAIL_HOST=127.0.0.1',
      'MAIL_PORT=2525',
      'MAIL_USERNAME=null',
      'MAIL_PASSWORD=null',
    ]) {
      expect(dotenv).toContain(line)
    }

    const appConfig = fs.files.get('/p/src/config/app.ts') ?? ''
    expect(appConfig).toContain("env('APP_PREVIOUS_KEYS', '')")

    // The /up health route on the web routes.
    const webRoutes = fs.files.get('/p/src/routes/web.ts') ?? ''
    expect(webRoutes).toContain("router.get('/up'")
    expect(webRoutes).toContain("Response.html('OK')")

    // public/robots.txt and the storage .gitignore tree (instead of .gitkeep).
    expect(fs.files.get('/p/public/robots.txt')).toBe('User-agent: *\nAllow: /\n')
    for (const dir of [
      'storage/app',
      'storage/framework/cache',
      'storage/framework/sessions',
      'storage/framework/views',
      'storage/logs',
    ]) {
      expect(fs.files.get(`/p/${dir}/.gitignore`)).toBe('*\n!.gitignore\n')
    }

    // .gitattributes is enriched (line endings, html diffs, lockfiles undiffed).
    const attributes = fs.files.get('/p/.gitattributes') ?? ''
    expect(attributes).toContain('* text=auto eol=lf')
    expect(attributes).toContain('*.html diff=html')
    expect(attributes).not.toContain('plinth')
    expect(attributes).toContain('pnpm-lock.yaml -diff')

    // The SPA web routes and the api routes expose /up too.
    const spaFs = new MemoryFs()
    scaffold({ name: 'parity-spa', stack: 'web', frontend: 'vue', targetDir: '/ps', fs: spaFs })
    expect(spaFs.files.get('/ps/src/routes/web.ts')).toContain("router.get('/up'")

    const apiFs = new MemoryFs()
    scaffold({ name: 'parity-api', stack: 'api', targetDir: '/pa', fs: apiFs })
    const apiRoutes = apiFs.files.get('/pa/src/routes/api.ts') ?? ''
    expect(apiRoutes).toContain("router.get('/up'")
    expect(apiRoutes).toContain("Response.json({ status: 'ok' })")
  })

  it('configures MySQL for the api stack too (shared core)', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'shop-api', stack: 'api', targetDir: '/ca', fs })
    expect(written).toContain('src/database/mysql-driver.ts')
    expect(written).toContain('src/config/cors.ts')
    const pkg = JSON.parse(fs.files.get('/ca/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['mysql2']).toBeDefined()
  })

  it('scaffolds the plinth console commands (shared across stacks)', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'cli', stack: 'web', targetDir: '/cli', fs })

    expect(written).toContain('src/support/container.ts')
    expect(written).toContain('src/bootstrap/router.ts')
    // The framework's commands come from its packages; only the example lives in the app.
    expect(written.filter((file) => file.startsWith('src/commands/'))).toEqual([
      'src/commands/hello-command.ts',
    ])

    const routes = fs.files.get('/cli/src/routes/console.ts') ?? ''
    for (const group of [
      'appCommands',
      'generatorCommands',
      'databaseCommands',
      'httpCommands',
      'cacheCommands',
      'mailCommands',
      'queueCommands',
      'scheduleCommands',
      'replCommands',
      "loadCommands('src/commands')",
    ]) {
      expect(routes).toContain(group)
    }
    expect(written).toContain('src/routes/schedule.ts')
    const pkg = JSON.parse(fs.files.get('/cli/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@plinthjs/support']).toBe(`^${VERSION}`)

    // The api stack gets the api router builder instead of the web one.
    const apiFs = new MemoryFs()
    scaffold({ name: 'cli-api', stack: 'api', targetDir: '/cliapi', fs: apiFs })
    expect(apiFs.files.get('/cliapi/src/bootstrap/router.ts')).toContain('registerApiRoutes')
  })

  it('writes the api stack with a JSON controller and no view files', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'my-api', stack: 'api', targetDir: '/api', fs })

    expect(written).toContain('src/controllers/health-controller.ts')
    expect(written).toContain('src/routes/api.ts')
    // The API has no pages, only the layout of its emails.
    expect(written).toContain('src/resources/mail/layout.html')
    expect(written).not.toContain('src/resources/views/welcome.html')

    const controller = fs.files.get('/api/src/controllers/health-controller.ts') ?? ''
    expect(controller).toContain('Response.json')

    const pkg = JSON.parse(fs.files.get('/api/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@plinthjs/validation']).toBe(`^${VERSION}`)
    expect(pkg.dependencies['@plinthjs/view']).toBe(`^${VERSION}`)
    expect(allContents(fs)).not.toContain('{{name}}')
  })

  it('defaults the web stack to the plinth frontend (server-rendered views)', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'srv', stack: 'web', targetDir: '/s', fs })
    expect(written).toContain('src/resources/views/welcome.html')
    expect(written).not.toContain('vite.config.ts')
  })

  it('writes the React frontend with Vite + React wiring', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'rapp', stack: 'web', frontend: 'react', targetDir: '/r', fs })

    expect(written).toContain('vite.config.ts')
    expect(written).toContain('src/resources/js/app.tsx')
    expect(written).not.toContain('src/resources/views/welcome.html')

    const pkg = JSON.parse(fs.files.get('/r/package.json') ?? '{}') as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    expect(pkg.dependencies['react']).toBeDefined()
    expect(pkg.dependencies['@plinthjs/vite']).toBe(`^${VERSION}`)
    expect(pkg.devDependencies['@vitejs/plugin-react']).toBeDefined()

    // The Vite build plugin is Plinth's own, not a third-party plugin.
    expect(pkg.devDependencies['@plinthjs/vite-plugin']).toBe(`^${VERSION}`)
    expect(pkg.devDependencies['example-vite-plugin']).toBeUndefined()
    const viteConfig = fs.files.get('/r/vite.config.ts') ?? ''
    expect(viteConfig).toContain("import plinth from '@plinthjs/vite-plugin'")
    expect(viteConfig).not.toContain('example-vite-plugin')

    // The React controller emits the Fast Refresh preamble; the Vue one does not.
    const controller = fs.files.get('/r/src/controllers/home-controller.ts') ?? ''
    expect(controller).toContain('reactRefresh')
    expect(allContents(fs)).not.toContain('{{name}}')
  })

  it('writes the Vue frontend with Vite + Vue wiring', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'vapp', stack: 'web', frontend: 'vue', targetDir: '/v', fs })

    expect(written).toContain('vite.config.ts')
    expect(written).toContain('src/resources/js/app.ts')
    expect(written).toContain('src/resources/js/App.vue')
    expect(written).not.toContain('src/resources/views/welcome.html')

    const pkg = JSON.parse(fs.files.get('/v/package.json') ?? '{}') as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    expect(pkg.dependencies['vue']).toBeDefined()
    expect(pkg.devDependencies['@vitejs/plugin-vue']).toBeDefined()
    // The project name is substituted; only the Vue {{ message }} interpolation remains.
    expect(allContents(fs)).not.toContain('{{name}}')
  })

  it('ignores the frontend for the api stack', () => {
    const fs = new MemoryFs()
    const written = scaffold({
      name: 'api2',
      stack: 'api',
      frontend: 'react',
      targetDir: '/a2',
      fs,
    })
    expect(written).toContain('src/controllers/health-controller.ts')
    expect(written).not.toContain('vite.config.ts')
  })

  it('approves the esbuild install script for pnpm, except in a linked app', () => {
    const fs = new MemoryFs()
    scaffold({ name: 'app', stack: 'api', targetDir: '/a', fs })
    expect(fs.files.get('/a/pnpm-workspace.yaml')).toContain('allowBuilds:\n  esbuild: true')
    const linked = scaffold({ name: 'app', stack: 'api', targetDir: '/b', fs, link: true })
    expect(linked).not.toContain('pnpm-workspace.yaml')
  })

  it('emits workspace:* ranges when link is set', () => {
    const fs = new MemoryFs()
    scaffold({ name: 'linked', stack: 'web', targetDir: '/l', fs, link: true })

    const pkg = JSON.parse(fs.files.get('/l/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@plinthjs/core']).toBe('workspace:*')
    expect(pkg.dependencies['@plinthjs/http']).toBe('workspace:*')
  })

  it('throws a ScaffoldError when the target directory is non-empty', () => {
    const fs = new MemoryFs()
    fs.nonEmpty.add('/taken')
    expect(() => scaffold({ name: 'app', stack: 'web', targetDir: '/taken', fs })).toThrow(
      ScaffoldError,
    )
  })

  it('rejects invalid project names', () => {
    const fs = new MemoryFs()
    expect(() => scaffold({ name: '', stack: 'web', targetDir: '/x', fs })).toThrow(ScaffoldError)
    expect(() => scaffold({ name: 'Has Spaces', stack: 'web', targetDir: '/x', fs })).toThrow(
      ScaffoldError,
    )
  })
})

describe('the plinth command', () => {
  const stacks = [
    { label: 'web (html views)', stack: 'web', frontend: 'html' },
    { label: 'web (vue)', stack: 'web', frontend: 'vue' },
    { label: 'web (react)', stack: 'web', frontend: 'react' },
    { label: 'api', stack: 'api', frontend: undefined },
  ] as const

  for (const { label, stack, frontend } of stacks) {
    it(`${label}: depends on @plinthjs/cli, runs it as the plinth script, and writes no launcher file`, () => {
      const fs = new MemoryFs()
      const written =
        frontend === undefined
          ? scaffold({ name: 'cli-app', stack, targetDir: '/cli', fs })
          : scaffold({ name: 'cli-app', stack, frontend, targetDir: '/cli', fs })

      const pkg = JSON.parse(fs.files.get('/cli/package.json') ?? '{}') as {
        scripts?: Record<string, string>
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        engines?: Record<string, string>
      }
      expect(pkg.scripts?.['plinth']).toBe('plinth')
      expect(pkg.dependencies?.['@plinthjs/cli']).toBeDefined()
      // `start` and the console run the TypeScript sources through tsx, so a production-only
      // install (npm ci --omit=dev) must still have it.
      expect(pkg.scripts?.['start']).toContain('dist/server.js')
      expect(pkg.dependencies?.['tsx']).toBeDefined()
      expect(pkg.devDependencies?.['tsx']).toBeUndefined()
      expect(pkg.engines?.['node']).toBe('>=22.18')
      expect(written).not.toContain('plinth')
      expect(written).toContain('src/console.ts')
      expect(allContents(fs)).not.toContain('tsx plinth')
    })
  }
})

describe('generated app wiring', () => {
  for (const stack of ['web', 'api'] as const) {
    it(`${stack}: console reads the terminal, logger honours LOG_CHANNEL, bad drivers throw`, () => {
      const fs = new MemoryFs()
      scaffold({ name: 'wired', stack, targetDir: '/w', fs })
      const get = (p: string): string => fs.files.get(`/w/${p}`) ?? ''
      expect(get('src/console.ts')).toContain('new StdinInput()')
      expect(get('src/console.ts')).toContain('runningInConsole: true')
      expect(get('src/bootstrap/app.ts')).toContain("srcPath: 'src'")
      const provider = get('src/providers/app-service-provider.ts')
      expect(provider).toContain('handlersFromConfig')
      expect(provider).toContain('Unsupported database driver')
      expect(get('.env.example')).toContain('FILE PATH for sqlite')
      expect(get('src/bootstrap/env.ts')).toContain('loadDotenv')
    })
  }
})

describe('assertValidName', () => {
  it('accepts npm-style names', () => {
    expect(() => {
      assertValidName('my-app')
    }).not.toThrow()
    expect(() => {
      assertValidName('app123')
    }).not.toThrow()
  })

  it('rejects empty, upper-case, and dot/underscore-leading names', () => {
    expect(() => {
      assertValidName('')
    }).toThrow(ScaffoldError)
    expect(() => {
      assertValidName('MyApp')
    }).toThrow(ScaffoldError)
    expect(() => {
      assertValidName('.hidden')
    }).toThrow(ScaffoldError)
  })
})

describe('the project layout', () => {
  const layouts = [
    { label: 'web (html views)', options: { stack: 'web', frontend: 'html' } },
    { label: 'web (vue)', options: { stack: 'web', frontend: 'vue' } },
    { label: 'web (react)', options: { stack: 'web', frontend: 'react' } },
    { label: 'api', options: { stack: 'api' } },
  ] as const

  for (const { label, options } of layouts) {
    it(`${label}: all code is under src/, and public/ holds no code`, () => {
      const fs = new MemoryFs()
      const written = scaffold({ name: 'layout-app', targetDir: '/layout', fs, ...options })

      // The HTTP and console entries sit side by side under src/.
      expect(written).toContain('src/server.ts')
      expect(written).toContain('src/console.ts')
      // Nothing is left at the old locations.
      expect(written).not.toContain('public/index.ts')
      expect(written.some((file) => file.startsWith('resources/'))).toBe(false)
      // public/ is static files only.
      const publicCode = written.filter(
        (file) => file.startsWith('public/') && /\.(ts|tsx|js|jsx|vue)$/.test(file),
      )
      expect(publicCode).toEqual([])

      const pkg = JSON.parse(fs.files.get('/layout/package.json') ?? '{}') as {
        scripts?: Record<string, string>
      }
      expect(pkg.scripts?.['dev']).toBe('plinth app dev')
      expect(pkg.scripts?.['start']).toBe('node --enable-source-maps dist/server.js')
      expect(pkg.scripts?.['build']).toContain('src/server.ts')
    })
  }

  for (const { label, options } of layouts) {
    it(`${label}: every generated folder and file name is lowercase and kebab-case`, () => {
      const fs = new MemoryFs()
      const written = scaffold({ name: 'layout-app', targetDir: '/layout', fs, ...options })
      const allowed = new Set(['README.md', 'App.vue'])
      const offenders = written.filter((file) =>
        file.split('/').some((segment) => !allowed.has(segment) && !/^[a-z0-9._-]+$/.test(segment)),
      )
      expect(offenders).toEqual([])
      // The old nested application folder is gone.
      expect(written.some((file) => file.startsWith('src/app/'))).toBe(false)
    })
  }

  it('the entry imports its siblings relatively and the root tsconfig leaves the frontend to its own', () => {
    const fs = new MemoryFs()
    scaffold({ name: 'layout-app', stack: 'web', frontend: 'react', targetDir: '/layout', fs })
    const entry = fs.files.get('/layout/src/server.ts') ?? ''
    expect(entry).toContain("from './bootstrap/app.js'")
    expect(entry).not.toContain("from '../src/")
    const tsconfig = JSON.parse(fs.files.get('/layout/tsconfig.json') ?? '{}') as {
      include?: string[]
      exclude?: string[]
    }
    expect(tsconfig.include).toEqual(['src', 'tests'])
    expect(tsconfig.exclude).toEqual(['src/resources'])
    // The frontend type-checks with its own DOM-aware config, next to its sources.
    expect(fs.files.has('/layout/src/resources/tsconfig.json')).toBe(true)
  })
})

describe('developing an app', () => {
  const starters = [
    { label: 'html', options: { stack: 'web', frontend: 'html' }, vite: false },
    { label: 'vue', options: { stack: 'web', frontend: 'vue' }, vite: true },
    { label: 'react', options: { stack: 'web', frontend: 'react' }, vite: true },
    { label: 'api', options: { stack: 'api' }, vite: false },
  ] as const

  for (const { label, options, vite } of starters) {
    const generate = (): MemoryFs => {
      const fs = new MemoryFs()
      scaffold({ name: 'dev-app', targetDir: '/dev', fs, ...options })
      return fs
    }

    it(`${label}: config/dev.ts starts the server and the worker, and Vite only when there is a frontend`, () => {
      const config = generate().files.get('/dev/src/config/dev.ts') ?? ''
      expect(config).toContain('src/server.ts')
      expect(config).toContain('jobs run')
      expect(/^\s+vite:/m.test(config)).toBe(vite)
    })

    it(`${label}: the server and the tests use the same kernel`, () => {
      const { files } = generate()
      expect(files.get('/dev/src/server.ts')).toContain("from './bootstrap/kernel.js'")
      expect(files.get('/dev/tests/app.ts')).toContain("from '../src/bootstrap/kernel.js'")
    })

    it(`${label}: tests never use the database of .env`, () => {
      expect(generate().files.get('/dev/vitest.config.ts')).toContain("DB_DATABASE: ':memory:'")
    })
  }
})

describe('accounts in the web starter', () => {
  it('ships recovery, verification, two-factor and settings, and registers their jobs', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'members', stack: 'web', targetDir: '/members', fs })
    for (const file of [
      'src/controllers/auth/password-reset-controller.ts',
      'src/controllers/auth/email-verification-controller.ts',
      'src/controllers/auth/two-factor-challenge-controller.ts',
      'src/controllers/settings-controller.ts',
      'src/middleware/verified.ts',
    ]) {
      expect(written).toContain(file)
    }
    const jobs = fs.files.get('/members/src/bootstrap/jobs.ts') ?? ''
    expect(jobs).toContain('[SendPasswordResetEmail, SendQueuedMail, SendVerificationEmail]')
    const routes = fs.files.get('/members/src/routes/web.ts') ?? ''
    expect(routes).toContain("'/reset-password/{token}'")
    // The browser and the emails must agree on where a link goes.
    expect(fs.files.get('/members/src/support/account.ts')).toContain("'app.url'")
  })

  it.each([
    ['api', undefined, 'DatabaseTokenStore'],
    ['web', 'react', 'SessionManager'],
    ['web', 'vue', 'SessionManager'],
  ] as const)('gives the %s %s starter JSON endpoints instead', (stack, frontend, binds) => {
    const fs = new MemoryFs()
    const written = scaffold({
      name: 'service',
      stack,
      ...(frontend === undefined ? {} : { frontend }),
      targetDir: '/service',
      fs,
    })
    expect(new Set(written).size).toBe(written.length)
    expect(written).toContain('src/controllers/account-controller.ts')
    expect(written).not.toContain('src/resources/views/settings.html')
    const provider = fs.files.get('/service/src/providers/auth-service-provider.ts')
    expect(provider).toContain(binds)
    expect(fs.files.get('/service/src/routes/account.ts')).toContain("routes.post('/login'")
  })
})

describe('the migrations table setting', () => {
  it('is read from DB_MIGRATIONS_TABLE once and passed to the database commands', () => {
    const fs = new MemoryFs()
    scaffold({ name: 'ledger-app', stack: 'web', targetDir: '/ledger', fs })
    const config = fs.files.get('/ledger/src/config/database.ts') ?? ''
    expect(config.match(/^\s+migrations:/gm)).toHaveLength(1)
    expect(config).toContain("migrations: env('DB_MIGRATIONS_TABLE', 'migrations')")
    expect(fs.files.get('/ledger/.env.example')).toContain('# DB_MIGRATIONS_TABLE=migrations')

    expect(fs.files.get('/ledger/src/routes/console.ts')).toContain(
      "migrationsTable: app().config.string('database.migrations', 'migrations')",
    )
  })

  it.each([
    ['web', 'html'],
    ['web', 'react'],
    ['web', 'vue'],
    ['api', 'html'],
  ] as const)('keeps every setting of the %s %s starter in src/config', (stack, frontend) => {
    const fs = new MemoryFs()
    scaffold({ name: 'blog', stack, frontend, targetDir: '/c', fs })
    const files = [...fs.files].map(([file, text]) => [file.slice('/c/'.length), text] as const)
    const config = files.filter(([file]) => file.startsWith('src/config/'))
    const code = files.filter(
      ([file]) => /^src\/.*\.(ts|html)$/.test(file) && !file.startsWith('src/config/'),
    )

    const readsEnv = code
      .filter(([, text]) => /\benv\(['"]|process\.env/.test(text))
      .map(([file]) => file)
    expect(readsEnv).toEqual(['src/bootstrap/env.ts'])

    // Every variable .env.example offers is one a config file reads.
    const settings = config.map(([, text]) => text).join('\n')
    const example = fs.files.get('/c/.env.example') ?? ''
    const offered = [...example.matchAll(/^#? ?([A-Z][A-Z_]+)=/gm)].map((match) => String(match[1]))
    expect(offered.filter((name) => !settings.includes(`env('${name}'`))).toEqual([])

    // Every config file is loaded, and every config path the code asks for exists.
    const loader = fs.files.get('/c/src/bootstrap/app.ts') ?? ''
    for (const [file] of config) {
      expect(loader).toContain(`from '../${file.slice('src/'.length).replace(/ts$/, 'js')}'`)
    }
    const all = code.map(([, text]) => text).join('\n')
    const missing = [
      ...all.matchAll(
        /config\s*\.(?:get|string|integer|boolean)(?:<[^(]*>)?\(\s*['`]([a-z]+)\.([A-Za-z]+)/g,
      ),
    ]
      .map((match) => [String(match[1]), String(match[2])] as const)
      .filter(([area, key]) => {
        const text = fs.files.get(`/c/src/config/${area}.ts`) ?? ''
        return !new RegExp(`^  ${key}[:,]`, 'm').test(text)
      })
    expect(missing).toEqual([])
  })
})

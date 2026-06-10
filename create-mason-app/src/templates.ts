/**
 * The starter templates, embedded as DATA so the bundled CLI is fully self-contained (no template
 * files shipped alongside `dist/`). Each stack maps to an ordered list of `{ path, contents }` files
 * whose `contents` carry `{{name}}` / `{{masonVersion}}` placeholders that {@link scaffold} replaces.
 *
 * The generated tree mirrors a fresh Laravel application's directory structure — `app/Http/Controllers`,
 * `app/Models`, `app/Providers`, `bootstrap/`, `config/`, `database/{migrations,seeders,factories}`,
 * `routes/`, plus top-level `public/`, `resources/`, `storage/`, `tests/`, and an `artisan` console —
 * with the source rooted under `src/` (the TypeScript compilation root) the Laravel way. It targets the
 * real public APIs of `@mason/core`, `@mason/http`, `@mason/console`, `@mason/database`, `@mason/view`,
 * `@mason/vite`, and `@mason/validation`, so a freshly scaffolded app boots, migrates, and runs `artisan`.
 */

/** A single file to write during scaffolding: a project-relative `path` and its `contents`. */
export interface TemplateFile {
  /** The path of the file relative to the new project's root (POSIX-style separators). */
  readonly path: string
  /** The file contents, possibly containing `{{name}}` / `{{masonVersion}}` placeholders. */
  readonly contents: string
}

/** The two starter stacks the scaffolder can generate. */
export type Stack = 'web' | 'api'

/**
 * The web frontend flavour: server-rendered `.mason` templates (the {@link ViewEngine} path), or a
 * Vite-bundled Vue / React single-page app served through the `@mason/vite` glue. Ignored for the
 * `api` stack.
 */
export type Frontend = 'mason' | 'vue' | 'react'

/**
 * The default published-range used for the generated app's `@mason/*` dependencies. These packages
 * must be published to the registry for `npm install` to resolve them; for in-monorepo dogfooding the
 * CLI's `--link` flag rewrites this placeholder to `workspace:*` instead.
 */
export const MASON_DEP_RANGE = '^0.1.0'

/** The placeholder used in templates for the `@mason/*` dependency range. */
export const MASON_VERSION_PLACEHOLDER = '{{masonVersion}}'

/** The placeholder used in templates for the project name. */
export const NAME_PLACEHOLDER = '{{name}}'

// ── Root files (shared across every stack) ──────────────────────────────────────

const editorconfig = `root = true

[*]
charset = utf-8
end_of_line = lf
indent_size = 2
indent_style = space
insert_final_newline = true
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false
`

const gitattributes = `* text=auto eol=lf
`

const envExample = `# The HTTP port the dev server listens on.
PORT=3000

# Application.
APP_NAME={{name}}
APP_ENV=local
APP_DEBUG=true
APP_KEY=change-me-to-a-random-secret
APP_URL=http://localhost:3000

APP_LOCALE=en
APP_FALLBACK_LOCALE=en

LOG_CHANNEL=stack
LOG_LEVEL=debug

# Database.
# The default is SQLite (zero-config, via node:sqlite). To use MySQL, set
# DB_CONNECTION=mysql and fill in the connection details below (the app ships a
# mysql2-backed driver), then run: npx tsx artisan migrate
DB_CONNECTION=sqlite
DB_DATABASE=storage/database.sqlite

# MySQL / MariaDB (used when DB_CONNECTION=mysql or mariadb).
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USERNAME=root
DB_PASSWORD=

# Sessions.
SESSION_DRIVER=file
SESSION_LIFETIME=120

# Cache & queue.
CACHE_STORE=file
QUEUE_CONNECTION=sync

# Mail.
MAIL_MAILER=log
MAIL_FROM_ADDRESS="hello@example.com"
MAIL_FROM_NAME="{{name}}"
`

const tsconfigJson = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022"],
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "outDir": "dist"
  },
  "include": ["src", "public", "tests"]
}
`

const gitignoreServer = `node_modules
dist
.env
*.log
.DS_Store
/storage/*.sqlite
`

const gitignoreSpa = `node_modules
dist
.env
*.log
.DS_Store
/storage/*.sqlite
/public/build
/public/hot
`

// ── src/bootstrap, src/config (shared) ──────────────────────────────────────────

const bootstrapApp = `/**
 * Create and bootstrap the application — the bootstrap/app.php equivalent. Merges the config tree,
 * constructs the Application (container + config + provider lifecycle), registers and boots the
 * service providers, and returns the ready application. Shared by the HTTP entry (public/index.ts)
 * and the console entry (artisan).
 */
import { Application } from '@mason/core'

import appConfig from '../config/app.js'
import authConfig from '../config/auth.js'
import cacheConfig from '../config/cache.js'
import databaseConfig from '../config/database.js'
import filesystemsConfig from '../config/filesystems.js'
import hashingConfig from '../config/hashing.js'
import loggingConfig from '../config/logging.js'
import mailConfig from '../config/mail.js'
import queueConfig from '../config/queue.js'
import servicesConfig from '../config/services.js'
import sessionConfig from '../config/session.js'
import { providers } from './providers.js'

/** Build a fully-booted {@link Application}. */
export async function createApplication(): Promise<Application> {
  const app = new Application({
    basePath: process.cwd(),
    config: {
      app: appConfig,
      auth: authConfig,
      cache: cacheConfig,
      database: databaseConfig,
      filesystems: filesystemsConfig,
      hashing: hashingConfig,
      logging: loggingConfig,
      mail: mailConfig,
      queue: queueConfig,
      services: servicesConfig,
      session: sessionConfig,
    },
  })

  await app.bootstrapWith(providers)

  return app
}
`

const bootstrapProviders = `/**
 * The application's service providers — the bootstrap/providers.php equivalent. Add your providers
 * here; createApplication() registers (then boots) them in order.
 */
import { AppServiceProvider } from '../app/Providers/AppServiceProvider.js'

import type { ServiceProviderClass } from '@mason/core'

export const providers: ServiceProviderClass[] = [AppServiceProvider]
`

const bootstrapProvidersMason = `/**
 * The application's service providers — the bootstrap/providers.php equivalent. Add your providers
 * here; createApplication() registers (then boots) them in order. The AuthServiceProvider binds the
 * password hasher, session manager, and database-backed user provider that power authentication.
 */
import { AppServiceProvider } from '../app/Providers/AppServiceProvider.js'
import { AuthServiceProvider } from '../app/Providers/AuthServiceProvider.js'

import type { ServiceProviderClass } from '@mason/core'

export const providers: ServiceProviderClass[] = [AppServiceProvider, AuthServiceProvider]
`

const configApp = `/**
 * Application configuration — the config/app.php equivalent. Read via the container's Config, e.g.
 * \`app.config.get('app.name')\`.
 */
import { env } from '@mason/core'

export default {
  name: env('APP_NAME', '{{name}}'),
  env: env('APP_ENV', 'production'),
  debug: env('APP_DEBUG', false),
  url: env('APP_URL', 'http://localhost'),
  timezone: 'UTC',
  locale: env('APP_LOCALE', 'en'),
  fallbackLocale: env('APP_FALLBACK_LOCALE', 'en'),
  key: env('APP_KEY', ''),
}
`

const configDatabase = `/**
 * Database configuration — the config/database.php equivalent.
 *
 * The default connection is SQLite via Node's built-in node:sqlite (zero native dependencies), so a
 * freshly scaffolded app runs with no setup. A full MySQL/MariaDB connection is configured and ready:
 * set DB_CONNECTION=mysql in your .env and the app's mysql2-backed driver
 * (src/app/Database/MySqlDriver.ts) takes over — migrations and queries use the MySQL SQL grammar.
 */
import { env } from '@mason/core'

export default {
  default: env('DB_CONNECTION', 'sqlite'),

  connections: {
    sqlite: {
      driver: 'sqlite',
      database: env('DB_DATABASE', 'storage/database.sqlite'),
      foreignKeyConstraints: env('DB_FOREIGN_KEYS', true),
    },

    mysql: {
      driver: 'mysql',
      host: env('DB_HOST', '127.0.0.1'),
      port: env('DB_PORT', 3306),
      database: env('DB_DATABASE', '{{name}}'),
      username: env('DB_USERNAME', 'root'),
      password: env('DB_PASSWORD', ''),
      charset: 'utf8mb4',
      collation: 'utf8mb4_unicode_ci',
    },

    mariadb: {
      driver: 'mariadb',
      host: env('DB_HOST', '127.0.0.1'),
      port: env('DB_PORT', 3306),
      database: env('DB_DATABASE', '{{name}}'),
      username: env('DB_USERNAME', 'root'),
      password: env('DB_PASSWORD', ''),
      charset: 'utf8mb4',
      collation: 'utf8mb4_unicode_ci',
    },

    pgsql: {
      driver: 'pgsql',
      host: env('DB_HOST', '127.0.0.1'),
      port: env('DB_PORT', 5432),
      database: env('DB_DATABASE', '{{name}}'),
      username: env('DB_USERNAME', 'root'),
      password: env('DB_PASSWORD', ''),
      charset: 'utf8',
      schema: 'public',
    },
  },

  migrations: 'migrations',
}
`

const configAuth = `/**
 * Authentication configuration — the config/auth.php equivalent. Defines the default guard, the
 * guards (session for web, token for API), the user provider (database-backed), and password-reset
 * settings.
 */
export default {
  defaults: {
    guard: 'web',
    passwords: 'users',
  },

  guards: {
    web: { driver: 'session', provider: 'users' },
    api: { driver: 'token', provider: 'users' },
  },

  providers: {
    users: { driver: 'database', table: 'users' },
  },

  passwords: {
    users: {
      provider: 'users',
      table: 'password_reset_tokens',
      expire: 60,
      throttle: 60,
    },
  },

  passwordTimeout: 10800,
}
`

const configCache = `/**
 * Cache configuration — the config/cache.php equivalent.
 */
import { env } from '@mason/core'

export default {
  default: env('CACHE_STORE', 'file'),

  stores: {
    array: { driver: 'array', serialize: false },
    file: { driver: 'file', path: 'storage/framework/cache/data' },
    database: { driver: 'database', table: 'cache', connection: null },
  },

  prefix: env('CACHE_PREFIX', 'mason_cache_'),
}
`

const configFilesystems = `/**
 * Filesystem configuration — the config/filesystems.php equivalent.
 */
import { env } from '@mason/core'

export default {
  default: env('FILESYSTEM_DISK', 'local'),

  disks: {
    local: {
      driver: 'local',
      root: 'storage/app/private',
      serve: true,
      throw: false,
    },
    public: {
      driver: 'local',
      root: 'storage/app/public',
      url: env('APP_URL', 'http://localhost') + '/storage',
      visibility: 'public',
      throw: false,
    },
  },

  links: {
    'public/storage': 'storage/app/public',
  },
}
`

const configLogging = `/**
 * Logging configuration — the config/logging.php equivalent.
 */
import { env } from '@mason/core'

export default {
  default: env('LOG_CHANNEL', 'stack'),

  channels: {
    stack: { driver: 'stack', channels: ['single'], ignoreExceptions: false },
    single: { driver: 'single', path: 'storage/logs/mason.log', level: env('LOG_LEVEL', 'debug') },
    daily: {
      driver: 'daily',
      path: 'storage/logs/mason.log',
      level: env('LOG_LEVEL', 'debug'),
      days: 14,
    },
    stderr: { driver: 'stderr', level: env('LOG_LEVEL', 'debug') },
  },
}
`

const configMail = `/**
 * Mail configuration — the config/mail.php equivalent.
 */
import { env } from '@mason/core'

export default {
  default: env('MAIL_MAILER', 'log'),

  mailers: {
    smtp: {
      transport: 'smtp',
      host: env('MAIL_HOST', '127.0.0.1'),
      port: env('MAIL_PORT', 587),
      encryption: env('MAIL_ENCRYPTION', 'tls'),
      username: env('MAIL_USERNAME', null),
      password: env('MAIL_PASSWORD', null),
    },
    log: { transport: 'log', channel: env('MAIL_LOG_CHANNEL', null) },
    array: { transport: 'array' },
  },

  from: {
    address: env('MAIL_FROM_ADDRESS', 'hello@example.com'),
    name: env('MAIL_FROM_NAME', '{{name}}'),
  },
}
`

const configQueue = `/**
 * Queue configuration — the config/queue.php equivalent.
 */
import { env } from '@mason/core'

export default {
  default: env('QUEUE_CONNECTION', 'sync'),

  connections: {
    sync: { driver: 'sync' },
    database: {
      driver: 'database',
      connection: null,
      table: 'jobs',
      queue: 'default',
      retryAfter: 90,
    },
  },

  failed: { driver: 'database', database: null, table: 'failed_jobs' },
}
`

const configServices = `/**
 * Third-party service credentials — the config/services.php equivalent. Add entries as you wire up
 * external services, e.g.:
 *
 *   import { env } from '@mason/core'
 *   export default {
 *     mailgun: { domain: env('MAILGUN_DOMAIN', null), secret: env('MAILGUN_SECRET', null) },
 *   }
 */
export default {}
`

const configSession = `/**
 * Session configuration — the config/session.php equivalent.
 */
import { env } from '@mason/core'

export default {
  driver: env('SESSION_DRIVER', 'file'),
  lifetime: env('SESSION_LIFETIME', 120),
  expireOnClose: false,
  encrypt: false,
  files: 'storage/framework/sessions',
  connection: env('SESSION_CONNECTION', null),
  table: 'sessions',
  cookie: env('SESSION_COOKIE', 'mason_session'),
  path: '/',
  domain: env('SESSION_DOMAIN', null),
  secure: env('SESSION_SECURE_COOKIE', false),
  httpOnly: true,
  sameSite: 'lax',
}
`

const configHashing = `/**
 * Hashing configuration — the config/hashing.php equivalent. Mason hashes passwords with scrypt (a
 * memory-hard KDF built into node:crypto), the dependency-free stand-in for bcrypt/argon2.
 */
export default {
  driver: 'scrypt',
  scrypt: {
    cost: 16384,
    blockSize: 8,
    parallelism: 1,
  },
}
`

// ── src/app/Database (MySQL driver — used when DB_CONNECTION=mysql) ──────────────

const mysqlDriver = `/**
 * A MySQL/MariaDB {@link Driver} for @mason/database, backed by the \`mysql2\` client. The framework
 * stays dependency-free, so the actual database client lives here in the application; @mason/database
 * supplies the MySQL SQL grammar. Only loaded when DB_CONNECTION=mysql (or mariadb) — SQLite apps
 * never touch \`mysql2\`.
 *
 * Install the client (already in package.json): \`npm install mysql2\`.
 */
import { createRequire } from 'node:module'

import type { Binding, Driver, Row, StatementResult } from '@mason/database'

const requireModule = createRequire(import.meta.url)

/** Connection settings for {@link MySqlDriver}. */
export interface MySqlConfig {
  host: string
  port: number
  user: string
  password: string
  database: string
}

/** The slice of the \`mysql2/promise\` pool API this driver uses. */
interface MySqlPool {
  query(sql: string, values: readonly unknown[]): Promise<[unknown, unknown]>
  end(): Promise<void>
}

/** The MySQL result-set header returned for writes (INSERT/UPDATE/DELETE/DDL). */
interface MySqlResultHeader {
  affectedRows?: number
  insertId?: number
}

export class MySqlDriver implements Driver {
  readonly dialect = 'mysql'
  private readonly pool: MySqlPool

  constructor(config: MySqlConfig) {
    const mysql = requireModule('mysql2/promise') as {
      createPool(options: MySqlConfig & { waitForConnections: boolean; connectionLimit: number }): MySqlPool
    }
    this.pool = mysql.createPool({ ...config, waitForConnections: true, connectionLimit: 10 })
  }

  async select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    const [rows] = await this.pool.query(sql, bindings)
    return rows as Row[]
  }

  async statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult> {
    const [result] = await this.pool.query(sql, bindings)
    const header = result as MySqlResultHeader
    return { changes: header.affectedRows ?? 0, lastInsertId: header.insertId ?? 0 }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
`

// ── src/app (shared: base controller, model, provider) ──────────────────────────

const baseController = `/**
 * The base controller all application controllers extend — the app/Http/Controllers/Controller
 * equivalent. Extend it to share behaviour across your controllers.
 */
import { Controller as MasonController } from '@mason/http'

export abstract class Controller extends MasonController {}
`

const userModel = `/**
 * The User model — the app/Models/User equivalent. Mason has no Eloquent ORM yet, so a "model" is a
 * thin, typed helper over @mason/database's query builder. Use it as:
 *   const user = await users(db).where('email', email).first()
 */
import type { Connection, QueryBuilder } from '@mason/database'

/** The shape of a row in the \`users\` table. */
export interface User {
  id: number
  name: string
  email: string
  created_at: string | null
  updated_at: string | null
}

/** The table backing the {@link User} model. */
export const USERS_TABLE = 'users'

/** A query builder scoped to the users table. */
export function users(db: Connection): QueryBuilder {
  return db.table(USERS_TABLE)
}
`

const appServiceProvider = `/**
 * The application's primary service provider — the app/Providers/AppServiceProvider equivalent.
 * Binds the database {@link Connection} as a container singleton so controllers, commands, and
 * seeders can resolve it via \`app.make(DB)\`. The connection is built from config/database.ts: the
 * default is SQLite (zero-config), and setting DB_CONNECTION=mysql swaps in the mysql2-backed driver.
 */
import { ServiceProvider } from '@mason/core'
import { Connection, sqliteConnection } from '@mason/database'

import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { MySqlDriver } from '../Database/MySqlDriver.js'

/** The container token the database {@link Connection} is bound under. */
export const DB = Symbol.for('app.db')

export class AppServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(DB, (): Connection => this.makeConnection())
  }

  /** Build the {@link Connection} for the default-configured driver (sqlite or mysql/mariadb). */
  private makeConnection(): Connection {
    const config = this.app.config
    const name = config.get<string>('database.default', 'sqlite')
    const connections = config.get<Record<string, Record<string, unknown>>>(
      'database.connections',
      {},
    )
    const connection = connections[name] ?? {}
    const driver = String(connection['driver'] ?? 'sqlite')

    if (driver === 'mysql' || driver === 'mariadb') {
      return new Connection(
        new MySqlDriver({
          host: String(connection['host'] ?? '127.0.0.1'),
          port: Number(connection['port'] ?? 3306),
          user: String(connection['username'] ?? 'root'),
          password: String(connection['password'] ?? ''),
          database: String(connection['database'] ?? ''),
        }),
      )
    }

    // SQLite (the zero-config default) — ensure the parent directory exists, then open the file.
    const file = resolve(String(connection['database'] ?? 'storage/database.sqlite'))
    mkdirSync(dirname(file), { recursive: true })
    return sqliteConnection({ filename: file })
  }

  override boot(): void {
    // Wire things together once every provider has registered (nothing extra needed yet).
  }
}
`

// ── src/database (shared: migration, seeder, factory) ───────────────────────────

const migrationCreateUsers = `/**
 * Create the users table — the create_users_table migration equivalent.
 */
import { Migration } from '@mason/database'

import type { Schema } from '@mason/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('users', (table) => {
      table.id()
      table.string('name')
      table.string('email').unique()
      table.timestamp('email_verified_at').nullable()
      table.string('password')
      table.string('remember_token', 100).nullable()
      table.timestamps()
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('users')
  }
}
`

const databaseSeeder = `/**
 * The root database seeder — the DatabaseSeeder equivalent. Inserts records (via the user factory).
 */
import { Seeder } from '@mason/database'

import { makeUser } from '../factories/UserFactory.js'

import type { Connection } from '@mason/database'

export class DatabaseSeeder extends Seeder {
  async run(connection: Connection): Promise<void> {
    const exists = await connection.table('users').where('email', 'test@example.com').exists()
    if (!exists) {
      await connection
        .table('users')
        .insert(makeUser({ name: 'Test User', email: 'test@example.com' }))
    }
  }
}
`

const userFactory = `/**
 * The user factory — the database/factories/UserFactory.php equivalent. Mason is dependency-free (no
 * Faker), so this generates simple sequential data; pass overrides to customise any field.
 */
import type { Row } from '@mason/database'

let sequence = 0

/** Build a user row, with any field overridable. */
export function makeUser(overrides: Partial<Row> = {}): Row {
  sequence += 1
  const now = new Date().toISOString()
  return {
    name: \`User \${sequence}\`,
    email: \`user\${sequence}@example.com\`,
    password: 'password',
    created_at: now,
    updated_at: now,
    ...overrides,
  }
}
`

// ── src/routes/console + artisan (shared) ───────────────────────────────────────

const routesConsole = `/**
 * Console routes — the routes/console.ts equivalent (Laravel's routes/console.php). Registers the
 * application's commands on the kernel. Closing over the booted application gives each command access
 * to the container (e.g. the database connection bound by AppServiceProvider).
 */
import { Command } from '@mason/console'
import { Migrator, runSeeder } from '@mason/database'

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { DB } from '../app/Providers/AppServiceProvider.js'
import { DatabaseSeeder } from '../database/seeders/DatabaseSeeder.js'

import type { Kernel } from '@mason/console'
import type { Application } from '@mason/core'
import type { Connection, Migration, MigrationEntry } from '@mason/database'

/** Register the application's console commands on the given kernel. */
export function registerConsole(kernel: Kernel, app: Application): void {
  const db = app.make<Connection>(DB)

  /** \`artisan migrate\` — discover and run pending migrations from src/database/migrations. */
  class MigrateCommand extends Command {
    static override signature = 'migrate'
    static override description = 'Run the database migrations'

    override async handle(): Promise<number> {
      const dir = join(process.cwd(), 'src', 'database', 'migrations')
      const files = readdirSync(dir)
        .filter((file) => file.endsWith('.ts') || file.endsWith('.js'))
        .sort()

      const entries: MigrationEntry[] = []
      for (const file of files) {
        const loaded = (await import(pathToFileURL(join(dir, file)).href)) as {
          default: new () => Migration
        }
        entries.push({
          name: file.slice(0, file.lastIndexOf('.')),
          migration: new loaded.default(),
        })
      }

      const ran = await new Migrator(db).run(entries)
      if (ran.length === 0) {
        this.info('Nothing to migrate.')
      } else {
        for (const name of ran) this.line(\`Migrated: \${name}\`)
      }
      return 0
    }
  }

  /** \`artisan db:seed\` — run the DatabaseSeeder. */
  class SeedCommand extends Command {
    static override signature = 'db:seed'
    static override description = 'Seed the database with records'

    override async handle(): Promise<number> {
      await runSeeder(db, new DatabaseSeeder())
      this.info('Database seeding completed successfully.')
      return 0
    }
  }

  /** \`artisan inspire\` — the classic closure-command example. */
  class InspireCommand extends Command {
    static override signature = 'inspire'
    static override description = 'Display an inspiring quote'

    override handle(): number {
      this.comment('"Simplicity is the ultimate sophistication." — Leonardo da Vinci')
      return 0
    }
  }

  kernel.register(MigrateCommand).register(SeedCommand).register(InspireCommand)
}
`

const artisanBin = `#!/usr/bin/env node
/**
 * The Mason console entry point — the Laravel \`artisan\` equivalent. A tiny plain-JavaScript launcher
 * that registers tsx (so the TypeScript console + application transpile on the fly), then runs the
 * real entry at src/console.ts. Keeping this file free of TypeScript syntax lets Node execute it
 * directly. Run a command with:
 *   npx tsx artisan <command>      (e.g. npx tsx artisan migrate)
 *   node artisan <command>         (tsx must be installed)
 *   npm run artisan -- <command>
 */
import { register } from 'node:module'

try {
  // Activate the tsx ESM loader so the imported \`.ts\` files transpile. Harmless (and caught) when
  // already running under tsx, or when tsx is not installed.
  register('tsx/esm', import.meta.url)
} catch {
  // already active or unavailable — fall through to the import below
}

await import('./src/console.ts')
`

const consoleEntry = `/**
 * The console application entry — the Artisan console kernel equivalent. Boots the application, wires
 * the command kernel (from routes/console.ts), and dispatches the argv command. Invoked by the root
 * \`artisan\` launcher, which registers tsx first so this TypeScript file transpiles.
 */
import { createKernel, Output } from '@mason/console'

import { createApplication } from './bootstrap/app.js'
import { registerConsole } from './routes/console.js'

const app = await createApplication()

const kernel = createKernel()
registerConsole(kernel, app)

const output = new Output({
  sink: (line: string) => {
    process.stdout.write(\`\${line}\\n\`)
  },
})

process.exitCode = await kernel.run(process.argv.slice(2), output)
`

// ── tests (shared) ──────────────────────────────────────────────────────────────

const featureTest = `import { describe, expect, it } from 'vitest'

import { createApplication } from '../../src/bootstrap/app.js'

describe('application', () => {
  it('boots and exposes configuration', async () => {
    const app = await createApplication()
    expect(app.config.get('app.name')).toBeTruthy()
  })
})
`

const unitTest = `import { describe, expect, it } from 'vitest'

import { makeUser } from '../../src/database/factories/UserFactory.js'

describe('UserFactory', () => {
  it('builds a user with the expected fields', () => {
    const user = makeUser({ name: 'Ada' })
    expect(user['name']).toBe('Ada')
    expect(String(user['email'])).toContain('@')
  })
})
`

// ── HTTP entry (public/index.ts) ────────────────────────────────────────────────

const publicIndexWeb = `/**
 * The HTTP entry point — the public/index.php equivalent. Bootstraps the application, builds the
 * router from the web routes, and serves it over node:http.
 */
import { env } from '@mason/core'
import { HttpKernel, Router, serve } from '@mason/http'

import { createApplication } from '../src/bootstrap/app.js'
import { registerWebRoutes } from '../src/routes/web.js'

async function bootstrap(): Promise<void> {
  const app = await createApplication()

  const router = new Router()
  registerWebRoutes(router)

  const kernel = new HttpKernel(router, { container: app })
  const port = Number(env('PORT', '3000'))
  await serve(kernel, port)
  console.log(\`{{name}} is running at http://localhost:\${String(port)}\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

const publicIndexApi = `/**
 * The HTTP entry point — the public/index.php equivalent. Bootstraps the application, builds the
 * router from the API routes, and serves JSON over node:http.
 */
import { env } from '@mason/core'
import { HttpKernel, Router, serve } from '@mason/http'

import { createApplication } from '../src/bootstrap/app.js'
import { registerApiRoutes } from '../src/routes/api.js'

async function bootstrap(): Promise<void> {
  const app = await createApplication()

  const router = new Router()
  registerApiRoutes(router)

  const kernel = new HttpKernel(router, { container: app })
  const port = Number(env('PORT', '3000'))
  await serve(kernel, port)
  console.log(\`{{name}} API is running at http://localhost:\${String(port)}/api/health\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

// ── MASON frontend (server-rendered .mason views) ───────────────────────────────

const routesWebMason = `/**
 * Web routes — the routes/web.ts equivalent (Laravel's routes/web.php). The landing page is public;
 * the dashboard requires authentication; the login/register pages are for guests only. Auth state is
 * shared with every request by the ShareCurrentUser global middleware (see public/index.ts).
 */
import { AuthenticatedSessionController } from '../app/Http/Controllers/Auth/AuthenticatedSessionController.js'
import { RegisteredUserController } from '../app/Http/Controllers/Auth/RegisteredUserController.js'
import { DashboardController } from '../app/Http/Controllers/DashboardController.js'
import { HomeController } from '../app/Http/Controllers/HomeController.js'
import { authenticate } from '../app/Http/Middleware/Authenticate.js'
import { guest } from '../app/Http/Middleware/RedirectIfAuthenticated.js'

import type { Router } from '@mason/http'

export function registerWebRoutes(router: Router): void {
  router.get('/', [HomeController, 'index']).name('home')

  router.get('/dashboard', [DashboardController, 'index']).middleware(authenticate()).name('dashboard')

  // Guest-only authentication pages (the Laravel Breeze routes).
  router.get('/register', [RegisteredUserController, 'create']).middleware(guest()).name('register')
  router.post('/register', [RegisteredUserController, 'store']).middleware(guest())
  router.get('/login', [AuthenticatedSessionController, 'create']).middleware(guest()).name('login')
  router.post('/login', [AuthenticatedSessionController, 'store']).middleware(guest())

  router.post('/logout', [AuthenticatedSessionController, 'destroy']).middleware(authenticate()).name('logout')
}
`

const homeControllerMason = `/**
 * Serves the welcome page — the app/Http/Controllers/HomeController equivalent. Renders the
 * resources/views/welcome.mason template (which extends layouts/app) through the shared view helper,
 * so the navigation reflects whether the visitor is signed in.
 */
import { Response } from '@mason/http'

import { Controller } from './Controller.js'
import { view } from '../../Support/view.js'

import type { Request } from '@mason/http'

export class HomeController extends Controller {
  /** GET / — render the marketing landing page. */
  index(request: Request): Response {
    return Response.html(view(request, 'welcome'))
  }
}
`

const welcomeMason = `@extends('layouts.app')

@section('content')
  <section class="hero">
    <span class="eyebrow">Built on Mason — Laravel, for TypeScript</span>
    <h1>Ship your idea on <span class="grad">{{ appName }}</span>.</h1>
    <p class="lead">
      A dependency-free TypeScript framework with batteries included: routing, an expressive query
      builder, server-rendered views, and authentication — all wired up and ready to go.
    </p>
    <div class="cta">
      @if (user)
        <a class="btn btn-primary" href="/dashboard">Go to dashboard</a>
      @else
        <a class="btn btn-primary" href="/register">Get started</a>
        <a class="btn btn-ghost" href="/login">Sign in</a>
      @endif
    </div>
  </section>

  <section class="features">
    <article class="feature">
      <div class="feature-icon">🔐</div>
      <h3>Authentication, done</h3>
      <p>Register, login, logout and a protected dashboard ship out of the box — sessions and scrypt password hashing included.</p>
    </article>
    <article class="feature">
      <div class="feature-icon">🗄️</div>
      <h3>Expressive data layer</h3>
      <p>A fluent query builder over SQLite (via <code>node:sqlite</code>) with migrations, seeders, and factories. Zero native deps.</p>
    </article>
    <article class="feature">
      <div class="feature-icon">⚡</div>
      <h3>Artisan console</h3>
      <p>Run <code>npx tsx artisan migrate</code>, scaffold commands, and automate tasks with a familiar console kernel.</p>
    </article>
  </section>
@endsection
`

// ── MASON auth views (layout + login + register + dashboard) ────────────────────

const layoutMason = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{ appName }}</title>
    <style>
      :root {
        --bg: #0b1120;
        --panel: #111a2e;
        --panel-2: #16213c;
        --border: #243049;
        --text: #e6ecf8;
        --muted: #94a3b8;
        --brand: #6366f1;
        --brand-2: #8b5cf6;
        --accent: #22d3ee;
        --danger: #f87171;
        --ok: #34d399;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
        color: var(--text);
        background:
          radial-gradient(1100px 600px at 80% -10%, rgba(139, 92, 246, 0.18), transparent 60%),
          radial-gradient(900px 500px at 0% 0%, rgba(34, 211, 238, 0.12), transparent 55%),
          var(--bg);
        display: flex;
        flex-direction: column;
      }
      a { color: inherit; text-decoration: none; }
      .nav {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 1.1rem clamp(1rem, 5vw, 3rem);
        border-bottom: 1px solid var(--border);
        backdrop-filter: blur(6px);
      }
      .brand { display: flex; align-items: center; gap: 0.6rem; font-weight: 700; font-size: 1.15rem; }
      .brand .dot {
        width: 1.6rem; height: 1.6rem; border-radius: 0.5rem;
        background: linear-gradient(135deg, var(--brand), var(--brand-2));
        box-shadow: 0 6px 20px rgba(99, 102, 241, 0.45);
      }
      .nav-links { display: flex; align-items: center; gap: 0.5rem; }
      .btn {
        display: inline-flex; align-items: center; justify-content: center;
        padding: 0.6rem 1.1rem; border-radius: 0.7rem; font-weight: 600; font-size: 0.95rem;
        border: 1px solid transparent; cursor: pointer; transition: transform 0.05s ease, background 0.2s ease;
      }
      .btn:active { transform: translateY(1px); }
      .btn-primary { background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: white; }
      .btn-primary:hover { filter: brightness(1.07); }
      .btn-ghost { border-color: var(--border); color: var(--text); background: transparent; }
      .btn-ghost:hover { background: var(--panel-2); }
      .btn-block { width: 100%; }
      .nav-links a.link { padding: 0.6rem 0.9rem; color: var(--muted); font-weight: 600; }
      .nav-links a.link:hover { color: var(--text); }
      .logout { display: inline; margin: 0; }
      .main { flex: 1; padding: clamp(2rem, 6vw, 5rem) clamp(1rem, 5vw, 3rem); }
      .flash {
        max-width: 60rem; margin: 0 auto 1.5rem; padding: 0.85rem 1.1rem;
        border-radius: 0.7rem; border: 1px solid rgba(52, 211, 153, 0.4);
        background: rgba(52, 211, 153, 0.12); color: var(--ok); font-weight: 600;
      }
      .hero { max-width: 52rem; margin: 0 auto; text-align: center; }
      .eyebrow {
        display: inline-block; padding: 0.35rem 0.8rem; border-radius: 999px;
        border: 1px solid var(--border); background: var(--panel); color: var(--muted);
        font-size: 0.8rem; font-weight: 600; letter-spacing: 0.02em; margin-bottom: 1.4rem;
      }
      .hero h1 { font-size: clamp(2.2rem, 6vw, 3.6rem); line-height: 1.05; margin: 0 0 1rem; letter-spacing: -0.02em; }
      .grad { background: linear-gradient(135deg, var(--accent), var(--brand-2)); -webkit-background-clip: text; background-clip: text; color: transparent; }
      .lead { font-size: 1.15rem; color: var(--muted); max-width: 38rem; margin: 0 auto 2rem; }
      .cta { display: flex; gap: 0.8rem; justify-content: center; flex-wrap: wrap; }
      .features { max-width: 62rem; margin: 4rem auto 0; display: grid; gap: 1.2rem; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); }
      .feature { padding: 1.5rem; border-radius: 1rem; border: 1px solid var(--border); background: linear-gradient(180deg, var(--panel), var(--panel-2)); }
      .feature-icon { font-size: 1.8rem; }
      .feature h3 { margin: 0.8rem 0 0.4rem; font-size: 1.1rem; }
      .feature p { margin: 0; color: var(--muted); font-size: 0.95rem; line-height: 1.5; }
      .auth-wrap { max-width: 26rem; margin: 0 auto; }
      .card { padding: 2rem; border-radius: 1rem; border: 1px solid var(--border); background: linear-gradient(180deg, var(--panel), var(--panel-2)); box-shadow: 0 30px 60px -30px rgba(0, 0, 0, 0.6); }
      .card h1 { margin: 0 0 0.3rem; font-size: 1.6rem; }
      .card .sub { margin: 0 0 1.5rem; color: var(--muted); }
      .field { margin-bottom: 1.1rem; }
      .field label { display: block; margin-bottom: 0.4rem; font-size: 0.9rem; font-weight: 600; color: var(--muted); }
      .field input {
        width: 100%; padding: 0.7rem 0.85rem; border-radius: 0.6rem;
        border: 1px solid var(--border); background: #0c1426; color: var(--text); font-size: 0.95rem;
      }
      .field input:focus { outline: none; border-color: var(--brand); box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.25); }
      .field .error { display: block; margin-top: 0.4rem; color: var(--danger); font-size: 0.85rem; }
      .form-foot { margin-top: 1.4rem; text-align: center; color: var(--muted); font-size: 0.9rem; }
      .form-foot a { color: var(--accent); font-weight: 600; }
      .grid { display: grid; gap: 1.2rem; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); margin-top: 1.5rem; }
      .stat { padding: 1.3rem; border-radius: 1rem; border: 1px solid var(--border); background: linear-gradient(180deg, var(--panel), var(--panel-2)); }
      .stat .label { color: var(--muted); font-size: 0.85rem; }
      .stat .value { font-size: 1.5rem; font-weight: 700; margin-top: 0.3rem; }
      .page-head { max-width: 60rem; margin: 0 auto; }
      .page-head h1 { margin: 0 0 0.3rem; font-size: 1.9rem; }
      .page-head p { margin: 0; color: var(--muted); }
      .dashboard { max-width: 60rem; margin: 0 auto; }
      .footer { padding: 1.5rem; text-align: center; color: var(--muted); font-size: 0.85rem; border-top: 1px solid var(--border); }
      code { background: #0c1426; padding: 0.12rem 0.4rem; border-radius: 0.3rem; font-size: 0.85em; }
    </style>
  </head>
  <body>
    <nav class="nav">
      <a class="brand" href="/"><span class="dot"></span>{{ appName }}</a>
      <div class="nav-links">
        @if (user)
          <a class="link" href="/dashboard">Dashboard</a>
          <form class="logout" method="POST" action="/logout">
            <input type="hidden" name="_token" value="{{ csrf }}" />
            <button type="submit" class="btn btn-ghost">Log out</button>
          </form>
        @else
          <a class="link" href="/login">Log in</a>
          <a class="btn btn-primary" href="/register">Register</a>
        @endif
      </div>
    </nav>
    <main class="main">
      @if (status)
        <div class="flash">{{ status }}</div>
      @endif
      @yield('content')
    </main>
    <footer class="footer">Built with Mason — the dependency-free TypeScript framework.</footer>
  </body>
</html>
`

const loginMason = `@extends('layouts.app')

@section('content')
  <div class="auth-wrap">
    <div class="card">
      <h1>Welcome back</h1>
      <p class="sub">Sign in to your {{ appName }} account.</p>
      <form method="POST" action="/login">
        <input type="hidden" name="_token" value="{{ csrf }}" />
        <div class="field">
          <label for="email">Email</label>
          <input id="email" type="email" name="email" value="{{ old('email') }}" autocomplete="email" autofocus />
          @if (errors.email)
            <span class="error">{{ errors.email }}</span>
          @endif
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" type="password" name="password" autocomplete="current-password" />
          @if (errors.password)
            <span class="error">{{ errors.password }}</span>
          @endif
        </div>
        <button type="submit" class="btn btn-primary btn-block">Log in</button>
      </form>
      <p class="form-foot">New here? <a href="/register">Create an account</a></p>
    </div>
  </div>
@endsection
`

const registerMason = `@extends('layouts.app')

@section('content')
  <div class="auth-wrap">
    <div class="card">
      <h1>Create your account</h1>
      <p class="sub">Get started with {{ appName }} in seconds.</p>
      <form method="POST" action="/register">
        <input type="hidden" name="_token" value="{{ csrf }}" />
        <div class="field">
          <label for="name">Name</label>
          <input id="name" type="text" name="name" value="{{ old('name') }}" autocomplete="name" autofocus />
          @if (errors.name)
            <span class="error">{{ errors.name }}</span>
          @endif
        </div>
        <div class="field">
          <label for="email">Email</label>
          <input id="email" type="email" name="email" value="{{ old('email') }}" autocomplete="email" />
          @if (errors.email)
            <span class="error">{{ errors.email }}</span>
          @endif
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" type="password" name="password" autocomplete="new-password" />
          @if (errors.password)
            <span class="error">{{ errors.password }}</span>
          @endif
        </div>
        <div class="field">
          <label for="password_confirmation">Confirm password</label>
          <input id="password_confirmation" type="password" name="password_confirmation" autocomplete="new-password" />
        </div>
        <button type="submit" class="btn btn-primary btn-block">Create account</button>
      </form>
      <p class="form-foot">Already registered? <a href="/login">Log in</a></p>
    </div>
  </div>
@endsection
`

const dashboardMason = `@extends('layouts.app')

@section('content')
  <div class="dashboard">
    <div class="page-head">
      <h1>Welcome back, {{ user.name }} 👋</h1>
      <p>You are signed in to your {{ appName }} dashboard.</p>
    </div>
    <div class="grid">
      <div class="stat">
        <div class="label">Signed in as</div>
        <div class="value">{{ user.email }}</div>
      </div>
      <div class="stat">
        <div class="label">Account ID</div>
        <div class="value">#{{ user.id }}</div>
      </div>
      <div class="stat">
        <div class="label">Member since</div>
        <div class="value">{{ user.created_at }}</div>
      </div>
    </div>
    <p style="margin-top:2rem;color:var(--muted)">
      This protected page is rendered by <code>DashboardController</code> and guarded by the
      <code>authenticate</code> middleware. Edit <code>resources/views/dashboard.mason</code> to build out your app.
    </p>
  </div>
@endsection
`

// ── MASON auth wiring (providers, user provider, middleware, controllers, helpers) ──

const authServiceProvider = `/**
 * Wires authentication services into the container — the app/Providers/AuthServiceProvider equivalent.
 * Binds the password hasher (scrypt), the session manager (file-backed sessions in
 * storage/framework/sessions), and the database-backed user provider used by the auth guards.
 */
import { ServiceProvider } from '@mason/core'
import { Hasher } from '@mason/encryption'
import { FileSessionStore, SessionManager } from '@mason/session'

import { resolve } from 'node:path'

import { DatabaseUserProvider } from '../Auth/DatabaseUserProvider.js'
import { DB } from './AppServiceProvider.js'

import type { Connection } from '@mason/database'

/** Container token for the password {@link Hasher}. */
export const HASHER = Symbol.for('app.hasher')
/** Container token for the {@link SessionManager}. */
export const SESSION_MANAGER = Symbol.for('app.session.manager')
/** Container token for the authentication user provider. */
export const USER_PROVIDER = Symbol.for('app.auth.provider')

export class AuthServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(HASHER, () => new Hasher())

    this.app.singleton(
      SESSION_MANAGER,
      () => new SessionManager(new FileSessionStore(resolve('storage/framework/sessions'))),
    )

    this.app.singleton(
      USER_PROVIDER,
      () => new DatabaseUserProvider(this.app.make<Connection>(DB), this.app.make<Hasher>(HASHER)),
    )
  }
}
`

const databaseUserProvider = `/**
 * A database-backed {@link UserProvider} — the Laravel EloquentUserProvider equivalent for Mason's
 * query builder. Resolves users from the \`users\` table and verifies passwords through the scrypt
 * {@link Hasher}, returning the framework's {@link GenericUser} so the auth guards can consume them.
 */
import { GenericUser } from '@mason/auth'

import { timingSafeEqual } from 'node:crypto'

import type { Authenticatable, Credentials, UserProvider } from '@mason/auth'
import type { Connection } from '@mason/database'
import type { Hasher } from '@mason/encryption'

export class DatabaseUserProvider implements UserProvider {
  constructor(
    private readonly db: Connection,
    private readonly hasher: Hasher,
  ) {}

  async retrieveById(identifier: string | number): Promise<Authenticatable | null> {
    const row = await this.db.table('users').where('id', identifier).first()
    return row === null ? null : new GenericUser(row)
  }

  async retrieveByToken(
    identifier: string | number,
    token: string,
  ): Promise<Authenticatable | null> {
    const row = await this.db.table('users').where('id', identifier).first()
    if (row === null) return null
    const user = new GenericUser(row)
    const stored = user.getRememberToken()
    if (stored === null || stored.length === 0) return null
    return safeEqual(stored, token) ? user : null
  }

  async updateRememberToken(user: Authenticatable, token: string): Promise<void> {
    await this.db.table('users').where('id', user.getAuthIdentifier()).update({ remember_token: token })
  }

  async retrieveByCredentials(credentials: Credentials): Promise<Authenticatable | null> {
    const email = credentials['email']
    if (typeof email !== 'string') return null
    const row = await this.db.table('users').where('email', email).first()
    return row === null ? null : new GenericUser(row)
  }

  validateCredentials(user: Authenticatable, credentials: Credentials): Promise<boolean> {
    const password = credentials['password']
    if (typeof password !== 'string') return Promise.resolve(false)
    return Promise.resolve(this.hasher.check(password, user.getAuthPassword()))
  }
}

/** Constant-time comparison of two remember-me tokens. */
function safeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a)
  const bufferB = Buffer.from(b)
  if (bufferA.length !== bufferB.length) return false
  return timingSafeEqual(bufferA, bufferB)
}
`

const supportAuth = `/**
 * Authentication helpers shared across the app. The current user is resolved once per request by the
 * ShareCurrentUser middleware and attached to the request; {@link currentUser} reads it back.
 */
import type { Request } from '@mason/http'

/** Request-attribute key holding the signed-in user (or absent for a guest). */
export const AUTH_USER = 'mason.auth.user'

/** A plain, view-safe representation of the signed-in user (no password hash). */
export interface AuthUser {
  id: number
  name: string
  email: string
  email_verified_at: string | null
  created_at: string | null
  updated_at: string | null
}

/** The signed-in user for this request, or \`null\` when the visitor is a guest. */
export function currentUser(request: Request): AuthUser | null {
  return request.attribute<AuthUser>(AUTH_USER) ?? null
}
`

const supportContainer = `/**
 * A tiny application accessor — the Laravel \`app()\` helper equivalent. The HTTP entry point sets the
 * booted application once; controllers and other request-time code resolve services from it.
 */
import type { Application } from '@mason/core'

let instance: Application | null = null

/** Record the booted application (called once from the HTTP entry point). */
export function setApplication(application: Application): void {
  instance = application
}

/** The booted application. Throws if accessed before {@link setApplication} has run. */
export function app(): Application {
  if (instance === null) {
    throw new Error('The application has not been bootstrapped yet.')
  }
  return instance
}
`

const supportView = `/**
 * The view helper — the Laravel \`view()\` helper equivalent. Builds a {@link ViewEngine} from every
 * \`.mason\` template under resources/views (dotted view names, e.g. \`auth/login.mason\` -> \`auth.login\`),
 * shares the app name, and injects the per-request data every page needs: the CSRF token, the signed-in
 * user, the flashed status message, validation errors, and an \`old()\` accessor for form repopulation.
 */
import { getSession } from '@mason/session'
import { ViewEngine } from '@mason/view'

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { currentUser } from './auth.js'

import type { Request } from '@mason/http'

/** The app name baked in at scaffold time; shared with every view. */
const APP_NAME = '{{name}}'

let engine: ViewEngine | undefined

/** The resources/views directory of the running app. */
function viewsRoot(): string {
  return join(process.cwd(), 'resources', 'views')
}

/** Turn an absolute template path into its dotted view name (\`auth/login.mason\` -> \`auth.login\`). */
function viewName(file: string, root: string): string {
  return relative(root, file).replace(/\\.mason$/, '').split(sep).join('.')
}

/** Every \`.mason\` file under \`dir\`, recursively. */
function masonFilesIn(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...masonFilesIn(full))
    else if (entry.name.endsWith('.mason')) found.push(full)
  }
  return found
}

/** Build (once) the engine with every view registered under its dotted name. */
function viewEngine(): ViewEngine {
  if (engine === undefined) {
    const root = viewsRoot()
    const built = new ViewEngine()
    built.share({ appName: APP_NAME })
    for (const file of masonFilesIn(root)) {
      built.register(viewName(file, root), readFileSync(file, 'utf8'))
    }
    engine = built
  }
  return engine
}

/** Render a view by dotted name, injecting the per-request data (csrf, user, errors, old, status). */
export function view(
  request: Request,
  name: string,
  data: Record<string, unknown> = {},
): string {
  const session = getSession(request)
  const errors = session?.get<Record<string, string>>('errors') ?? {}
  const old = (key: string, fallback = ''): unknown => {
    const value = session?.getOldInput(key)
    return value === null || value === undefined ? fallback : value
  }
  return viewEngine().render(name, {
    csrf: session?.token() ?? '',
    user: currentUser(request),
    status: session?.get<string>('status') ?? null,
    errors,
    old,
    ...data,
  })
}
`

const supportForms = `/**
 * Form helpers — flash validation errors and old input back to the session so a redirect can
 * repopulate the form (the Laravel \`back()->withErrors()->withInput()\` convention).
 */
import type { Request } from '@mason/http'
import type { Session } from '@mason/session'
import type { Validator } from '@mason/validation'

/** Fields never flashed back to the browser. */
const NEVER_FLASH = ['password', 'password_confirmation', '_token']

/** Flash a validator's first error per field, plus the (sanitised) old input, onto the session. */
export function flashErrors(session: Session, validator: Validator, request: Request): void {
  const bag = validator.errors()
  const flat: Record<string, string> = {}
  for (const field of bag.keys()) flat[field] = bag.first(field)
  session.flash('errors', flat)
  session.flashInput(request.except(NEVER_FLASH))
}

/** Flash a single field error plus the given old input — for checks the validator cannot express. */
export function flashError(
  session: Session,
  errors: Record<string, string>,
  input: Record<string, unknown>,
): void {
  session.flash('errors', errors)
  session.flashInput(input)
}
`

const middlewareAuthenticate = `/**
 * The \`authenticate\` route middleware — the Laravel \`auth\` middleware for web routes. Guests are
 * redirected to the login page instead of receiving a 401. The current user is resolved upstream by
 * the ShareCurrentUser global middleware.
 */
import { Response } from '@mason/http'

import { currentUser } from '../../Support/auth.js'

import type { Middleware } from '@mason/http'

/** Require an authenticated user, redirecting guests to \`/login\`. */
export function authenticate(): Middleware {
  return async (request, next) => {
    if (currentUser(request) === null) return Response.redirectTo('/login')
    return next(request)
  }
}
`

const middlewareGuest = `/**
 * The \`guest\` route middleware — the Laravel \`RedirectIfAuthenticated\` middleware. Already
 * authenticated users are bounced from the login/register pages to their dashboard.
 */
import { Response } from '@mason/http'

import { currentUser } from '../../Support/auth.js'

import type { Middleware } from '@mason/http'

/** Allow only guests, redirecting authenticated users to \`/dashboard\`. */
export function guest(): Middleware {
  return async (request, next) => {
    if (currentUser(request) !== null) return Response.redirectTo('/dashboard')
    return next(request)
  }
}
`

const middlewareShareCurrentUser = `/**
 * The ShareCurrentUser global middleware — resolves the signed-in user once per request from the
 * session id and attaches a view-safe copy to the request (read via \`currentUser()\`). Runs after the
 * session middleware so every downstream layer (routes, controllers, views) sees the auth state.
 */
import { getSession } from '@mason/session'

import { DB } from '../../Providers/AppServiceProvider.js'
import { AUTH_USER } from '../../Support/auth.js'

import type { AuthUser } from '../../Support/auth.js'
import type { Application } from '@mason/core'
import type { Connection } from '@mason/database'
import type { Middleware } from '@mason/http'

/** Build the middleware, closing over the booted application to resolve the database connection. */
export function shareCurrentUser(application: Application): Middleware {
  return async (request, next) => {
    const session = getSession(request)
    const id = session?.get<number | string>('auth.id') ?? null
    if (id === null) return next(request)

    const db = application.make<Connection>(DB)
    const row = await db.table('users').where('id', id).first()
    if (row === null) return next(request)

    const user: AuthUser = {
      id: Number(row['id']),
      name: String(row['name'] ?? ''),
      email: String(row['email'] ?? ''),
      email_verified_at: (row['email_verified_at'] as string | null) ?? null,
      created_at: (row['created_at'] as string | null) ?? null,
      updated_at: (row['updated_at'] as string | null) ?? null,
    }
    return next(request.withAttribute(AUTH_USER, user))
  }
}
`

const dashboardController = `/**
 * The dashboard — the protected landing area after sign-in. Guarded by the \`authenticate\` middleware,
 * so \`currentUser()\` is always present here.
 */
import { Response } from '@mason/http'

import { Controller } from './Controller.js'
import { view } from '../../Support/view.js'

import type { Request } from '@mason/http'

export class DashboardController extends Controller {
  /** GET /dashboard — render the authenticated dashboard. */
  index(request: Request): Response {
    return Response.html(view(request, 'dashboard'))
  }
}
`

const registeredUserController = `/**
 * Registration — the Laravel Breeze \`RegisteredUserController\` equivalent. Shows the form and creates
 * the user (hashing the password with scrypt), then signs them in and sends them to the dashboard.
 */
import { SessionGuard } from '@mason/auth'
import { Response } from '@mason/http'
import { getSession } from '@mason/session'
import { Validator } from '@mason/validation'

import { Controller } from '../Controller.js'
import { DB } from '../../../Providers/AppServiceProvider.js'
import { HASHER, SESSION_MANAGER, USER_PROVIDER } from '../../../Providers/AuthServiceProvider.js'
import { app } from '../../../Support/container.js'
import { flashError, flashErrors } from '../../../Support/forms.js'
import { view } from '../../../Support/view.js'

import type { UserProvider } from '@mason/auth'
import type { Connection } from '@mason/database'
import type { Hasher } from '@mason/encryption'
import type { Request } from '@mason/http'
import type { SessionManager } from '@mason/session'

export class RegisteredUserController extends Controller {
  /** GET /register — show the registration form. */
  create(request: Request): Response {
    return Response.html(view(request, 'auth.register'))
  }

  /** POST /register — validate, create the user, sign in, and redirect to the dashboard. */
  async store(request: Request): Promise<Response> {
    const session = getSession(request)
    if (session === undefined) return Response.redirectTo('/register')

    const validator = Validator.make(request.all(), {
      name: 'required|string|max:255',
      email: 'required|email|max:255',
      password: 'required|string|min:8|confirmed',
    })
    if (validator.fails()) {
      flashErrors(session, validator, request)
      return Response.redirectTo('/register')
    }

    const name = request.string('name')
    const email = request.string('email')
    const password = request.string('password')

    const db = app().make<Connection>(DB)
    const taken = await db.table('users').where('email', email).exists()
    if (taken) {
      flashError(session, { email: 'That email address is already registered.' }, { name, email })
      return Response.redirectTo('/register')
    }

    const hasher = app().make<Hasher>(HASHER)
    const now = new Date().toISOString()
    const id = Number(
      await db.table('users').insertGetId({
        name,
        email,
        email_verified_at: null,
        password: hasher.make(password),
        remember_token: null,
        created_at: now,
        updated_at: now,
      }),
    )

    const guard = new SessionGuard(app().make<UserProvider>(USER_PROVIDER), session)
    await guard.loginUsingId(id)
    session.regenerate(app().make<SessionManager>(SESSION_MANAGER).newId())
    session.flash('status', 'Welcome aboard! Your account is ready.')

    return Response.redirectTo('/dashboard')
  }
}
`

const authenticatedSessionController = `/**
 * Login + logout — the Laravel Breeze \`AuthenticatedSessionController\` equivalent. Uses the
 * @mason/auth SessionGuard to attempt credentials, regenerates the session on login (thwarting
 * fixation), and invalidates it on logout.
 */
import { SessionGuard } from '@mason/auth'
import { Response } from '@mason/http'
import { getSession } from '@mason/session'
import { Validator } from '@mason/validation'

import { Controller } from '../Controller.js'
import { USER_PROVIDER, SESSION_MANAGER } from '../../../Providers/AuthServiceProvider.js'
import { app } from '../../../Support/container.js'
import { flashError, flashErrors } from '../../../Support/forms.js'
import { view } from '../../../Support/view.js'

import type { UserProvider } from '@mason/auth'
import type { Request } from '@mason/http'
import type { SessionManager } from '@mason/session'

export class AuthenticatedSessionController extends Controller {
  /** GET /login — show the login form. */
  create(request: Request): Response {
    return Response.html(view(request, 'auth.login'))
  }

  /** POST /login — validate, attempt the credentials, and redirect to the dashboard on success. */
  async store(request: Request): Promise<Response> {
    const session = getSession(request)
    if (session === undefined) return Response.redirectTo('/login')

    const validator = Validator.make(request.all(), {
      email: 'required|email',
      password: 'required|string',
    })
    if (validator.fails()) {
      flashErrors(session, validator, request)
      return Response.redirectTo('/login')
    }

    const email = request.string('email')
    const password = request.string('password')

    const guard = new SessionGuard(app().make<UserProvider>(USER_PROVIDER), session)
    if (!(await guard.attempt({ email, password }))) {
      flashError(session, { email: 'These credentials do not match our records.' }, { email })
      return Response.redirectTo('/login')
    }

    session.regenerate(app().make<SessionManager>(SESSION_MANAGER).newId())
    return Response.redirectTo('/dashboard')
  }

  /** POST /logout — log the user out and invalidate the session. */
  destroy(request: Request): Response {
    const session = getSession(request)
    if (session !== undefined) {
      new SessionGuard(app().make<UserProvider>(USER_PROVIDER), session).logout()
      session.invalidate(app().make<SessionManager>(SESSION_MANAGER).newId())
    }
    return Response.redirectTo('/')
  }
}
`

const publicIndexMason = `/**
 * The HTTP entry point — the public/index.php equivalent. Bootstraps the application, registers the
 * global middleware (session, CSRF, and current-user sharing), builds the router from the web routes,
 * and serves it over node:http.
 */
import { env } from '@mason/core'
import { HttpKernel, Router, serve } from '@mason/http'
import { startSession, verifyCsrfToken } from '@mason/session'

import { createApplication } from '../src/bootstrap/app.js'
import { shareCurrentUser } from '../src/app/Http/Middleware/ShareCurrentUser.js'
import { SESSION_MANAGER } from '../src/app/Providers/AuthServiceProvider.js'
import { setApplication } from '../src/app/Support/container.js'
import { registerWebRoutes } from '../src/routes/web.js'

import type { SessionManager } from '@mason/session'

async function bootstrap(): Promise<void> {
  const app = await createApplication()
  setApplication(app)

  const manager = app.make<SessionManager>(SESSION_MANAGER)

  const router = new Router()
  registerWebRoutes(router)

  const kernel = new HttpKernel(router, {
    container: app,
    middleware: [startSession(manager), verifyCsrfToken({ cookie: false }), shareCurrentUser(app)],
  })

  const port = Number(env('PORT', '3000'))
  await serve(kernel, port)
  console.log(\`{{name}} is running at http://localhost:\${String(port)}\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

// ── SPA frontends (Vue / React via @mason/vite) ─────────────────────────────────

const routesWebSpa = `/**
 * Web routes — the routes/web.ts equivalent. Serves the SPA at "/", the JSON endpoint the frontend
 * fetches at "/api/message", and a fallback that serves Vite's built assets from public/build (the
 * Vite dev server serves them during development).
 */
import { NotFoundHttpException, Response } from '@mason/http'

import { existsSync, statSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'

import { HomeController } from '../app/Http/Controllers/HomeController.js'

import type { Request, Router } from '@mason/http'

const BUILD_DIR = join(process.cwd(), 'public', 'build')

export function registerWebRoutes(router: Router): void {
  router.get('/', [HomeController, 'index']).name('home')
  router.get('/api/message', [HomeController, 'message']).name('api.message')

  // Mason's kernel only routes — it does not serve static files — so in production the hashed JS/CSS
  // that @mason/vite references need a handler. In development the Vite dev server serves them.
  router.fallback((request: Request) => serveBuildAsset(request))
}

function serveBuildAsset(request: Request): Response {
  const path = request.path()
  if (path !== '/build' && !path.startsWith('/build/')) {
    throw new NotFoundHttpException()
  }
  const relative = path.slice('/build/'.length)
  const target = normalize(join(BUILD_DIR, relative))
  if (target !== BUILD_DIR && !target.startsWith(BUILD_DIR + sep)) {
    throw new NotFoundHttpException()
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new NotFoundHttpException()
  }
  return Response.file(target)
}
`

const homeControllerReact = `/**
 * Serves the React single-page app — renders the HTML shell with the @mason/vite tags and an empty
 * #app mount point; React boots client-side and fetches GET /api/message.
 */
import { Response } from '@mason/http'
import { Vite } from '@mason/vite'

import { join } from 'node:path'

import { Controller } from './Controller.js'

import type { Request } from '@mason/http'

let vite: Vite | undefined

/** Lazily build a Vite helper rooted at the project's public/ directory. */
function assets(): Vite {
  vite ??= new Vite({
    publicDirectory: join(process.cwd(), 'public'),
    buildDirectory: 'build',
    manifestFilename: 'manifest.json',
  })
  return vite
}

export class HomeController extends Controller {
  /** GET / — the HTML shell that boots the React app. */
  index(_request: Request): Response {
    const v = assets()
    const head = \`\${v.reactRefresh()}\${v.tags(['resources/js/app.tsx'])}\`
    return Response.html(shell(head))
  }

  /** GET /api/message — the JSON the frontend fetches on mount. */
  message(_request: Request): Response {
    return Response.json({ message: 'Hello from Mason 👋' })
  }
}

function shell(head: string): string {
  return \`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{name}}</title>
    \${head}
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>\`
}
`

const homeControllerVue = `/**
 * Serves the Vue single-page app — renders the HTML shell with the @mason/vite tags and an empty
 * #app mount point; Vue boots client-side and fetches GET /api/message.
 */
import { Response } from '@mason/http'
import { Vite } from '@mason/vite'

import { join } from 'node:path'

import { Controller } from './Controller.js'

import type { Request } from '@mason/http'

let vite: Vite | undefined

/** Lazily build a Vite helper rooted at the project's public/ directory. */
function assets(): Vite {
  vite ??= new Vite({
    publicDirectory: join(process.cwd(), 'public'),
    buildDirectory: 'build',
    manifestFilename: 'manifest.json',
  })
  return vite
}

export class HomeController extends Controller {
  /** GET / — the HTML shell that boots the Vue app. */
  index(_request: Request): Response {
    const head = assets().tags(['resources/js/app.ts'])
    return Response.html(shell(head))
  }

  /** GET /api/message — the JSON the frontend fetches on mount. */
  message(_request: Request): Response {
    return Response.json({ message: 'Hello from Mason 👋' })
  }
}

function shell(head: string): string {
  return \`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{name}}</title>
    \${head}
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>\`
}
`

const appCss = `:root {
  color-scheme: light dark;
}

body {
  margin: 0;
  font-family: system-ui, sans-serif;
}
`

const reactViteConfig = `import react from '@vitejs/plugin-react'
import laravel from 'laravel-vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [laravel({ input: ['resources/js/app.tsx'], refresh: true }), react()],
})
`

const vueViteConfig = `import vue from '@vitejs/plugin-vue'
import laravel from 'laravel-vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [laravel({ input: ['resources/js/app.ts'], refresh: true }), vue()],
})
`

const reactEntry = `import '../css/app.css'

import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function App() {
  const [message, setMessage] = useState('Loading…')

  useEffect(() => {
    fetch('/api/message')
      .then((response) => response.json() as Promise<{ message: string }>)
      .then((data) => {
        setMessage(data.message)
      })
      .catch(() => {
        setMessage('Could not reach the API.')
      })
  }, [])

  return (
    <main className="card">
      <h1>{{name}}</h1>
      <p>
        A Mason + React app. Edit <code>resources/js/app.tsx</code> and save.
      </p>
      <p>{message}</p>
    </main>
  )
}

const container = document.querySelector('#app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
`

const vueEntry = `import '../css/app.css'

import { createApp } from 'vue'

import App from './App.vue'

createApp(App).mount('#app')
`

const vueApp = `<script setup lang="ts">
import { onMounted, ref } from 'vue'

const message = ref('Loading…')

onMounted(async () => {
  try {
    const response = await fetch('/api/message')
    const data = (await response.json()) as { message: string }
    message.value = data.message
  } catch {
    message.value = 'Could not reach the API.'
  }
})
</script>

<template>
  <main class="card">
    <h1>{{name}}</h1>
    <p>A Mason + Vue app. Edit <code>resources/js/App.vue</code> and save.</p>
    <p>{{ message }}</p>
  </main>
</template>
`

const vueShim = `declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}
`

const reactResourcesTsconfig = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["node"],
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["js"]
}
`

const vueResourcesTsconfig = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["node"],
    "jsx": "preserve",
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["js"]
}
`

// ── API stack ───────────────────────────────────────────────────────────────────

const routesApi = `/**
 * API routes — the routes/api.ts equivalent. Registered under the /api prefix; everything returns JSON.
 */
import { HealthController } from '../app/Http/Controllers/HealthController.js'

import type { Router } from '@mason/http'

export function registerApiRoutes(router: Router): void {
  router.group({ prefix: '/api' }, (routes) => {
    routes.get('/health', [HealthController, 'health']).name('health')
    routes.post('/greet', [HealthController, 'greet']).name('greet')
  })
}
`

const healthController = `/**
 * Health + greeting endpoints — the app/Http/Controllers/HealthController equivalent. Returns JSON
 * via Response.json and demonstrates request validation with @mason/validation.
 */
import { Response } from '@mason/http'
import { Validator } from '@mason/validation'

import { Controller } from './Controller.js'

import type { Request } from '@mason/http'

export class HealthController extends Controller {
  /** GET /api/health — a simple liveness probe. */
  health(_request: Request): Response {
    return Response.json({ status: 'ok', app: '{{name}}', time: new Date().toISOString() })
  }

  /** POST /api/greet — validates a JSON body, then echoes a greeting. */
  greet(request: Request): Response {
    const validator = Validator.make(request.all(), { name: 'required|string|min:1' })
    if (validator.fails()) {
      return Response.json({ errors: validator.errors().all() }, 422)
    }
    const { name } = validator.validate() as { name: string }
    return Response.json({ message: \`Hello, \${name}!\` })
  }
}
`

// ── package.json + README per stack ─────────────────────────────────────────────

const masonPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch public/index.ts",
    "start": "tsx public/index.ts",
    "build": "tsup public/index.ts --format esm --target es2022",
    "artisan": "tsx artisan",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@mason/auth": "{{masonVersion}}",
    "@mason/console": "{{masonVersion}}",
    "@mason/core": "{{masonVersion}}",
    "@mason/database": "{{masonVersion}}",
    "@mason/encryption": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/session": "{{masonVersion}}",
    "@mason/validation": "{{masonVersion}}",
    "@mason/view": "{{masonVersion}}",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsup": "^8.3.5",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^3.0.0"
  }
}
`

const apiPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch public/index.ts",
    "start": "tsx public/index.ts",
    "build": "tsup public/index.ts --format esm --target es2022",
    "artisan": "tsx artisan",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@mason/console": "{{masonVersion}}",
    "@mason/core": "{{masonVersion}}",
    "@mason/database": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/validation": "{{masonVersion}}",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsup": "^8.3.5",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^3.0.0"
  }
}
`

const reactPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch public/index.ts",
    "start": "tsx public/index.ts",
    "build": "tsup public/index.ts --format esm --target es2022",
    "artisan": "tsx artisan",
    "frontend:dev": "vite",
    "frontend:build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@mason/console": "{{masonVersion}}",
    "@mason/core": "{{masonVersion}}",
    "@mason/database": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/vite": "{{masonVersion}}",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@types/react": "^18.3.12",
    "@types/react-dom": "^18.3.1",
    "@vitejs/plugin-react": "^4.3.4",
    "laravel-vite-plugin": "^1.1.1",
    "tsup": "^8.3.5",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }
}
`

const vuePackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch public/index.ts",
    "start": "tsx public/index.ts",
    "build": "tsup public/index.ts --format esm --target es2022",
    "artisan": "tsx artisan",
    "frontend:dev": "vite",
    "frontend:build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@mason/console": "{{masonVersion}}",
    "@mason/core": "{{masonVersion}}",
    "@mason/database": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/vite": "{{masonVersion}}",
    "vue": "^3.5.13",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@vitejs/plugin-vue": "^5.2.1",
    "laravel-vite-plugin": "^1.1.1",
    "tsup": "^8.3.5",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }
}
`

const structureBlurb = `## Structure (Laravel layout, under \`src/\`)

\`\`\`
{{name}}/
├── src/
│   ├── app/
│   │   ├── Http/Controllers/    # base Controller + your controllers
│   │   ├── Models/User.ts       # typed query-builder helper (no Eloquent yet)
│   │   └── Providers/AppServiceProvider.ts
│   ├── bootstrap/{app.ts, providers.ts}
│   ├── config/{app.ts, database.ts}
│   ├── database/{migrations, seeders, factories}/
│   └── routes/                  # web.ts / api.ts + console.ts
├── public/index.ts              # HTTP entry (the public/index.php equivalent)
├── storage/{app, framework, logs}/
├── tests/{Feature, Unit}/
└── artisan                      # console entry — npx tsx artisan <command>
\`\`\`
`

const masonReadme = `# {{name}}

A [Mason](https://github.com/) web application (server-rendered \`.mason\` views), scaffolded with
\`create-mason-app\`. Its directory layout mirrors a fresh Laravel app, rooted under \`src/\`.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npx tsx artisan migrate   # create the SQLite schema (storage/database.sqlite)
npm run dev               # serve on http://localhost:3000
\`\`\`

## Artisan

\`\`\`bash
npx tsx artisan list      # list commands
npx tsx artisan migrate   # run database migrations
npx tsx artisan db:seed   # seed the database
npx tsx artisan inspire   # a closure command example
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@mason/*\` packages are declared at \`{{masonVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Mason monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const apiReadme = `# {{name}}

A [Mason](https://github.com/) JSON API, scaffolded with \`create-mason-app\`. Its directory layout
mirrors a fresh Laravel app, rooted under \`src/\`.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npx tsx artisan migrate
npm run dev               # serve on http://localhost:3000
\`\`\`

## Endpoints

| Method | Path          | Description                            |
| ------ | ------------- | -------------------------------------- |
| GET    | \`/api/health\` | Liveness probe; returns \`{ status }\`.  |
| POST   | \`/api/greet\`  | Validates \`{ name }\`, echoes a hello.  |

## Artisan

\`\`\`bash
npx tsx artisan list      # migrate, db:seed, inspire, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@mason/*\` packages are declared at \`{{masonVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Mason monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const reactReadme = `# {{name}}

A [Mason](https://github.com/) web app with a **Vite + React** frontend, scaffolded with
\`create-mason-app\`. Its directory layout mirrors a fresh Laravel app, rooted under \`src/\`.

## Getting started

Run the Vite dev server and the Mason server side by side:

\`\`\`bash
cp .env.example .env
npm install
npx tsx artisan migrate    # create the SQLite schema
npm run frontend:dev       # Vite — HMR for resources/js/* on :5173
npm run dev                # Mason — serves the shell + /api/message on :3000
\`\`\`

Mason serves an HTML shell with an empty \`<div id="app">\` plus the \`@mason/vite\` tags; React boots
client-side from \`resources/js/app.tsx\` and fetches \`GET /api/message\`. Build for production with
\`npm run frontend:build\`.

## Artisan

\`\`\`bash
npx tsx artisan list       # migrate, db:seed, inspire, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@mason/*\` packages are declared at \`{{masonVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Mason monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const vueReadme = `# {{name}}

A [Mason](https://github.com/) web app with a **Vite + Vue** frontend, scaffolded with
\`create-mason-app\`. Its directory layout mirrors a fresh Laravel app, rooted under \`src/\`.

## Getting started

Run the Vite dev server and the Mason server side by side:

\`\`\`bash
cp .env.example .env
npm install
npx tsx artisan migrate    # create the SQLite schema
npm run frontend:dev       # Vite — HMR for resources/js/* on :5173
npm run dev                # Mason — serves the shell + /api/message on :3000
\`\`\`

Mason serves an HTML shell with an empty \`<div id="app">\` plus the \`@mason/vite\` tags; Vue boots
client-side from \`resources/js/app.ts\` (mounting \`resources/js/App.vue\`) and fetches
\`GET /api/message\`. Build for production with \`npm run frontend:build\`.

## Artisan

\`\`\`bash
npx tsx artisan list       # migrate, db:seed, inspire, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@mason/*\` packages are declared at \`{{masonVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Mason monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

// ── File lists ──────────────────────────────────────────────────────────────────

/** Files identical across every stack (the shared Laravel skeleton rooted under `src/`). */
const sharedCore: readonly TemplateFile[] = [
  { path: '.editorconfig', contents: editorconfig },
  { path: '.gitattributes', contents: gitattributes },
  { path: '.env.example', contents: envExample },
  { path: 'tsconfig.json', contents: tsconfigJson },
  { path: 'artisan', contents: artisanBin },
  { path: 'src/console.ts', contents: consoleEntry },
  { path: 'src/bootstrap/app.ts', contents: bootstrapApp },
  { path: 'src/config/app.ts', contents: configApp },
  { path: 'src/config/auth.ts', contents: configAuth },
  { path: 'src/config/cache.ts', contents: configCache },
  { path: 'src/config/database.ts', contents: configDatabase },
  { path: 'src/config/filesystems.ts', contents: configFilesystems },
  { path: 'src/config/hashing.ts', contents: configHashing },
  { path: 'src/config/logging.ts', contents: configLogging },
  { path: 'src/config/mail.ts', contents: configMail },
  { path: 'src/config/queue.ts', contents: configQueue },
  { path: 'src/config/services.ts', contents: configServices },
  { path: 'src/config/session.ts', contents: configSession },
  { path: 'src/app/Http/Controllers/Controller.ts', contents: baseController },
  { path: 'src/app/Models/User.ts', contents: userModel },
  { path: 'src/app/Database/MySqlDriver.ts', contents: mysqlDriver },
  { path: 'src/app/Providers/AppServiceProvider.ts', contents: appServiceProvider },
  {
    path: 'src/database/migrations/0001_01_01_000000_create_users_table.ts',
    contents: migrationCreateUsers,
  },
  { path: 'src/database/seeders/DatabaseSeeder.ts', contents: databaseSeeder },
  { path: 'src/database/factories/UserFactory.ts', contents: userFactory },
  { path: 'src/routes/console.ts', contents: routesConsole },
  { path: 'storage/app/.gitkeep', contents: '' },
  { path: 'storage/framework/cache/.gitkeep', contents: '' },
  { path: 'storage/framework/sessions/.gitkeep', contents: '' },
  { path: 'storage/framework/views/.gitkeep', contents: '' },
  { path: 'storage/logs/.gitkeep', contents: '' },
  { path: 'tests/Feature/ExampleTest.ts', contents: featureTest },
  { path: 'tests/Unit/ExampleTest.ts', contents: unitTest },
]

/**
 * The `mason` web stack: server-rendered `.mason` templates via the {@link ViewEngine}, plus a
 * beautiful landing page, full session authentication (register / login / logout), and a protected
 * dashboard — the Laravel Breeze starter, baked in.
 */
const masonFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: masonPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: masonReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProvidersMason },
  { path: 'public/index.ts', contents: publicIndexMason },
  { path: 'src/routes/web.ts', contents: routesWebMason },
  // Providers + auth wiring.
  { path: 'src/app/Providers/AuthServiceProvider.ts', contents: authServiceProvider },
  { path: 'src/app/Auth/DatabaseUserProvider.ts', contents: databaseUserProvider },
  // Support helpers (app() accessor, view(), forms, current user).
  { path: 'src/app/Support/auth.ts', contents: supportAuth },
  { path: 'src/app/Support/container.ts', contents: supportContainer },
  { path: 'src/app/Support/view.ts', contents: supportView },
  { path: 'src/app/Support/forms.ts', contents: supportForms },
  // Middleware.
  { path: 'src/app/Http/Middleware/Authenticate.ts', contents: middlewareAuthenticate },
  { path: 'src/app/Http/Middleware/RedirectIfAuthenticated.ts', contents: middlewareGuest },
  { path: 'src/app/Http/Middleware/ShareCurrentUser.ts', contents: middlewareShareCurrentUser },
  // Controllers.
  { path: 'src/app/Http/Controllers/HomeController.ts', contents: homeControllerMason },
  { path: 'src/app/Http/Controllers/DashboardController.ts', contents: dashboardController },
  {
    path: 'src/app/Http/Controllers/Auth/RegisteredUserController.ts',
    contents: registeredUserController,
  },
  {
    path: 'src/app/Http/Controllers/Auth/AuthenticatedSessionController.ts',
    contents: authenticatedSessionController,
  },
  // Views (layout + landing + auth + dashboard).
  { path: 'resources/views/layouts/app.mason', contents: layoutMason },
  { path: 'resources/views/welcome.mason', contents: welcomeMason },
  { path: 'resources/views/auth/login.mason', contents: loginMason },
  { path: 'resources/views/auth/register.mason', contents: registerMason },
  { path: 'resources/views/dashboard.mason', contents: dashboardMason },
]

/** The React web stack: a Vite-bundled React SPA served through the `@mason/vite` glue. */
const reactFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: reactPackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: reactReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'public/index.ts', contents: publicIndexWeb },
  { path: 'src/routes/web.ts', contents: routesWebSpa },
  { path: 'src/app/Http/Controllers/HomeController.ts', contents: homeControllerReact },
  { path: 'vite.config.ts', contents: reactViteConfig },
  { path: 'resources/js/app.tsx', contents: reactEntry },
  { path: 'resources/css/app.css', contents: appCss },
  { path: 'resources/tsconfig.json', contents: reactResourcesTsconfig },
]

/** The Vue web stack: a Vite-bundled Vue SPA served through the `@mason/vite` glue. */
const vueFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: vuePackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: vueReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'public/index.ts', contents: publicIndexWeb },
  { path: 'src/routes/web.ts', contents: routesWebSpa },
  { path: 'src/app/Http/Controllers/HomeController.ts', contents: homeControllerVue },
  { path: 'vite.config.ts', contents: vueViteConfig },
  { path: 'resources/js/app.ts', contents: vueEntry },
  { path: 'resources/js/App.vue', contents: vueApp },
  { path: 'resources/js/shims-vue.d.ts', contents: vueShim },
  { path: 'resources/css/app.css', contents: appCss },
  { path: 'resources/tsconfig.json', contents: vueResourcesTsconfig },
]

/** The API stack: a JSON API with request validation (no frontend). */
const apiFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: apiPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: apiReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'public/index.ts', contents: publicIndexApi },
  { path: 'src/routes/api.ts', contents: routesApi },
  { path: 'src/app/Http/Controllers/HealthController.ts', contents: healthController },
]

/**
 * Resolve the ordered file list for a `stack` + web `frontend`. The `api` stack ignores `frontend`;
 * the `web` stack maps `mason` → server-rendered views, and `vue`/`react` → a Vite-bundled SPA.
 * {@link scaffold} writes these (with placeholders replaced) under the target directory.
 */
export function templatesFor(stack: Stack, frontend: Frontend): readonly TemplateFile[] {
  if (stack === 'api') return apiFiles
  if (frontend === 'vue') return vueFiles
  if (frontend === 'react') return reactFiles
  return masonFiles
}

/**
 * The starter templates, embedded as DATA so the bundled CLI is fully self-contained (no template
 * files shipped alongside `dist/`). Each stack maps to an ordered list of `{ path, contents }` files
 * whose `contents` carry `{{name}}` / `{{plinthVersion}}` placeholders that {@link scaffold} replaces.
 *
 * The generated tree keeps all code under `src/` (the TypeScript compilation root), in lowercase,
 * kebab-case folders and files: `controllers/`, `middleware/`, `providers/`, `models/`, `commands/`,
 * `support/`, `auth/`, `bootstrap/`, `config/`, `database/{migrations,seeders,factories}`,
 * `resources/` (views and frontend sources), `routes/`, the HTTP entry `server.ts` and the console entry
 * `console.ts`. Static files (`public/`), runtime data (`storage/`) and `tests/` stay at the project root.
 * It targets the real public APIs of `@plinthjs/core`, `@plinthjs/http`, `@plinthjs/console`,
 * `@plinthjs/database`, `@plinthjs/view`, `@plinthjs/vite`, and `@plinthjs/validation`, so a freshly
 * scaffolded app boots, migrates, and runs `plinth`.
 */

/** A single file to write during scaffolding: a project-relative `path` and its `contents`. */
export interface TemplateFile {
  /** The path of the file relative to the new project's root (POSIX-style separators). */
  readonly path: string
  /** The file contents, possibly containing `{{name}}` / `{{plinthVersion}}` placeholders. */
  readonly contents: string
}

/** The two starter stacks the scaffolder can generate. */
export type Stack = 'web' | 'api'

/**
 * The web frontend flavour: server-rendered `.html` templates (the {@link ViewEngine} path), or a
 * Vite-bundled Vue / React single-page app served through the `@plinthjs/vite` glue. Ignored for the
 * `api` stack.
 */
export type Frontend = 'html' | 'vue' | 'react'

/** The database the generated app is configured for (its default `DB_CONNECTION`). */
export type Database = 'sqlite' | 'mysql' | 'mariadb'

/**
 * The default published-range used for the generated app's `@plinthjs/*` dependencies. These packages
 * must be published to the registry for `npm install` to resolve them; for in-monorepo dogfooding the
 * CLI's `--link` flag rewrites this placeholder to `workspace:*` instead.
 */
export const PLINTH_DEP_RANGE = '^0.1.0'

/** The placeholder used in templates for the `@plinthjs/*` dependency range. */
export const PLINTH_VERSION_PLACEHOLDER = '{{plinthVersion}}'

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

*.css diff=css
*.html diff=html
*.md diff=markdown

package-lock.json -diff
pnpm-lock.yaml -diff
yarn.lock -diff
`

const envExample = `# The HTTP port the dev server listens on.
PORT=3000

# Reverse proxies allowed to set X-Forwarded-* headers: a comma list of their IPs, or * for any.
# Leave empty when the app is reachable directly; req.ip() is then the socket address.
TRUSTED_PROXIES=

# Application.
APP_NAME={{name}}
APP_ENV=local
APP_DEBUG=true
APP_KEY=change-me-to-a-random-secret
APP_URL=http://localhost:3000

APP_LOCALE=en
APP_FALLBACK_LOCALE=en

APP_MAINTENANCE_DRIVER=file

# LOG_CHANNEL: stack, single, daily or stderr (stack fans out to the channels in LOG_STACK,
# e.g. LOG_STACK=single,stderr).
LOG_CHANNEL=stack
LOG_STACK=single
LOG_LEVEL=debug

# Database.
# The default is SQLite (zero-config, via node:sqlite). To use MySQL, set
# DB_CONNECTION=mysql and fill in the connection details below (the app ships a
# mysql2-backed driver), then run: npx plinth migrate
DB_CONNECTION=sqlite
# DB_DATABASE means different things per driver: a FILE PATH for sqlite
# (storage/database.sqlite) and a DATABASE NAME for mysql/mariadb (e.g. my_app).
# Supported drivers: sqlite, mysql, mariadb. Any other driver (such as pgsql) throws at boot.
DB_DATABASE=storage/database.sqlite
# The table that records which migrations ran. Set this if the database is shared with another
# application that already has a migrations table.
# DB_MIGRATIONS_TABLE=migrations

# MySQL / MariaDB (used when DB_CONNECTION=mysql or mariadb).
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USERNAME=root
DB_PASSWORD=

# Sessions.
SESSION_DRIVER=file
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
SESSION_PATH=/
SESSION_DOMAIN=null

# Broadcasting, filesystem, cache & queue.
BROADCAST_CONNECTION=log
FILESYSTEM_DISK=local
QUEUE_CONNECTION=sync

CACHE_STORE=file
# CACHE_PREFIX=

# Redis (used when a redis-backed cache/session/queue store is configured).
REDIS_HOST=127.0.0.1
REDIS_PASSWORD=null
REDIS_PORT=6379

# Mail.
MAIL_MAILER=log
MAIL_SCHEME=null
MAIL_HOST=127.0.0.1
MAIL_PORT=2525
MAIL_USERNAME=null
MAIL_PASSWORD=null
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
  "include": ["src", "tests"],
  "exclude": ["src/resources"]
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

/** Keeps a storage directory in git while ignoring its runtime contents. */
const storageGitignore = `*
!.gitignore
`

const robotsTxt = `User-agent: *
Allow: /
`

// ── src/bootstrap, src/config (shared) ──────────────────────────────────────────

const bootstrapApp = `/**
 * Create and bootstrap the application. Merges the config tree,
 * constructs the Application (container + config + provider lifecycle), registers and boots the
 * service providers, and returns the ready application. Shared by the HTTP entry (src/server.ts)
 * and the console entry (plinth).
 */
import './env.js'

import { Application } from '@plinthjs/core'

import appConfig from '../config/app.js'
import authConfig from '../config/auth.js'
import cacheConfig from '../config/cache.js'
import databaseConfig from '../config/database.js'
import filesystemsConfig from '../config/filesystems.js'
import hashingConfig from '../config/hashing.js'
import loggingConfig from '../config/logging.js'
import mailConfig from '../config/mail.js'
import queueConfig from '../config/queue.js'
import redisConfig from '../config/redis.js'
import servicesConfig from '../config/services.js'
import sessionConfig from '../config/session.js'
import { providers } from './providers.js'

/**
 * Build a fully-booted {@link Application}. The console entry passes \`runningInConsole: true\`;
 * sources live in \`src/\`, so \`app.configPath()\` and friends resolve under it.
 */
export async function createApplication(
  options: { runningInConsole?: boolean } = {},
): Promise<Application> {
  const app = new Application({
    basePath: process.cwd(),
    srcPath: 'src',
    runningInConsole: options.runningInConsole ?? false,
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
      redis: redisConfig,
      services: servicesConfig,
      session: sessionConfig,
    },
  })

  await app.bootstrapWith(providers)

  return app
}

/**
 * Fail closed when serving in production without an APP_KEY - the conventional "No application encryption
 * key has been specified" guard. The HTTP entries call this (the console does not, so
 * \`plinth key:generate\` can still run on a keyless app).
 */
export function ensureAppKey(app: Application): void {
  if (
    app.config.string('app.env', 'production') === 'production' &&
    app.config.string('app.key', '') === ''
  ) {
    throw new Error(
      'APP_KEY is not set. Run \`npx plinth key:generate\` (or set APP_KEY in .env) before serving in production.',
    )
  }
}
`

const bootstrapEnv = `/**
 * Loads the .env file into process.env - the usual dotenv step. Imported first by
 * bootstrap/app.ts (before any config module is evaluated) so \`env()\` reads the .env values. Real
 * environment variables take precedence over the file, and a missing .env is fine (defaults apply).
 */
import { loadDotenv } from '@plinthjs/core'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

try {
  // loadDotenv remembers quoted values, so ZIP="00123" stays a string when read through env().
  loadDotenv(readFileSync(join(process.cwd(), '.env'), 'utf8'))
} catch {
  // No .env file (or it could not be read) - fall back to the real environment + config defaults.
}
`

const bootstrapRouterWeb = `/**
 * Build the application's HTTP router - registers the web routes onto a fresh {@link Router}. Shared
 * by the route:list console command (the HTTP entry builds its own router with middleware).
 */
import { Router } from '@plinthjs/http'

import { registerWebRoutes } from '../routes/web.js'

export function buildRouter(): Router {
  const router = new Router()
  registerWebRoutes(router)
  return router
}
`

const bootstrapRouterApi = `/**
 * Build the application's HTTP router - registers the API routes onto a fresh {@link Router}. Shared
 * by the route:list console command (the HTTP entry builds its own router with middleware).
 */
import { Router } from '@plinthjs/http'

import { registerApiRoutes } from '../routes/api.js'

export function buildRouter(): Router {
  const router = new Router()
  registerApiRoutes(router)
  return router
}
`

const mailServiceProvider = `/**
 * Binds the {@link MailManager} under {@link MAIL}, built from config/mail.ts. \`MAIL_MAILER\` picks the
 * default mailer (\`log\` prints messages, \`array\` keeps them in memory, \`smtp\`, \`sendmail\`, \`postmark\`,
 * \`resend\`, \`mailgun\` and \`ses\` deliver them, \`failover\` and \`roundrobin\` combine several), and
 * \`MAIL_FROM_ADDRESS\` / \`MAIL_FROM_NAME\` set the sender for messages that name none. Every mailer is
 * built from its entry in config/mail.ts.
 */
import { ServiceProvider } from '@plinthjs/core'
import { MailManager } from '@plinthjs/mail'

import type { MailerConfig } from '@plinthjs/mail'

/** The container token the {@link MailManager} is bound under. */
export const MAIL = Symbol.for('app.mail')

export class MailServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(MAIL, (): MailManager => this.makeManager())
  }

  private makeManager(): MailManager {
    const config = this.app.config
    const name = config.string('mail.from.name', '')
    return new MailManager({
      default: config.string('mail.default', 'log'),
      config: config.get<Record<string, MailerConfig>>('mail.mailers', {}),
      from: {
        address: config.string('mail.from.address', 'hello@example.com'),
        ...(name === '' ? {} : { name }),
      },
    })
  }
}
`

const cacheServiceProvider = `/**
 * Binds the {@link CacheManager} under {@link CACHE}, built from config/cache.ts. \`CACHE_STORE\` picks
 * the default store (\`file\` out of the box). The \`database\` store reuses the application's database
 * connection. The \`redis\` store uses the connection named in config/redis.ts (REDIS_HOST, REDIS_PORT,
 * REDIS_PASSWORD, REDIS_CACHE_DB), opened on first use and closed when a console command ends.
 */
import { CacheManager } from '@plinthjs/cache'
import { ServiceProvider } from '@plinthjs/core'
import { RedisManager } from '@plinthjs/redis'

import { DB, onShutdown } from './app-service-provider.js'

import type { CacheStoreConfig } from '@plinthjs/cache'
import type { Connection } from '@plinthjs/database'
import type { RedisConnectionConfig } from '@plinthjs/redis'

/** The container token the {@link CacheManager} is bound under. */
export const CACHE = Symbol.for('app.cache')

export class CacheServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(CACHE, (): CacheManager => this.makeManager())
  }

  private makeManager(): CacheManager {
    const config = this.app.config
    return new CacheManager({
      default: config.string('cache.default', 'file'),
      config: config.get<Record<string, CacheStoreConfig>>('cache.stores', {}),
      connections: {
        database: () => this.app.make<Connection>(DB),
        redis: (name) => this.redis().connection(name ?? 'cache'),
      },
    })
  }

  private redisManager: RedisManager | undefined

  /** The Redis manager, built from config/redis.ts on first use. */
  private redis(): RedisManager {
    if (this.redisManager !== undefined) return this.redisManager
    const config = this.app.config
    const connections: Record<string, RedisConnectionConfig> = {}
    const raw = config.get<Record<string, Record<string, unknown>>>('redis.connections', {})
    for (const [name, entry] of Object.entries(raw)) {
      const password = entry['password']
      const username = entry['username']
      connections[name] = {
        host: String(entry['host'] ?? '127.0.0.1'),
        port: Number(entry['port'] ?? 6379),
        db: Number(entry['db'] ?? 0),
        ...(typeof password === 'string' && password !== '' ? { password } : {}),
        ...(typeof username === 'string' && username !== '' ? { username } : {}),
      }
    }
    const manager = new RedisManager({ default: config.string('redis.default', 'default'), connections })
    onShutdown(() => manager.disconnectAll())
    this.redisManager = manager
    return manager
  }
}
`

const bootstrapProviders = `/**
 * The application's service providers. Add your providers
 * here; createApplication() registers (then boots) them in order.
 */
import { AppServiceProvider } from '../providers/app-service-provider.js'
import { CacheServiceProvider } from '../providers/cache-service-provider.js'
import { MailServiceProvider } from '../providers/mail-service-provider.js'

import type { ServiceProviderClass } from '@plinthjs/core'

export const providers: ServiceProviderClass[] = [
  AppServiceProvider,
  CacheServiceProvider,
  MailServiceProvider,
]
`

const bootstrapProvidersPlinth = `/**
 * The application's service providers. Add your providers
 * here; createApplication() registers (then boots) them in order. The AuthServiceProvider binds the
 * password hasher, session manager, and database-backed user provider that power authentication.
 */
import { AppServiceProvider } from '../providers/app-service-provider.js'
import { AuthServiceProvider } from '../providers/auth-service-provider.js'
import { CacheServiceProvider } from '../providers/cache-service-provider.js'
import { MailServiceProvider } from '../providers/mail-service-provider.js'

import type { ServiceProviderClass } from '@plinthjs/core'

export const providers: ServiceProviderClass[] = [
  AppServiceProvider,
  AuthServiceProvider,
  CacheServiceProvider,
  MailServiceProvider,
]
`

const configApp = `/**
 * Application configuration. Read via the container's Config, e.g.
 * \`app.config.get('app.name')\`.
 */
import { env } from '@plinthjs/core'

export default {
  name: env('APP_NAME', '{{name}}'),
  env: env('APP_ENV', 'production'),
  debug: env('APP_DEBUG', false),
  url: env('APP_URL', 'http://localhost'),
  timezone: 'UTC',
  locale: env('APP_LOCALE', 'en'),
  fallbackLocale: env('APP_FALLBACK_LOCALE', 'en'),
  key: env('APP_KEY', ''),
  cipher: 'aes-256-gcm',
  previousKeys: String(env('APP_PREVIOUS_KEYS', '') ?? '')
    .split(',')
    .filter((key) => key !== ''),
  maintenance: {
    driver: env('APP_MAINTENANCE_DRIVER', 'file'),
  },
}
`

const configDatabase = `/**
 * Database configuration.
 *
 * The default connection is SQLite via Node's built-in node:sqlite (zero native dependencies), so a
 * freshly scaffolded app runs with no setup. A full MySQL/MariaDB connection is configured and ready:
 * set DB_CONNECTION=mysql in your .env and the app's mysql2-backed driver
 * (src/database/mysql-driver.ts) takes over - migrations and queries use the MySQL SQL grammar.
 */
import { env } from '@plinthjs/core'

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

  // Change it (DB_MIGRATIONS_TABLE) when this app shares a database with another tool that
  // already has a \`migrations\` table.
  migrations: env('DB_MIGRATIONS_TABLE', 'migrations'),
}
`

const configAuth = `/**
 * Authentication configuration. Defines the default guard, the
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

const configRedis = `/**
 * Redis configuration. Each entry under connections is one Redis server and database; the cache
 * store reads the connection named by REDIS_CACHE_CONNECTION (default: cache).
 */
import { env } from '@plinthjs/core'

const connection = (database: number) => ({
  host: env('REDIS_HOST', '127.0.0.1'),
  port: env('REDIS_PORT', 6379),
  password: env('REDIS_PASSWORD', null),
  username: env('REDIS_USERNAME', null),
  db: database,
})

export default {
  default: 'default',

  connections: {
    default: connection(Number(env('REDIS_DB', 0))),
    cache: connection(Number(env('REDIS_CACHE_DB', 1))),
  },
}
`

const configCache = `/**
 * Cache configuration.
 */
import { env } from '@plinthjs/core'

export default {
  default: env('CACHE_STORE', 'file'),

  // Each store is built from its \`driver\`: array, file, null, redis, database, memcached,
  // dynamodb, mongodb or failover. \`redis\` and \`database\` stores get their connection from the
  // \`connections\` resolvers you pass to the CacheManager (see the cache docs).
  stores: {
    array: { driver: 'array' },
    file: { driver: 'file', path: 'storage/framework/cache/data' },
    null: { driver: 'null' },
    database: { driver: 'database', table: 'cache', connection: env('DB_CACHE_CONNECTION') },
    redis: { driver: 'redis', connection: env('REDIS_CACHE_CONNECTION', 'default'), prefix: env('CACHE_PREFIX', 'plinth_cache_') },
    memcached: {
      driver: 'memcached',
      prefix: env('CACHE_PREFIX', 'plinth_cache_'),
      servers: [{ host: env('MEMCACHED_HOST', '127.0.0.1'), port: 11211, weight: 100 }],
    },
    failover: { driver: 'failover', stores: ['database', 'array'] },
  },

  prefix: env('CACHE_PREFIX', 'plinth_cache_'),
}
`

const configFilesystems = `/**
 * Filesystem configuration.
 */
import { env } from '@plinthjs/core'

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
 * Logging configuration.
 */
import { env } from '@plinthjs/core'

export default {
  default: env('LOG_CHANNEL', 'stack'),

  channels: {
    stack: {
      driver: 'stack',
      channels: String(env('LOG_STACK', 'single')).split(','),
      ignoreExceptions: false,
    },
    single: { driver: 'single', path: 'storage/logs/plinth.log', level: env('LOG_LEVEL', 'debug') },
    daily: {
      driver: 'daily',
      path: 'storage/logs/plinth.log',
      level: env('LOG_LEVEL', 'debug'),
      days: 14,
    },
    stderr: { driver: 'stderr', level: env('LOG_LEVEL', 'debug') },
  },
}
`

const configMail = `/**
 * Mail configuration.
 */
import { env } from '@plinthjs/core'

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
    sendmail: { transport: 'sendmail', path: env('MAIL_SENDMAIL_PATH', '/usr/sbin/sendmail') },
    postmark: {
      transport: 'postmark',
      token: env('POSTMARK_API_KEY', null),
      messageStreamId: env('POSTMARK_MESSAGE_STREAM_ID', null),
    },
    resend: { transport: 'resend', key: env('RESEND_API_KEY', null) },
    mailgun: {
      transport: 'mailgun',
      domain: env('MAILGUN_DOMAIN', null),
      secret: env('MAILGUN_SECRET', null),
      endpoint: env('MAILGUN_ENDPOINT', 'api.mailgun.net'),
    },
    ses: {
      transport: 'ses',
      key: env('AWS_ACCESS_KEY_ID', null),
      secret: env('AWS_SECRET_ACCESS_KEY', null),
      token: env('AWS_SESSION_TOKEN', null),
      region: env('AWS_DEFAULT_REGION', 'us-east-1'),
    },
    // Tries each mailer in order; one that fails is skipped for \`retryAfter\` seconds.
    failover: { transport: 'failover', mailers: ['postmark', 'mailgun', 'sendmail'], retryAfter: 60 },
    // Spreads mail across the listed mailers.
    roundrobin: { transport: 'roundrobin', mailers: ['ses', 'postmark'], retryAfter: 60 },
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
 * Queue configuration.
 */
import { env } from '@plinthjs/core'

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
 * Third-party service credentials. Add entries as you wire up
 * external services, e.g.:
 *
 *   import { env } from '@plinthjs/core'
 *   export default {
 *     mailgun: { domain: env('MAILGUN_DOMAIN', null), secret: env('MAILGUN_SECRET', null) },
 *   }
 */
export default {}
`

const configSession = `/**
 * Session configuration.
 */
import { env } from '@plinthjs/core'

export default {
  driver: env('SESSION_DRIVER', 'file'),
  lifetime: env('SESSION_LIFETIME', 120),
  expireOnClose: false,
  encrypt: env('SESSION_ENCRYPT', false),
  files: 'storage/framework/sessions',
  connection: env('SESSION_CONNECTION', null),
  table: 'sessions',
  cookie: env('SESSION_COOKIE', 'plinth_session'),
  path: env('SESSION_PATH', '/'),
  domain: env('SESSION_DOMAIN', null),
  secure: env('SESSION_SECURE_COOKIE', false),
  httpOnly: true,
  sameSite: 'lax',
}
`

const configHashing = `/**
 * Hashing configuration. Plinth hashes passwords with scrypt (a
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

// ── src/database (MySQL driver - used when DB_CONNECTION=mysql) ──────────────

const mysqlDriver = `/**
 * A MySQL/MariaDB {@link Driver} for @plinthjs/database, backed by the \`mysql2\` client. The framework
 * stays dependency-free, so the actual database client lives here in the application; @plinthjs/database
 * supplies the MySQL SQL grammar. Only loaded when DB_CONNECTION=mysql (or mariadb) - SQLite apps
 * never touch \`mysql2\`.
 *
 * Install the client (already in package.json): \`npm install mysql2\`.
 */
import { createRequire } from 'node:module'

import type { Binding, Driver, Row, StatementResult } from '@plinthjs/database'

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
      createPool(
        options: MySqlConfig & { waitForConnections: boolean; connectionLimit: number },
      ): MySqlPool
    }
    this.pool = mysql.createPool({ ...config, waitForConnections: true, connectionLimit: 10 })
  }

  async select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    const [rows] = await this.pool.query(sql, bindings.map(toMysqlValue))
    return rows as Row[]
  }

  async statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult> {
    const [result] = await this.pool.query(sql, bindings.map(toMysqlValue))
    const header = result as MySqlResultHeader
    return { changes: header.affectedRows ?? 0, lastInsertId: header.insertId ?? 0 }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

/** Matches an ISO-8601 datetime (what \`new Date().toISOString()\` produces). */
const ISO_DATETIME = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})?$/

/**
 * Normalise a binding for MySQL. The app stores timestamps as ISO-8601 strings (portable, and what
 * SQLite's TEXT columns take), but MySQL's DATETIME/TIMESTAMP columns reject the \`T\`/\`Z\` form - so
 * an ISO string (or a Date) is converted to MySQL's \`YYYY-MM-DD HH:MM:SS\` (UTC). Everything else
 * passes through untouched; \`mysql2\` handles numbers, booleans, bigints, buffers, and null itself.
 */
function toMysqlValue(value: Binding): Binding {
  if (value instanceof Date) return formatDateTime(value)
  if (typeof value === 'string' && ISO_DATETIME.test(value)) return formatDateTime(new Date(value))
  return value
}

/** Format a {@link Date} as a UTC \`YYYY-MM-DD HH:MM:SS\` MySQL datetime literal. */
function formatDateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}
`

// ── src (shared: base controller, model, provider) ──────────────────────────

const baseController = `/**
 * The base controller all application controllers extend Extend it to share behaviour across your controllers.
 */
import { Controller as PlinthController } from '@plinthjs/http'

export abstract class Controller extends PlinthController {}
`

const userModel = `/**
 * The User model. Here a "model" is a
 * thin, typed helper over @plinthjs/database's query builder. Use it as:
 *   const user = await users(db).where('email', email).first()
 */
import type { Connection, QueryBuilder } from '@plinthjs/database'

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
 * The application's primary service provider.
 * Binds the database {@link Connection} as a container singleton so controllers, commands, and
 * seeders can resolve it via \`app.make(DB)\`. The connection is built from config/database.ts: the
 * default is SQLite (zero-config), and setting DB_CONNECTION=mysql swaps in the mysql2-backed driver.
 */
import { ServiceProvider } from '@plinthjs/core'
import { Connection, sqliteConnection } from '@plinthjs/database'
import { ExceptionHandler, EXCEPTION_HANDLER } from '@plinthjs/http'
import { handlersFromConfig, Logger } from '@plinthjs/logging'

import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { MySqlDriver } from '../database/mysql-driver.js'

/** The container token the database {@link Connection} is bound under. */
export const DB = Symbol.for('app.db')

/** The container token the application {@link Logger} is bound under. */
export const LOGGER = Symbol.for('app.logger')

/** The connection built by the provider, captured so console commands can close it and exit cleanly. */
let activeConnection: Connection | null = null

/**
 * Close the active database connection if one was opened. The console entry calls this after running
 * a command so a pooled driver (e.g. MySQL) does not keep the process alive. A no-op for commands
 * that never touched the database.
 */
export async function closeDatabase(): Promise<void> {
  for (const hook of shutdownHooks.splice(0)) hook()
  if (activeConnection !== null) {
    const connection = activeConnection
    activeConnection = null
    await connection.close()
  }
}

const shutdownHooks: Array<() => void> = []

/** Run \`hook\` when a console command ends (e.g. to close a Redis connection that would keep it alive). */
export function onShutdown(hook: () => void): void {
  shutdownHooks.push(hook)
}

export class AppServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(DB, (): Connection => this.makeConnection())
    this.app.singleton(LOGGER, (): Logger => this.makeLogger())
    this.app.singleton(EXCEPTION_HANDLER, (): ExceptionHandler => this.makeExceptionHandler())
  }

  /**
   * Build the application {@link Logger} from config/logging, honouring LOG_CHANNEL
   * (single, daily, stderr or stack) so unhandled errors and \`Log\` calls land where it says. The HTTP kernel resolves
   * {@link EXCEPTION_HANDLER}, which reports through this logger.
   */
  private makeLogger(): Logger {
    const config = this.app.config
    // LOG_CHANNEL picks the channel (single, daily, stderr or stack); an unknown name throws.
    const handlers = handlersFromConfig(
      {
        default: config.string('logging.default', 'single'),
        channels: config.get<Record<string, Record<string, unknown>>>('logging.channels', {}),
      },
      config.string('logging.default', 'single'),
    )
    return new Logger('app', handlers)
  }

  /**
   * Build the {@link ExceptionHandler}: \`debug\` from config/app so local renders detailed messages
   * and production a generic 500, and a report sink that writes every unhandled error to the logger
   *.
   */
  private makeExceptionHandler(): ExceptionHandler {
    const handler = new ExceptionHandler(this.app.config.boolean('app.debug', false))
    const logger = this.app.make<Logger>(LOGGER)
    handler.reportUsing((error: unknown) => {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
      logger.error(message)
    })
    return handler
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
    if (driver !== 'sqlite' && driver !== 'mysql' && driver !== 'mariadb') {
      throw new Error(
        \`Unsupported database driver [\${driver}] for connection [\${name}]. This app ships sqlite, mysql and mariadb drivers; add a driver in AppServiceProvider.buildConnection() to use another.\`,
      )
    }

    activeConnection = this.buildConnection(driver, connection)
    return activeConnection
  }

  /** Construct the concrete {@link Connection} for a driver + its config block. */
  private buildConnection(driver: string, connection: Record<string, unknown>): Connection {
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

    // SQLite (the zero-config default) - ensure the parent directory exists, then open the file.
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
 * Create the users, password_reset_tokens, and sessions tables.
 */
import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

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

    await schema.create('password_reset_tokens', (table) => {
      table.string('email').primary()
      table.string('token')
      table.timestamp('created_at').nullable()
    })

    await schema.create('sessions', (table) => {
      table.string('id').primary()
      table.foreignId('user_id').nullable()
      table.string('ip_address', 45).nullable()
      table.text('user_agent').nullable()
      table.text('payload')
      table.integer('last_activity')
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('sessions')
    await schema.dropIfExists('password_reset_tokens')
    await schema.dropIfExists('users')
  }
}
`

const migrationCreateCache = `/**
 * Create the cache table. Backs the database cache store (config/cache.ts) and, through it, atomic
 * locks. \`expires_at\` is the expiry in epoch milliseconds, \`null\` for a value that never expires.
 */
import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('cache', (table) => {
      table.string('cache_key').primary()
      table.longText('value')
      table.bigInteger('expires_at').nullable()
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('cache')
  }
}
`

const migrationCreateJobs = `/**
 * Create the jobs, job_batches, and failed_jobs tables. Backs the database queue connection
 * (config/queue.ts), job batching, and the failed-job log.
 */
import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('jobs', (table) => {
      table.id()
      table.string('queue')
      table.text('payload')
      table.integer('attempts').unsigned()
      table.integer('reserved_at').unsigned().nullable()
      table.integer('available_at').unsigned()
      table.integer('created_at').unsigned()
    })

    await schema.create('job_batches', (table) => {
      table.string('id').primary()
      table.string('name')
      table.integer('total_jobs')
      table.integer('pending_jobs')
      table.integer('failed_jobs')
      table.text('failed_job_ids')
      table.text('options').nullable()
      table.integer('cancelled_at').nullable()
      table.integer('created_at')
      table.integer('finished_at').nullable()
    })

    await schema.create('failed_jobs', (table) => {
      table.id()
      table.string('uuid').unique()
      table.text('connection')
      table.text('queue')
      table.text('payload')
      table.text('exception')
      // Most frameworks default this to CURRENT_TIMESTAMP; Plinth's Blueprint has no useCurrent(), so the
      // queue writes the timestamp explicitly when recording a failure.
      table.timestamp('failed_at').nullable()
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('failed_jobs')
    await schema.dropIfExists('job_batches')
    await schema.dropIfExists('jobs')
  }
}
`

const databaseSeeder = `/**
 * The root database seeder. Inserts records (via the user factory).
 */
import { Seeder } from '@plinthjs/database'

import { makeUser } from '../factories/user-factory.js'

import type { Connection } from '@plinthjs/database'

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

const databaseSeederPlinth = `/**
 * The root database seeder. Creates a ready-to-use demo account with
 * a scrypt-hashed password so you can sign in immediately:
 *
 *   Email:    test@example.com
 *   Password: password
 *
 * The login page is pre-filled with these credentials. Run it with: npx plinth db:seed
 */
import { Seeder } from '@plinthjs/database'
import { Hasher } from '@plinthjs/encryption'

import type { Connection } from '@plinthjs/database'

/** The seeded demo account, pre-filled on the login form (see src/resources/views/auth/login.html). */
export const DEMO_EMAIL = 'test@example.com'
export const DEMO_PASSWORD = 'password'

export class DatabaseSeeder extends Seeder {
  async run(connection: Connection): Promise<void> {
    const exists = await connection.table('users').where('email', DEMO_EMAIL).exists()
    if (exists) return

    const now = new Date().toISOString()
    await connection.table('users').insert({
      name: 'Test User',
      email: DEMO_EMAIL,
      email_verified_at: now,
      password: new Hasher().make(DEMO_PASSWORD),
      remember_token: null,
      created_at: now,
      updated_at: now,
    })
  }
}
`

const userFactory = `/**
 * The user factory. Plinth is dependency-free (no
 * Faker), so this generates simple sequential data; pass overrides to customise any field.
 */
import type { Row } from '@plinthjs/database'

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

// ── src/routes/console + plinth (shared) ───────────────────────────────────────

const consoleMigrationsHelper = `/**
 * Discover the application's migrations - the loader shared by the migrate / rollback / status
 * commands. Scans src/database/migrations, dynamic-imports each file, and returns ordered
 * {@link MigrationEntry} records (the file name without extension is the migration name).
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { Migrator } from '@plinthjs/database'

import { app } from '../support/container.js'

import type { Connection, Migration, MigrationEntry } from '@plinthjs/database'

/**
 * A {@link Migrator} that records migrations in the table named by \`database.migrations\`
 * (DB_MIGRATIONS_TABLE, default \`migrations\`). Point it at a table of its own when this
 * app shares a database with another tool that already owns a \`migrations\` table.
 */
export function makeMigrator(db: Connection): Migrator {
  return new Migrator(db, { table: app().config.string('database.migrations', 'migrations') })
}

/** Load every migration under src/database/migrations, sorted by file name (timestamp order). */
export async function loadMigrations(): Promise<MigrationEntry[]> {
  const dir = join(process.cwd(), 'src', 'database', 'migrations')
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.ts') || file.endsWith('.js'))
    .sort()

  const entries: MigrationEntry[] = []
  for (const file of files) {
    const loaded = (await import(pathToFileURL(join(dir, file)).href)) as {
      default: new () => Migration
    }
    entries.push({ name: file.slice(0, file.lastIndexOf('.')), migration: new loaded.default() })
  }
  return entries
}
`

const migrateCommand = `import { Command } from '@plinthjs/console'

import { DB } from '../providers/app-service-provider.js'
import { app } from '../support/container.js'
import { loadMigrations, makeMigrator } from './migrations.js'

import type { Connection } from '@plinthjs/database'

/** \`plinth migrate\` - run any pending database migrations. */
export class MigrateCommand extends Command {
  static override signature = 'migrate'
  static override description = 'Run the database migrations'

  override async handle(): Promise<number> {
    const db = app().make<Connection>(DB)
    const ran = await makeMigrator(db).run(await loadMigrations())
    if (ran.length === 0) {
      this.info('Nothing to migrate.')
    } else {
      for (const name of ran) this.line('Migrated: ' + name)
    }
    return 0
  }
}
`

const migrateRollbackCommand = `import { Command } from '@plinthjs/console'

import { DB } from '../providers/app-service-provider.js'
import { app } from '../support/container.js'
import { loadMigrations, makeMigrator } from './migrations.js'

import type { Connection } from '@plinthjs/database'

/** \`plinth migrate:rollback\` - reverse the last batch, or the last N migrations with --step=N. */
export class MigrateRollbackCommand extends Command {
  static override signature = 'migrate:rollback {--step=}'
  static override description = 'Rollback the last database migration batch'

  override async handle(): Promise<number> {
    const db = app().make<Connection>(DB)
    const step = Number(this.option('step'))
    // Same contract as the packaged command and Migrator: no --step means the whole last batch.
    const options = Number.isInteger(step) && step > 0 ? { step } : {}
    const rolledBack = await makeMigrator(db).rollback(await loadMigrations(), options)
    if (rolledBack.length === 0) {
      this.info('Nothing to rollback.')
    } else {
      for (const name of rolledBack) this.line('Rolled back: ' + name)
    }
    return 0
  }
}
`

const migrateStatusCommand = `import { Command } from '@plinthjs/console'

import { DB } from '../providers/app-service-provider.js'
import { app } from '../support/container.js'
import { loadMigrations, makeMigrator } from './migrations.js'

import type { Connection } from '@plinthjs/database'

/** \`plinth migrate:status\` - show which migrations have run. */
export class MigrateStatusCommand extends Command {
  static override signature = 'migrate:status'
  static override description = 'Show the status of each migration'

  override async handle(): Promise<number> {
    const db = app().make<Connection>(DB)
    const ran = new Set(await makeMigrator(db).ran())
    const rows = (await loadMigrations()).map((entry) => [
      ran.has(entry.name) ? 'Yes' : 'No',
      entry.name,
    ])
    if (rows.length === 0) {
      this.info('No migrations found.')
    } else {
      this.table(['Ran?', 'Migration'], rows)
    }
    return 0
  }
}
`

const migrateRefreshCommand = `import { Command } from '@plinthjs/console'

import { DB } from '../providers/app-service-provider.js'
import { app } from '../support/container.js'
import { loadMigrations, makeMigrator } from './migrations.js'

import type { Connection } from '@plinthjs/database'

/** \`plinth migrate:refresh\` - roll back every migration, then run them all again. */
export class MigrateRefreshCommand extends Command {
  static override signature = 'migrate:refresh {--seed}'
  static override description = 'Reset and re-run all migrations'

  override async handle(): Promise<number> {
    const db = app().make<Connection>(DB)
    const migrator = makeMigrator(db)
    const entries = await loadMigrations()

    const rolledBack = await migrator.rollback(entries, Number.MAX_SAFE_INTEGER)
    for (const name of rolledBack) this.line('Rolled back: ' + name)

    const ran = await migrator.run(entries)
    for (const name of ran) this.line('Migrated: ' + name)

    if (this.option('seed') === true) {
      await this.call('db:seed')
    }
    return 0
  }
}
`

const dbSeedCommand = `import { Command } from '@plinthjs/console'
import { runSeeder } from '@plinthjs/database'
import { Str } from '@plinthjs/support'

import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { DB } from '../providers/app-service-provider.js'
import { app } from '../support/container.js'
import { DatabaseSeeder } from '../database/seeders/database-seeder.js'

import type { Connection, Seeder } from '@plinthjs/database'

/** \`plinth db:seed\` - run the DatabaseSeeder, or a specific seeder via --class. */
export class DbSeedCommand extends Command {
  static override signature = 'db:seed {--class=}'
  static override description = 'Seed the database with records'

  override async handle(): Promise<number> {
    const db = app().make<Connection>(DB)
    const seeder = await this.resolveSeeder()
    await runSeeder(db, seeder)
    this.info('Database seeding completed successfully.')
    return 0
  }

  /** Resolve the seeder to run: the named --class (a file in src/database/seeders named after the class in kebab-case) or DatabaseSeeder. */
  private async resolveSeeder(): Promise<Seeder> {
    const name = this.option('class')
    if (typeof name !== 'string' || name === '') return new DatabaseSeeder()

    const file = join(process.cwd(), 'src', 'database', 'seeders', Str.kebab(name) + '.ts')
    const loaded = (await import(pathToFileURL(file).href)) as Record<string, new () => Seeder>
    const SeederClass = loaded[name] ?? loaded['default']
    if (SeederClass === undefined) {
      throw new Error('Seeder [' + name + '] was not found in src/database/seeders.')
    }
    return new SeederClass()
  }
}
`

const keyGenerateCommand = `import { Command } from '@plinthjs/console'

import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** \`plinth key:generate\` - set a fresh random APP_KEY in the .env file. */
export class KeyGenerateCommand extends Command {
  static override signature = 'key:generate'
  static override description = 'Set the application key in the .env file'

  override handle(): number {
    const key = 'base64:' + randomBytes(32).toString('base64')
    const envPath = join(process.cwd(), '.env')

    if (!existsSync(envPath)) {
      this.error('No .env file found. Copy .env.example to .env first.')
      return 1
    }

    const contents = readFileSync(envPath, 'utf8')
    const next = /^APP_KEY=.*$/m.test(contents)
      ? contents.replace(/^APP_KEY=.*$/m, 'APP_KEY=' + key)
      : contents.replace(/\\n?$/, '\\n') + 'APP_KEY=' + key + '\\n'
    writeFileSync(envPath, next)

    this.info('Application key set successfully.')
    return 0
  }
}
`

const routeListCommand = `import { Command } from '@plinthjs/console'

import { buildRouter } from '../bootstrap/router.js'

import type { RouteHandler } from '@plinthjs/http'

/** \`plinth route:list\` - list the application's registered routes. */
export class RouteListCommand extends Command {
  static override signature = 'route:list'
  static override description = 'List all registered routes'

  override handle(): number {
    const routes = buildRouter().getRoutes()
    if (routes.length === 0) {
      this.info('No routes registered.')
      return 0
    }
    const rows = routes.map((route) => [
      route.methods.join('|'),
      route.path,
      route.getName() ?? '',
      actionLabel(route.handler),
    ])
    this.table(['Method', 'URI', 'Name', 'Action'], rows)
    return 0
  }
}

/** A short label for a route's handler: \`Controller@method\`, the class name, or \`Closure\`. */
function actionLabel(handler: RouteHandler): string {
  if (Array.isArray(handler)) {
    const [controller, method] = handler as [{ name: string }, string?]
    return controller.name + '@' + (method ?? '__invoke')
  }
  if (typeof handler === 'function') {
    return handler.name === '' ? 'Closure' : handler.name
  }
  return 'Closure'
}
`

const inspireCommand = `import { Command } from '@plinthjs/console'

/** \`plinth inspire\` - display an inspiring quote (the closure-command example). */
export class InspireCommand extends Command {
  static override signature = 'inspire'
  static override description = 'Display an inspiring quote'

  override handle(): number {
    this.comment('"Simplicity is the ultimate sophistication." - Leonardo da Vinci')
    return 0
  }
}
`

// ── make:* generators ──────────────────────────

const makeControllerCommand = `import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const STUB = \`import { Response } from '@plinthjs/http'

import { Controller } from './controller.js'

import type { Request } from '@plinthjs/http'

export class {{ class }} extends Controller {
  index(request: Request): Response {
    return Response.json({ message: 'Hello from {{ class }}' })
  }
}
\`

const RESOURCE_STUB = \`import { Response } from '@plinthjs/http'

import { Controller } from './controller.js'

import type { Request } from '@plinthjs/http'

export class {{ class }} extends Controller {
  index(request: Request): Response {
    return Response.json({ data: [] })
  }

  store(request: Request): Response {
    return Response.json({ created: true }, 201)
  }

  show(request: Request): Response {
    return Response.json({ id: request.param('id') })
  }

  update(request: Request): Response {
    return Response.json({ updated: request.param('id') })
  }

  destroy(request: Request): Response {
    return Response.json({ deleted: request.param('id') })
  }
}
\`

/** \`plinth make:controller {name} {--resource}\` - generate a controller class. */
export class MakeControllerCommand extends GeneratorCommand {
  static override signature = 'make:controller {name} {--resource} {--force}'
  static override description = 'Create a new controller class'

  protected override stub(): string {
    return this.option('resource') === true ? RESOURCE_STUB : STUB
  }

  protected override getPath(name: string): string {
    return 'src/controllers/' + Str.kebab(name) + '.ts'
  }

  protected override replacements(name: string): Record<string, string> {
    return { class: Str.studly(name) }
  }

  protected override type(): string {
    return 'Controller'
  }
}
`

const makeModelCommand = `import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const STUB = \`import type { Connection, QueryBuilder } from '@plinthjs/database'

/** The shape of a row in the \\\`{{ table }}\\\` table. */
export interface {{ class }} {
  id: number
  created_at: string | null
  updated_at: string | null
}

/** The table backing the {{ class }} model. */
export const {{ constant }}_TABLE = '{{ table }}'

/** A query builder scoped to the {{ table }} table. */
export function {{ plural }}(db: Connection): QueryBuilder {
  return db.table({{ constant }}_TABLE)
}
\`

/** \`plinth make:model {name}\` - generate a typed query-builder model helper. */
export class MakeModelCommand extends GeneratorCommand {
  static override signature = 'make:model {name} {--force}'
  static override description = 'Create a new model'

  protected override stub(): string {
    return STUB
  }

  protected override getPath(name: string): string {
    return 'src/models/' + Str.kebab(name) + '.ts'
  }

  protected override replacements(name: string): Record<string, string> {
    const klass = Str.studly(name)
    const table = Str.snake(Str.plural(name))
    return {
      class: klass,
      table,
      plural: Str.camel(Str.plural(name)),
      constant: Str.snake(name).toUpperCase(),
    }
  }

  protected override type(): string {
    return 'Model'
  }
}
`

const makeMigrationCommand = `import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const CREATE_STUB = \`import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('{{ table }}', (table) => {
      table.id()
      table.timestamps()
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('{{ table }}')
  }
}
\`

const UPDATE_STUB = \`import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.table('{{ table }}', (table) => {
      // ...
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.table('{{ table }}', (table) => {
      // ...
    })
  }
}
\`

const BLANK_STUB = \`import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    // ...
  }

  async down(schema: Schema): Promise<void> {
    // ...
  }
}
\`

/** \`plinth make:migration {name} {--create=table}\` - generate a timestamped migration. */
export class MakeMigrationCommand extends GeneratorCommand {
  static override signature = 'make:migration {name} {--create=} {--table=} {--force}'
  static override description = 'Create a new migration file'

  protected override stub(): string {
    if (this.tableName() === '') return BLANK_STUB
    // --table=x alone alters an existing table; --create=x (or --create --table) creates it.
    return this.isCreate() ? CREATE_STUB : UPDATE_STUB
  }

  protected override getPath(name: string): string {
    return 'src/database/migrations/' + timestamp() + '_' + Str.snake(name) + '.ts'
  }

  protected override replacements(): Record<string, string> {
    return { table: this.tableName() }
  }

  protected override type(): string {
    return 'Migration'
  }

  /** Whether the migration creates its table: --create was given with a table name. */
  private isCreate(): boolean {
    const create = this.option('create')
    return typeof create === 'string' && create !== ''
  }

  /** The target table from --create or --table (empty when neither is given). */
  private tableName(): string {
    const create = this.option('create')
    if (typeof create === 'string' && create !== '') return create
    const table = this.option('table')
    return typeof table === 'string' ? table : ''
  }
}

/** A migration timestamp prefix (YYYY_MM_DD_HHMMSS), giving a stable ordering. */
function timestamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return (
    String(now.getFullYear()) +
    '_' +
    pad(now.getMonth() + 1) +
    '_' +
    pad(now.getDate()) +
    '_' +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds())
  )
}
`

const makeSeederCommand = `import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const STUB = \`import { Seeder } from '@plinthjs/database'

import type { Connection } from '@plinthjs/database'

export class {{ class }} extends Seeder {
  async run(connection: Connection): Promise<void> {
    // await connection.table('users').insert({ ... })
  }
}
\`

/** \`plinth make:seeder {name}\` - generate a database seeder. */
export class MakeSeederCommand extends GeneratorCommand {
  static override signature = 'make:seeder {name} {--force}'
  static override description = 'Create a new seeder class'

  protected override stub(): string {
    return STUB
  }

  protected override getPath(name: string): string {
    return 'src/database/seeders/' + Str.kebab(name) + '.ts'
  }

  protected override replacements(name: string): Record<string, string> {
    return { class: Str.studly(name) }
  }

  protected override type(): string {
    return 'Seeder'
  }
}
`

const makeMiddlewareCommand = `import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const STUB = \`import type { Middleware } from '@plinthjs/http'

/** The {{ class }} middleware. */
export function {{ camel }}(): Middleware {
  return async (request, next) => {
    // ... before
    const response = await next(request)
    // ... after
    return response
  }
}
\`

/** \`plinth make:middleware {name}\` - generate an HTTP middleware. */
export class MakeMiddlewareCommand extends GeneratorCommand {
  static override signature = 'make:middleware {name} {--force}'
  static override description = 'Create a new middleware'

  protected override stub(): string {
    return STUB
  }

  protected override getPath(name: string): string {
    return 'src/middleware/' + Str.kebab(name) + '.ts'
  }

  protected override replacements(name: string): Record<string, string> {
    return { class: Str.studly(name), camel: Str.camel(name) }
  }

  protected override type(): string {
    return 'Middleware'
  }
}
`

const routesConsole = `/**
 * Console routes. Registers the
 * application's console commands on the kernel. Database-aware commands resolve services through the
 * \`app()\` helper, which the console entry binds before dispatch.
 */
import { DbSeedCommand } from '../commands/db-seed-command.js'
import { InspireCommand } from '../commands/inspire-command.js'
import { KeyGenerateCommand } from '../commands/key-generate-command.js'
import { MakeControllerCommand } from '../commands/make-controller-command.js'
import { MakeMiddlewareCommand } from '../commands/make-middleware-command.js'
import { MakeMigrationCommand } from '../commands/make-migration-command.js'
import { MakeModelCommand } from '../commands/make-model-command.js'
import { MakeSeederCommand } from '../commands/make-seeder-command.js'
import { MigrateCommand } from '../commands/migrate-command.js'
import { MigrateRefreshCommand } from '../commands/migrate-refresh-command.js'
import { MigrateRollbackCommand } from '../commands/migrate-rollback-command.js'
import { MigrateStatusCommand } from '../commands/migrate-status-command.js'
import { RouteListCommand } from '../commands/route-list-command.js'

import type { Kernel } from '@plinthjs/console'

/** Register the application's console commands on the given kernel. */
export function registerConsole(kernel: Kernel): void {
  kernel
    .register(MigrateCommand)
    .register(MigrateRollbackCommand)
    .register(MigrateStatusCommand)
    .register(MigrateRefreshCommand)
    .register(DbSeedCommand)
    .register(RouteListCommand)
    .register(KeyGenerateCommand)
    .register(InspireCommand)
    .register(MakeControllerCommand)
    .register(MakeModelCommand)
    .register(MakeMigrationCommand)
    .register(MakeSeederCommand)
    .register(MakeMiddlewareCommand)
}
`

const consoleEntry = `/**
 * The console application entry. Boots the application, wires
 * the command kernel (from routes/console.ts), and dispatches the argv command. Invoked by the \`plinth\` command (@plinthjs/cli), which runs it with tsx.
 */
import { createKernel, Output, StdinInput } from '@plinthjs/console'

import { closeDatabase } from './providers/app-service-provider.js'
import { setApplication } from './support/container.js'
import { createApplication } from './bootstrap/app.js'
import { registerConsole } from './routes/console.js'

const app = await createApplication({ runningInConsole: true })
setApplication(app)

const kernel = createKernel()
registerConsole(kernel)

// Output.forStdout() redraws progress bars and spinners in place on a terminal and prints plain
// lines when output is piped.
const output = Output.forStdout()

// StdinInput reads answers from the terminal; when stdin is not a TTY (CI, pipes) every prompt
// falls back to its default instead of hanging.
process.exitCode = await kernel.run(process.argv.slice(2), output, new StdinInput())

// Close the database connection (if one was opened) so a pooled driver like MySQL lets the
// process exit instead of hanging on an open connection.
await closeDatabase()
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

import { makeUser } from '../../src/database/factories/user-factory.js'

describe('UserFactory', () => {
  it('builds a user with the expected fields', () => {
    const user = makeUser({ name: 'Ada' })
    expect(user['name']).toBe('Ada')
    expect(String(user['email'])).toContain('@')
  })
})
`

// ── HTTP entry (src/server.ts) ────────────────────────────────────────────────

const publicIndexWeb = `/**
 * The HTTP entry point. Bootstraps the application, builds the
 * router from the web routes, and serves it over node:http.
 */
import { env } from '@plinthjs/core'
import { gracefulShutdown, HttpKernel, Router, securityHeaders, serve } from '@plinthjs/http'

import { createApplication, ensureAppKey } from './bootstrap/app.js'
import { closeDatabase } from './providers/app-service-provider.js'
import { setApplication } from './support/container.js'
import { registerWebRoutes } from './routes/web.js'

async function bootstrap(): Promise<void> {
  const app = await createApplication()
  setApplication(app)
  ensureAppKey(app)

  const router = new Router()
  registerWebRoutes(router)

  const production = app.config.string('app.env', 'production') === 'production'
  const kernel = new HttpKernel(router, {
    container: app,
    middleware: [securityHeaders({ hsts: production })],
  })
  const port = Number(env('PORT', '3000'))
  // Only honour X-Forwarded-* headers from proxies you list ('*' trusts every peer).
  const proxies = String(env('TRUSTED_PROXIES', '')).trim()
  const trustedProxies = proxies === '*' ? true : proxies.split(',').map((entry) => entry.trim()).filter(Boolean)
  const server = await serve(kernel, port, undefined, { trustedProxies })
  gracefulShutdown(server, { onShutdown: closeDatabase })
  console.log(\`{{name}} is running at http://localhost:\${String(port)}\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

const publicIndexApi = `/**
 * The HTTP entry point. Bootstraps the application, builds the
 * router from the API routes, and serves JSON over node:http.
 */
import { env } from '@plinthjs/core'
import { cors, gracefulShutdown, HttpKernel, Router, serve } from '@plinthjs/http'

import { createApplication, ensureAppKey } from './bootstrap/app.js'
import { closeDatabase } from './providers/app-service-provider.js'
import { setApplication } from './support/container.js'
import { forceJson } from './support/http.js'
import { registerApiRoutes } from './routes/api.js'

async function bootstrap(): Promise<void> {
  const app = await createApplication()
  setApplication(app)
  ensureAppKey(app)

  const router = new Router()
  registerApiRoutes(router)

  // cors handles preflight + cross-origin; forceJson makes every error render as JSON, not a redirect.
  const origins = String(env('CORS_ALLOWED_ORIGINS', '*'))
  const kernel = new HttpKernel(router, {
    container: app,
    middleware: [
      cors({ origin: origins === '*' ? '*' : origins.split(',').map((o) => o.trim()) }),
      forceJson(),
    ],
  })
  const port = Number(env('PORT', '3000'))
  // Only honour X-Forwarded-* headers from proxies you list ('*' trusts every peer).
  const proxies = String(env('TRUSTED_PROXIES', '')).trim()
  const trustedProxies = proxies === '*' ? true : proxies.split(',').map((entry) => entry.trim()).filter(Boolean)
  const server = await serve(kernel, port, undefined, { trustedProxies })
  gracefulShutdown(server, { onShutdown: closeDatabase })
  console.log(\`{{name}} API is running at http://localhost:\${String(port)}/api/health\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

// ── PLINTH frontend (server-rendered .html views) ───────────────────────────────

const routesWebPlinth = `/**
 * Web routes. The landing page is public;
 * the dashboard requires authentication; the login/register pages are for guests only. Auth state is
 * shared with every request by the ShareCurrentUser global middleware (see src/server.ts).
 */
import { Response } from '@plinthjs/http'

import { AuthenticatedSessionController } from '../controllers/auth/authenticated-session-controller.js'
import { RegisteredUserController } from '../controllers/auth/registered-user-controller.js'
import { DashboardController } from '../controllers/dashboard-controller.js'
import { HomeController } from '../controllers/home-controller.js'
import { authenticate } from '../middleware/authenticate.js'
import { guest } from '../middleware/redirect-if-authenticated.js'
import { throttleAuth } from '../support/http.js'

import type { Router } from '@plinthjs/http'

export function registerWebRoutes(router: Router): void {
  router.get('/', [HomeController, 'index']).name('home')

  // Health check.
  router.get('/up', (): Response => Response.html('OK')).name('up')

  router
    .get('/dashboard', [DashboardController, 'index'])
    .middleware(authenticate())
    .name('dashboard')

  // Guest-only authentication pages; POSTs are rate-limited.
  router.get('/register', [RegisteredUserController, 'create']).middleware(guest()).name('register')
  router.post('/register', [RegisteredUserController, 'store']).middleware(guest(), throttleAuth())
  router.get('/login', [AuthenticatedSessionController, 'create']).middleware(guest()).name('login')
  router.post('/login', [AuthenticatedSessionController, 'store']).middleware(guest(), throttleAuth())

  router
    .post('/logout', [AuthenticatedSessionController, 'destroy'])
    .middleware(authenticate())
    .name('logout')
}
`

const homeControllerPlinth = `/**
 * Serves the welcome page. Renders the
 * src/resources/views/welcome.html template (which extends layouts/app) through the shared view helper,
 * so the navigation reflects whether the visitor is signed in.
 */
import { Controller } from './controller.js'
import { view } from '../support/view.js'

import type { Request, Response } from '@plinthjs/http'

export class HomeController extends Controller {
  /** GET / - render the marketing landing page. */
  index(request: Request): Response {
    return view(request, 'welcome')
  }
}
`

const welcomePlinth = `@extends('layouts.app')

@section('content')
  <section class="hero">
    <span class="eyebrow">Built on Plinth, for TypeScript</span>
    <h1>Ship your idea on <span class="grad">{{ appName }}</span>.</h1>
    <p class="lead">
      A dependency-free TypeScript framework with batteries included: routing, an expressive query
      builder, server-rendered views, and authentication - all wired up and ready to go.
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
      <p>Register, login, logout and a protected dashboard ship out of the box - sessions and scrypt password hashing included.</p>
    </article>
    <article class="feature">
      <div class="feature-icon">🗄️</div>
      <h3>Expressive data layer</h3>
      <p>A fluent query builder over SQLite (via <code>node:sqlite</code>) with migrations, seeders, and factories. Zero native deps.</p>
    </article>
    <article class="feature">
      <div class="feature-icon">⚡</div>
      <h3>Plinth console</h3>
      <p>Run <code>npx plinth migrate</code>, scaffold commands, and automate tasks with a familiar console kernel.</p>
    </article>
  </section>
@endsection
`

// ── PLINTH auth views (layout + login + register + dashboard) ────────────────────

const layoutPlinth = `<!doctype html>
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
      .demo-note {
        margin-bottom: 1.4rem; padding: 0.75rem 0.9rem; border-radius: 0.6rem;
        border: 1px dashed var(--border); background: rgba(34, 211, 238, 0.07);
        color: var(--muted); font-size: 0.85rem; line-height: 1.5;
      }
      .demo-note strong { color: var(--text); }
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
    <footer class="footer">Built with Plinth - the dependency-free TypeScript framework.</footer>
  </body>
</html>
`

const loginPlinth = `@extends('layouts.app')

@section('content')
  <div class="auth-wrap">
    <div class="card">
      <h1>Welcome back</h1>
      <p class="sub">Sign in to your {{ appName }} account.</p>
      <div class="demo-note">
        <strong>Demo account</strong> - pre-filled below. Run <code>npx plinth db:seed</code> once to create it.<br />
        <code>{{ demoEmail }}</code> / <code>{{ demoPassword }}</code>
      </div>
      <form method="POST" action="/login">
        <input type="hidden" name="_token" value="{{ csrf }}" />
        <div class="field">
          <label for="email">Email</label>
          <input id="email" type="email" name="email" value="{{ old('email', demoEmail) }}" autocomplete="email" autofocus />
          @if (errors.email)
            <span class="error">{{ errors.email }}</span>
          @endif
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" type="password" name="password" value="{{ demoPassword }}" autocomplete="current-password" />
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

const registerPlinth = `@extends('layouts.app')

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

const dashboardPlinth = `@extends('layouts.app')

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
      <code>authenticate</code> middleware. Edit <code>src/resources/views/dashboard.html</code> to build out your app.
    </p>
  </div>
@endsection
`

// ── PLINTH auth wiring (providers, user provider, middleware, controllers, helpers) ──

const authServiceProvider = `/**
 * Wires authentication services into the container.
 * Binds the password hasher (scrypt), the session manager (file-backed sessions in
 * storage/framework/sessions), and the database-backed user provider used by the auth guards.
 */
import { ServiceProvider } from '@plinthjs/core'
import { Hasher } from '@plinthjs/encryption'
import { DatabaseSessionStore, FileSessionStore, SessionManager } from '@plinthjs/session'

import { resolve } from 'node:path'

import { DatabaseUserProvider } from '../auth/database-user-provider.js'
import { DB } from './app-service-provider.js'

import type { Connection } from '@plinthjs/database'
import type { SessionStore } from '@plinthjs/session'

/** Container token for the password {@link Hasher}. */
export const HASHER = Symbol.for('app.hasher')
/** Container token for the {@link SessionManager}. */
export const SESSION_MANAGER = Symbol.for('app.session.manager')
/** Container token for the authentication user provider. */
export const USER_PROVIDER = Symbol.for('app.auth.provider')

export class AuthServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(HASHER, () => new Hasher())

    this.app.singleton(SESSION_MANAGER, () => new SessionManager(this.makeSessionStore()))

    this.app.singleton(
      USER_PROVIDER,
      () => new DatabaseUserProvider(this.app.make<Connection>(DB), this.app.make<Hasher>(HASHER)),
    )
  }

  /** Build the session store for the configured SESSION_DRIVER (\`file\` default, or \`database\`). */
  private makeSessionStore(): SessionStore {
    const config = this.app.config
    const lifetimeSeconds = config.integer('session.lifetime', 120) * 60
    if (config.string('session.driver', 'file') === 'database') {
      return new DatabaseSessionStore(this.app.make<Connection>(DB), {
        table: config.string('session.table', 'sessions'),
        lifetimeSeconds,
      })
    }
    return new FileSessionStore(resolve(config.string('session.files', 'storage/framework/sessions')))
  }
}
`

const databaseUserProvider = `/**
 * A database-backed {@link UserProvider}
 * query builder. Resolves users from the \`users\` table and verifies passwords through the scrypt
 * {@link Hasher}, returning the framework's {@link GenericUser} so the auth guards can consume them.
 */
import { GenericUser } from '@plinthjs/auth'

import { timingSafeEqual } from 'node:crypto'

import type { Authenticatable, Credentials, UserProvider } from '@plinthjs/auth'
import type { Connection } from '@plinthjs/database'
import type { Hasher } from '@plinthjs/encryption'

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
    await this.db
      .table('users')
      .where('id', user.getAuthIdentifier())
      .update({ remember_token: token })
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
 * Authentication helpers shared across the app. {@link auth} resolves the session guard for a
 * request (login/logout/attempt); {@link currentUser} reads the user the ShareCurrentUser middleware
 * resolved once per request.
 */
import { SessionGuard } from '@plinthjs/auth'
import { session } from '@plinthjs/session'

import { USER_PROVIDER } from '../providers/auth-service-provider.js'
import { app } from './container.js'

import type { UserProvider } from '@plinthjs/auth'
import type { Request } from '@plinthjs/http'

/** The session guard for this request - the familiar \`auth()\` helper (\`auth()->attempt()\`, etc.). */
export function auth(request: Request): SessionGuard {
  return new SessionGuard(app().make<UserProvider>(USER_PROVIDER), session(request))
}

/** Request-attribute key holding the signed-in user (or absent for a guest). */
export const AUTH_USER = 'plinth.auth.user'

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
 * A tiny application accessor. The HTTP entry point sets the
 * booted application once; controllers and other request-time code resolve services from it.
 */
import { DB } from '../providers/app-service-provider.js'

import type { Application } from '@plinthjs/core'
import type { Connection } from '@plinthjs/database'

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

/** The database connection - the typed \`DB::connection()\` accessor (no \`app().make<Connection>(DB)\`). */
export function db(): Connection {
  return app().make<Connection>(DB)
}
`

const supportView = `/**
 * The view helper. Builds a {@link ViewEngine} from every
 * \`.html\` template under src/resources/views (dotted view names, e.g. \`auth/login.html\` -> \`auth.login\`),
 * shares the app name, and injects the per-request data every page needs: the CSRF token, the signed-in
 * user, the flashed status message, validation errors, and an \`old()\` accessor for form repopulation.
 */
import { getSession } from '@plinthjs/session'
import { Response } from '@plinthjs/http'
import { ViewEngine } from '@plinthjs/view'

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { currentUser } from './auth.js'

import type { Request } from '@plinthjs/http'

/** The app name baked in at scaffold time; shared with every view. */
const APP_NAME = '{{name}}'

let engine: ViewEngine | undefined

/** The src/resources/views directory of the running app. */
function viewsRoot(): string {
  return join(process.cwd(), 'src', 'resources', 'views')
}

/** Turn an absolute template path into its dotted view name (\`auth/login.html\` -> \`auth.login\`). */
function viewName(file: string, root: string): string {
  return relative(root, file)
    .replace(/\\.html$/, '')
    .split(sep)
    .join('.')
}

/** Every \`.html\` file under \`dir\`, recursively. */
function viewFilesIn(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...viewFilesIn(full))
    else if (entry.name.endsWith('.html')) found.push(full)
  }
  return found
}

/**
 * Whether compiled views may be cached for the process lifetime. On in production; off everywhere
 * else so editing a \`.html\` file reflects on the next request without restarting the server.
 */
function cacheViews(): boolean {
  return process.env['APP_ENV'] === 'production'
}

/** Build the engine with every view registered under its dotted name (rebuilt per request in dev). */
function viewEngine(): ViewEngine {
  if (engine !== undefined && cacheViews()) return engine
  const root = viewsRoot()
  const built = new ViewEngine()
  built.share({ appName: APP_NAME })
  for (const file of viewFilesIn(root)) {
    built.register(viewName(file, root), readFileSync(file, 'utf8'))
  }
  engine = built
  return built
}

/**
 * Render a view by dotted name into an HTML {@link Response}, injecting the per-request data every
 * page needs (csrf, user, errors, old, status). Returns a Response so controllers just
 * \`return view(request, 'welcome')\` - the familiar \`view()\` helper.
 */
export function view(request: Request, name: string, data: Record<string, unknown> = {}): Response {
  const session = getSession(request)
  const errors = session?.get<Record<string, string>>('errors') ?? {}
  const old = (key: string, fallback = ''): unknown => {
    const value = session?.getOldInput(key)
    return value === null || value === undefined ? fallback : value
  }
  return Response.html(
    viewEngine().render(name, {
      csrf: session?.token() ?? '',
      user: currentUser(request),
      status: session?.get<string>('status') ?? null,
      errors,
      old,
      ...data,
    }),
  )
}
`

const supportHttp = `/**
 * HTTP response helpers - the familiar \`redirect()\` / \`back()\` globals. Chain
 * \`.withErrors()\`/\`.withInput()\`/\`.with()\` on the result; the session middleware flashes them for
 * the next request, so a failed form just \`return redirect('/login').withErrors({ ... })\`.
 */
import { Response, throttle } from '@plinthjs/http'
import { RateLimiter } from '@plinthjs/rate-limiter'

import type { Middleware, Request } from '@plinthjs/http'

/** One process-wide limiter shared by every throttle in the app (the \`RateLimiter\` facade analogue). */
const limiter = new RateLimiter()

/**
 * Throttle the auth endpoints by client IP - applied to login/register
 * (5 attempts/minute by default). Returns 429 with \`Retry-After\` once the window is full.
 */
export function throttleAuth(max = 5, decaySeconds = 60): Middleware {
  return throttle({ limiter, max, decaySeconds, key: (req) => \`auth|\${req.ip() ?? 'unknown'}\` })
}

/** Redirect to \`url\` (302 by default) - like a conventional \`redirect(url)\`. */
export function redirect(url: string, status = 302): Response {
  return Response.redirectTo(url, status)
}

/** Redirect back to the previous page (a same-origin \`Referer\`, else \`/\`) - like a conventional \`back()\`. */
export function back(request: Request, status = 302): Response {
  return Response.back(request, '/', status)
}

/**
 * Global middleware for the API stack: make every request negotiate JSON, so validation failures and
 * other thrown errors render as JSON (422, 500, …) instead of an HTML redirect. This gives \`/api\` its
 * always-JSON behaviour.
 */
export function forceJson(): Middleware {
  return (request, next) =>
    next(request.withHeader('accept', 'application/json'))
}
`

const middlewareAuthenticate = `/**
 * The \`authenticate\` route middleware - the usual \`auth\` middleware for web routes. Guests are
 * redirected to the login page instead of receiving a 401. The current user is resolved upstream by
 * the ShareCurrentUser global middleware.
 */
import { Response } from '@plinthjs/http'

import { currentUser } from '../support/auth.js'

import type { Middleware } from '@plinthjs/http'

/** Require an authenticated user, redirecting guests to \`/login\`. */
export function authenticate(): Middleware {
  return async (request, next) => {
    if (currentUser(request) === null) return Response.redirectTo('/login')
    return next(request)
  }
}
`

const middlewareGuest = `/**
 * The \`guest\` route middleware - the usual redirect-if-authenticated middleware. Already
 * authenticated users are bounced from the login/register pages to their dashboard.
 */
import { Response } from '@plinthjs/http'

import { currentUser } from '../support/auth.js'

import type { Middleware } from '@plinthjs/http'

/** Allow only guests, redirecting authenticated users to \`/dashboard\`. */
export function guest(): Middleware {
  return async (request, next) => {
    if (currentUser(request) !== null) return Response.redirectTo('/dashboard')
    return next(request)
  }
}
`

const middlewareShareCurrentUser = `/**
 * The ShareCurrentUser global middleware - resolves the signed-in user once per request from the
 * session id and attaches a view-safe copy to the request (read via \`currentUser()\`). Runs after the
 * session middleware so every downstream layer (routes, controllers, views) sees the auth state.
 */
import { getSession } from '@plinthjs/session'

import { DB } from '../providers/app-service-provider.js'
import { AUTH_USER } from '../support/auth.js'

import type { AuthUser } from '../support/auth.js'
import type { Application } from '@plinthjs/core'
import type { Connection } from '@plinthjs/database'
import type { Middleware } from '@plinthjs/http'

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
 * The dashboard - the protected landing area after sign-in. Guarded by the \`authenticate\` middleware,
 * so \`currentUser()\` is always present here.
 */
import { Controller } from './controller.js'
import { view } from '../support/view.js'

import type { Request, Response } from '@plinthjs/http'

export class DashboardController extends Controller {
  /** GET /dashboard - render the authenticated dashboard. */
  index(request: Request): Response {
    return view(request, 'dashboard')
  }
}
`

const registeredUserController = `/**
 * Registration. Shows the form and creates
 * the user (hashing the password with scrypt), then signs them in and sends them to the dashboard.
 */
import { session } from '@plinthjs/session'
import { validate } from '@plinthjs/validation'

import { Controller } from '../controller.js'
import { HASHER } from '../../providers/auth-service-provider.js'
import { auth } from '../../support/auth.js'
import { app, db } from '../../support/container.js'
import { redirect } from '../../support/http.js'
import { view } from '../../support/view.js'

import type { Hasher } from '@plinthjs/encryption'
import type { Request, Response } from '@plinthjs/http'

export class RegisteredUserController extends Controller {
  /** GET /register - show the registration form. */
  create(request: Request): Response {
    return view(request, 'auth.register')
  }

  /** POST /register - validate, create the user, sign in, and redirect to the dashboard. */
  async store(request: Request): Promise<Response> {
    await validate(request, {
      name: 'required|string|max:255',
      email: 'required|email|max:255',
      password: 'required|string|min:8|confirmed',
    })
    const name = request.string('name')
    const email = request.string('email')

    if (await db().table('users').where('email', email).exists()) {
      return redirect('/register')
        .withErrors({ email: 'That email address is already registered.' })
        .withInput({ name, email })
    }

    const now = new Date().toISOString()
    const id = Number(
      await db()
        .table('users')
        .insertGetId({
          name,
          email,
          email_verified_at: null,
          password: app().make<Hasher>(HASHER).make(request.string('password')),
          remember_token: null,
          created_at: now,
          updated_at: now,
        }),
    )

    await auth(request).loginUsingId(id)
    session(request).regenerate()
    session(request).flash('status', 'Welcome aboard! Your account is ready.')

    return redirect('/dashboard')
  }
}
`

const authenticatedSessionController = `/**
 * Login + logout. Uses the
 * @plinthjs/auth SessionGuard to attempt credentials, regenerates the session on login (thwarting
 * fixation), and invalidates it on logout.
 */
import { session } from '@plinthjs/session'
import { validate } from '@plinthjs/validation'

import { Controller } from '../controller.js'
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../database/seeders/database-seeder.js'
import { auth } from '../../support/auth.js'
import { redirect } from '../../support/http.js'
import { view } from '../../support/view.js'

import type { Request, Response } from '@plinthjs/http'

export class AuthenticatedSessionController extends Controller {
  /** GET /login - show the login form, pre-filled with the seeded demo account. */
  create(request: Request): Response {
    return view(request, 'auth.login', { demoEmail: DEMO_EMAIL, demoPassword: DEMO_PASSWORD })
  }

  /** POST /login - validate, attempt the credentials, and redirect to the dashboard on success. */
  async store(request: Request): Promise<Response> {
    await validate(request, { email: 'required|email', password: 'required|string' })
    const email = request.string('email')

    if (!(await auth(request).attempt({ email, password: request.string('password') }))) {
      return redirect('/login')
        .withErrors({ email: 'These credentials do not match our records.' })
        .withInput({ email })
    }

    session(request).regenerate()
    return redirect('/dashboard')
  }

  /** POST /logout - log the user out and invalidate the session. */
  async destroy(request: Request): Promise<Response> {
    await auth(request).logout()
    session(request).invalidate()
    return redirect('/')
  }
}
`

const publicIndexPlinth = `/**
 * The HTTP entry point. Bootstraps the application, registers the
 * global middleware (session, CSRF, and current-user sharing), builds the router from the web routes,
 * and serves it over node:http.
 */
import { env } from '@plinthjs/core'
import { gracefulShutdown, HttpKernel, Router, securityHeaders, serve } from '@plinthjs/http'
import { startSession, verifyCsrfToken } from '@plinthjs/session'

import { createApplication, ensureAppKey } from './bootstrap/app.js'
import { shareCurrentUser } from './middleware/share-current-user.js'
import { closeDatabase } from './providers/app-service-provider.js'
import { SESSION_MANAGER } from './providers/auth-service-provider.js'
import { setApplication } from './support/container.js'
import { registerWebRoutes } from './routes/web.js'

import type { SessionManager } from '@plinthjs/session'

async function bootstrap(): Promise<void> {
  const app = await createApplication()
  setApplication(app)
  ensureAppKey(app)

  const config = app.config
  const production = config.string('app.env', 'production') === 'production'
  const domain = config.get<string | null>('session.domain', null)
  const manager = app.make<SessionManager>(SESSION_MANAGER)

  const router = new Router()
  registerWebRoutes(router)

  const kernel = new HttpKernel(router, {
    container: app,
    // Order: security headers → session → CSRF → current-user. All driven by config/*.
    middleware: [
      securityHeaders({ hsts: production }),
      startSession(manager, {
        cookie: config.string('session.cookie', 'plinth_session'),
        lifetime: config.integer('session.lifetime', 120) * 60,
        secure: config.boolean('session.secure', false),
        sameSite: 'Lax',
        ...(domain === null ? {} : { domain }),
      }),
      verifyCsrfToken({ cookie: false }),
      shareCurrentUser(app),
    ],
  })

  const port = Number(env('PORT', '3000'))
  // Only honour X-Forwarded-* headers from proxies you list ('*' trusts every peer).
  const proxies = String(env('TRUSTED_PROXIES', '')).trim()
  const trustedProxies = proxies === '*' ? true : proxies.split(',').map((entry) => entry.trim()).filter(Boolean)
  const server = await serve(kernel, port, undefined, { trustedProxies })
  // Drain in-flight requests and close the DB on SIGTERM/SIGINT (k8s/systemd rolling deploys).
  gracefulShutdown(server, { onShutdown: closeDatabase })
  console.log(\`{{name}} is running at http://localhost:\${String(port)}\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

// ── SPA frontends (Vue / React via @plinthjs/vite) ─────────────────────────────────

const routesWebSpa = `/**
 * Web routes. Serves the SPA at "/", the JSON endpoint the frontend
 * fetches at "/api/message", and a fallback that serves Vite's built assets from public/build (the
 * Vite dev server serves them during development).
 */
import { NotFoundHttpException, Response } from '@plinthjs/http'

import { existsSync, statSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'

import { HomeController } from '../controllers/home-controller.js'

import type { Request, Router } from '@plinthjs/http'

const BUILD_DIR = join(process.cwd(), 'public', 'build')

export function registerWebRoutes(router: Router): void {
  router.get('/', [HomeController, 'index']).name('home')
  router.get('/api/message', [HomeController, 'message']).name('api.message')

  // Health check.
  router.get('/up', (): Response => Response.html('OK')).name('up')

  // Plinth's kernel only routes - it does not serve static files - so in production the hashed JS/CSS
  // that @plinthjs/vite references need a handler. In development the Vite dev server serves them.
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
 * Serves the React single-page app - renders the HTML shell with the @plinthjs/vite tags and an empty
 * #app mount point; React boots client-side and fetches GET /api/message.
 */
import { Response } from '@plinthjs/http'
import { Vite } from '@plinthjs/vite'

import { join } from 'node:path'

import { Controller } from './controller.js'

import type { Request } from '@plinthjs/http'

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
  /** GET / - the HTML shell that boots the React app. */
  index(_request: Request): Response {
    const v = assets()
    const head = \`\${v.reactRefresh()}\${v.tags(['src/resources/js/app.tsx'])}\`
    return Response.html(shell(head))
  }

  /** GET /api/message - the JSON the frontend fetches on mount. */
  message(_request: Request): Response {
    return Response.json({ message: 'Hello from Plinth 👋' })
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
 * Serves the Vue single-page app - renders the HTML shell with the @plinthjs/vite tags and an empty
 * #app mount point; Vue boots client-side and fetches GET /api/message.
 */
import { Response } from '@plinthjs/http'
import { Vite } from '@plinthjs/vite'

import { join } from 'node:path'

import { Controller } from './controller.js'

import type { Request } from '@plinthjs/http'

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
  /** GET / - the HTML shell that boots the Vue app. */
  index(_request: Request): Response {
    const head = assets().tags(['src/resources/js/app.ts'])
    return Response.html(shell(head))
  }

  /** GET /api/message - the JSON the frontend fetches on mount. */
  message(_request: Request): Response {
    return Response.json({ message: 'Hello from Plinth 👋' })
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

const reactViteConfig = `import plinth from '@plinthjs/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [plinth({ input: ['src/resources/js/app.tsx'], refresh: true }), react()],
})
`

const vueViteConfig = `import plinth from '@plinthjs/vite-plugin'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [plinth({ input: ['src/resources/js/app.ts'], refresh: true }), vue()],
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
        A Plinth + React app. Edit <code>src/resources/js/app.tsx</code> and save.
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
    <p>A Plinth + Vue app. Edit <code>src/resources/js/App.vue</code> and save.</p>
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
 * API routes. Registered under the /api prefix; everything returns JSON.
 */
import { Response } from '@plinthjs/http'

import { HealthController } from '../controllers/health-controller.js'

import type { Router } from '@plinthjs/http'

export function registerApiRoutes(router: Router): void {
  // Health check.
  router.get('/up', (): Response => Response.json({ status: 'ok' })).name('up')

  router.group({ prefix: '/api' }, (routes) => {
    routes.get('/health', [HealthController, 'health']).name('health')
    routes.post('/greet', [HealthController, 'greet']).name('greet')
  })
}
`

const healthController = `/**
 * Health + greeting endpoints. Returns JSON
 * via Response.json and demonstrates request validation with @plinthjs/validation.
 */
import { Response } from '@plinthjs/http'
import { validate } from '@plinthjs/validation'

import { Controller } from './controller.js'

import type { Request } from '@plinthjs/http'

export class HealthController extends Controller {
  /** GET /api/health - a simple liveness probe. */
  health(_request: Request): Response {
    return Response.json({ status: 'ok', app: '{{name}}', time: new Date().toISOString() })
  }

  /**
   * POST /api/greet - validate a JSON body, then echo a greeting. On failure \`validate\` throws and
   * the handler renders a 422 JSON body (the api stack's \`forceJson\` middleware guarantees JSON).
   */
  async greet(request: Request): Promise<Response> {
    const { name } = await validate(request, { name: 'required|string|min:1' })
    return Response.json({ message: \`Hello, \${String(name)}!\` })
  }
}
`

// ── package.json + README per stack ─────────────────────────────────────────────

const plinthPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "tsx src/server.ts",
    "build": "tsup src/server.ts --format esm --target es2022",
    "plinth": "plinth",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/auth": "{{plinthVersion}}",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/encryption": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/session": "{{plinthVersion}}",
    "@plinthjs/validation": "{{plinthVersion}}",
    "@plinthjs/view": "{{plinthVersion}}",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsup": "^8.3.5",
    "@plinthjs/cli": "{{plinthVersion}}",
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
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "tsx src/server.ts",
    "build": "tsup src/server.ts --format esm --target es2022",
    "plinth": "plinth",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/validation": "{{plinthVersion}}",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsup": "^8.3.5",
    "@plinthjs/cli": "{{plinthVersion}}",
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
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "tsx src/server.ts",
    "build": "tsup src/server.ts --format esm --target es2022",
    "plinth": "plinth",
    "frontend:dev": "vite",
    "frontend:build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/vite": "{{plinthVersion}}",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@types/react": "^18.3.12",
    "@types/react-dom": "^18.3.1",
    "@vitejs/plugin-react": "^4.3.4",
    "@plinthjs/vite-plugin": "{{plinthVersion}}",
    "tsup": "^8.3.5",
    "@plinthjs/cli": "{{plinthVersion}}",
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
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "tsx src/server.ts",
    "build": "tsup src/server.ts --format esm --target es2022",
    "plinth": "plinth",
    "frontend:dev": "vite",
    "frontend:build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/vite": "{{plinthVersion}}",
    "vue": "^3.5.13",
    "mysql2": "^3.11.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@vitejs/plugin-vue": "^5.2.1",
    "@plinthjs/vite-plugin": "{{plinthVersion}}",
    "tsup": "^8.3.5",
    "@plinthjs/cli": "{{plinthVersion}}",
    "typescript": "^5.7.2",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }
}
`

const structureBlurb = `## Structure

\`\`\`
{{name}}/
├── public/                      # static files served as is (built frontend assets land here)
├── src/
│   ├── controllers/             # base controller + your controllers
│   ├── middleware/              # HTTP middleware
│   ├── providers/               # service providers
│   ├── models/user.ts           # typed query-builder helper
│   ├── commands/                # console commands (migrate, db:seed, make:*, ...)
│   ├── support/                 # small helpers (container, http, view, auth)
│   ├── bootstrap/{app.ts, providers.ts}
│   ├── config/{app.ts, database.ts}
│   ├── database/{migrations, seeders, factories}/
│   ├── resources/               # views and frontend sources
│   ├── routes/                  # web.ts / api.ts + console.ts
│   ├── console.ts               # console entry (run it with the plinth command)
│   └── server.ts                # HTTP entry
├── storage/{app, framework, logs}/
├── tests/{feature, unit}/
\`\`\`
`

const plinthReadme = `# {{name}}

A [Plinth](https://github.com/) web application (server-rendered \`.html\` views), scaffolded with
\`create-plinthjs-app\`. All code lives under \`src/\`; \`public/\`, \`storage/\` and \`tests/\` sit at the root.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npx plinth migrate   # create the SQLite schema (storage/database.sqlite)
npx plinth db:seed   # create the demo account (test@example.com / password)
npm run dev               # serve on http://localhost:3000
\`\`\`

The login page is pre-filled with the seeded demo account - **test@example.com** / **password** - so
you can sign in with one click.

## Plinth

\`\`\`bash
npx plinth list      # list commands
npx plinth migrate   # run database migrations
npx plinth db:seed   # seed the database
npx plinth inspire   # a closure command example
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const apiReadme = `# {{name}}

A [Plinth](https://github.com/) JSON API, scaffolded with \`create-plinthjs-app\`. Its directory layout
mirrors a default app, rooted under \`src/\`.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npx plinth migrate
npm run dev               # serve on http://localhost:3000
\`\`\`

## Endpoints

| Method | Path          | Description                            |
| ------ | ------------- | -------------------------------------- |
| GET    | \`/api/health\` | Liveness probe; returns \`{ status }\`.  |
| POST   | \`/api/greet\`  | Validates \`{ name }\`, echoes a hello.  |

## Plinth

\`\`\`bash
npx plinth list      # migrate, db:seed, inspire, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const reactReadme = `# {{name}}

A [Plinth](https://github.com/) web app with a **Vite + React** frontend, scaffolded with
\`create-plinthjs-app\`. All code lives under \`src/\`; \`public/\`, \`storage/\` and \`tests/\` sit at the root.

## Getting started

Run the Vite dev server and the Plinth server side by side:

\`\`\`bash
cp .env.example .env
npm install
npx plinth migrate    # create the SQLite schema
npm run frontend:dev       # Vite - HMR for src/resources/js/* on :5173
npm run dev                # Plinth - serves the shell + /api/message on :3000
\`\`\`

Plinth serves an HTML shell with an empty \`<div id="app">\` plus the \`@plinthjs/vite\` tags; React boots
client-side from \`src/resources/js/app.tsx\` and fetches \`GET /api/message\`. Build for production with
\`npm run frontend:build\`.

## Plinth

\`\`\`bash
npx plinth list       # migrate, db:seed, inspire, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const vueReadme = `# {{name}}

A [Plinth](https://github.com/) web app with a **Vite + Vue** frontend, scaffolded with
\`create-plinthjs-app\`. All code lives under \`src/\`; \`public/\`, \`storage/\` and \`tests/\` sit at the root.

## Getting started

Run the Vite dev server and the Plinth server side by side:

\`\`\`bash
cp .env.example .env
npm install
npx plinth migrate    # create the SQLite schema
npm run frontend:dev       # Vite - HMR for src/resources/js/* on :5173
npm run dev                # Plinth - serves the shell + /api/message on :3000
\`\`\`

Plinth serves an HTML shell with an empty \`<div id="app">\` plus the \`@plinthjs/vite\` tags; Vue boots
client-side from \`src/resources/js/app.ts\` (mounting \`src/resources/js/App.vue\`) and fetches
\`GET /api/message\`. Build for production with \`npm run frontend:build\`.

## Plinth

\`\`\`bash
npx plinth list       # migrate, db:seed, inspire, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

// ── File lists ──────────────────────────────────────────────────────────────────

/** Files identical across every stack. */
const sharedCore: readonly TemplateFile[] = [
  { path: '.editorconfig', contents: editorconfig },
  { path: '.gitattributes', contents: gitattributes },
  { path: '.env.example', contents: envExample },
  { path: 'tsconfig.json', contents: tsconfigJson },
  { path: 'src/console.ts', contents: consoleEntry },
  { path: 'src/bootstrap/env.ts', contents: bootstrapEnv },
  { path: 'src/bootstrap/app.ts', contents: bootstrapApp },
  { path: 'src/config/app.ts', contents: configApp },
  { path: 'src/config/auth.ts', contents: configAuth },
  { path: 'src/config/cache.ts', contents: configCache },
  { path: 'src/config/database.ts', contents: configDatabase },
  { path: 'src/config/filesystems.ts', contents: configFilesystems },
  { path: 'src/config/hashing.ts', contents: configHashing },
  { path: 'src/config/logging.ts', contents: configLogging },
  { path: 'src/config/mail.ts', contents: configMail },
  { path: 'src/config/redis.ts', contents: configRedis },
  { path: 'src/config/queue.ts', contents: configQueue },
  { path: 'src/config/services.ts', contents: configServices },
  { path: 'src/config/session.ts', contents: configSession },
  { path: 'src/controllers/controller.ts', contents: baseController },
  { path: 'src/models/user.ts', contents: userModel },
  { path: 'src/database/mysql-driver.ts', contents: mysqlDriver },
  { path: 'src/providers/app-service-provider.ts', contents: appServiceProvider },
  { path: 'src/providers/cache-service-provider.ts', contents: cacheServiceProvider },
  { path: 'src/providers/mail-service-provider.ts', contents: mailServiceProvider },
  {
    path: 'src/database/migrations/0001_01_01_000000_create_users_table.ts',
    contents: migrationCreateUsers,
  },
  {
    path: 'src/database/migrations/0001_01_01_000001_create_cache_table.ts',
    contents: migrationCreateCache,
  },
  {
    path: 'src/database/migrations/0001_01_01_000002_create_jobs_table.ts',
    contents: migrationCreateJobs,
  },
  { path: 'src/database/factories/user-factory.ts', contents: userFactory },
  { path: 'src/routes/console.ts', contents: routesConsole },
  // The app() accessor + the plinth console commands, shared by every stack.
  { path: 'src/support/container.ts', contents: supportContainer },
  { path: 'src/support/http.ts', contents: supportHttp },
  { path: 'src/commands/migrations.ts', contents: consoleMigrationsHelper },
  { path: 'src/commands/migrate-command.ts', contents: migrateCommand },
  {
    path: 'src/commands/migrate-rollback-command.ts',
    contents: migrateRollbackCommand,
  },
  { path: 'src/commands/migrate-status-command.ts', contents: migrateStatusCommand },
  { path: 'src/commands/migrate-refresh-command.ts', contents: migrateRefreshCommand },
  { path: 'src/commands/db-seed-command.ts', contents: dbSeedCommand },
  { path: 'src/commands/route-list-command.ts', contents: routeListCommand },
  { path: 'src/commands/key-generate-command.ts', contents: keyGenerateCommand },
  { path: 'src/commands/inspire-command.ts', contents: inspireCommand },
  { path: 'src/commands/make-controller-command.ts', contents: makeControllerCommand },
  { path: 'src/commands/make-model-command.ts', contents: makeModelCommand },
  { path: 'src/commands/make-migration-command.ts', contents: makeMigrationCommand },
  { path: 'src/commands/make-seeder-command.ts', contents: makeSeederCommand },
  { path: 'src/commands/make-middleware-command.ts', contents: makeMiddlewareCommand },
  { path: 'public/robots.txt', contents: robotsTxt },
  // Keep the storage tree in git but ignore its runtime contents.
  { path: 'storage/app/.gitignore', contents: storageGitignore },
  { path: 'storage/framework/cache/.gitignore', contents: storageGitignore },
  { path: 'storage/framework/sessions/.gitignore', contents: storageGitignore },
  { path: 'storage/framework/views/.gitignore', contents: storageGitignore },
  { path: 'storage/logs/.gitignore', contents: storageGitignore },
  { path: 'tests/feature/example.test.ts', contents: featureTest },
  { path: 'tests/unit/example.test.ts', contents: unitTest },
]

/**
 * The `plinth` web stack: server-rendered `.html` templates via the {@link ViewEngine}, plus a
 * beautiful landing page, full session authentication (register / login / logout), and a protected
 * dashboard - baked in.
 */
const plinthFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: plinthPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: plinthReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProvidersPlinth },
  { path: 'src/database/seeders/database-seeder.ts', contents: databaseSeederPlinth },
  { path: 'src/server.ts', contents: publicIndexPlinth },
  { path: 'src/routes/web.ts', contents: routesWebPlinth },
  // Providers + auth wiring.
  { path: 'src/providers/auth-service-provider.ts', contents: authServiceProvider },
  { path: 'src/auth/database-user-provider.ts', contents: databaseUserProvider },
  // Support helpers (view(), forms, current user). The app() accessor is in the shared core.
  { path: 'src/support/auth.ts', contents: supportAuth },
  { path: 'src/support/view.ts', contents: supportView },
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterWeb },
  // Middleware.
  { path: 'src/middleware/authenticate.ts', contents: middlewareAuthenticate },
  { path: 'src/middleware/redirect-if-authenticated.ts', contents: middlewareGuest },
  { path: 'src/middleware/share-current-user.ts', contents: middlewareShareCurrentUser },
  // Controllers.
  { path: 'src/controllers/home-controller.ts', contents: homeControllerPlinth },
  { path: 'src/controllers/dashboard-controller.ts', contents: dashboardController },
  {
    path: 'src/controllers/auth/registered-user-controller.ts',
    contents: registeredUserController,
  },
  {
    path: 'src/controllers/auth/authenticated-session-controller.ts',
    contents: authenticatedSessionController,
  },
  // Views (layout + landing + auth + dashboard).
  { path: 'src/resources/views/layouts/app.html', contents: layoutPlinth },
  { path: 'src/resources/views/welcome.html', contents: welcomePlinth },
  { path: 'src/resources/views/auth/login.html', contents: loginPlinth },
  { path: 'src/resources/views/auth/register.html', contents: registerPlinth },
  { path: 'src/resources/views/dashboard.html', contents: dashboardPlinth },
]

/** The React web stack: a Vite-bundled React SPA served through the `@plinthjs/vite` glue. */
const reactFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: reactPackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: reactReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterWeb },
  { path: 'src/database/seeders/database-seeder.ts', contents: databaseSeeder },
  { path: 'src/server.ts', contents: publicIndexWeb },
  { path: 'src/routes/web.ts', contents: routesWebSpa },
  { path: 'src/controllers/home-controller.ts', contents: homeControllerReact },
  { path: 'vite.config.ts', contents: reactViteConfig },
  { path: 'src/resources/js/app.tsx', contents: reactEntry },
  { path: 'src/resources/css/app.css', contents: appCss },
  { path: 'src/resources/tsconfig.json', contents: reactResourcesTsconfig },
]

/** The Vue web stack: a Vite-bundled Vue SPA served through the `@plinthjs/vite` glue. */
const vueFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: vuePackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: vueReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterWeb },
  { path: 'src/database/seeders/database-seeder.ts', contents: databaseSeeder },
  { path: 'src/server.ts', contents: publicIndexWeb },
  { path: 'src/routes/web.ts', contents: routesWebSpa },
  { path: 'src/controllers/home-controller.ts', contents: homeControllerVue },
  { path: 'vite.config.ts', contents: vueViteConfig },
  { path: 'src/resources/js/app.ts', contents: vueEntry },
  { path: 'src/resources/js/App.vue', contents: vueApp },
  { path: 'src/resources/js/shims-vue.d.ts', contents: vueShim },
  { path: 'src/resources/css/app.css', contents: appCss },
  { path: 'src/resources/tsconfig.json', contents: vueResourcesTsconfig },
]

/** The API stack: a JSON API with request validation (no frontend). */
const apiFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: apiPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: apiReadme },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterApi },
  { path: 'src/database/seeders/database-seeder.ts', contents: databaseSeeder },
  { path: 'src/server.ts', contents: publicIndexApi },
  { path: 'src/routes/api.ts', contents: routesApi },
  { path: 'src/controllers/health-controller.ts', contents: healthController },
]

/**
 * Resolve the ordered file list for a `stack` + web `frontend`. The `api` stack ignores `frontend`;
 * the `web` stack maps `plinth` → server-rendered views, and `vue`/`react` → a Vite-bundled SPA.
 * {@link scaffold} writes these (with placeholders replaced) under the target directory.
 */
export function templatesFor(stack: Stack, frontend: Frontend): readonly TemplateFile[] {
  if (stack === 'api') return apiFiles
  if (frontend === 'vue') return vueFiles
  if (frontend === 'react') return reactFiles
  return plinthFiles
}

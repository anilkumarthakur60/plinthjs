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

import {
  accountControllerApi,
  accountControllerSpa,
  adapt,
  authController,
  middlewareAuthenticateJson,
  middlewareVerifiedJson,
  migrationCreateTokens,
  passwordResetEmailJobApi,
  routesAccount,
  signInApi,
  signInSpa,
  supportAccountApi,
  supportAccountSpa,
} from './account-api-templates'
import {
  emailVerificationController,
  forgotPasswordView,
  middlewareVerified,
  passwordResetController,
  passwordResetEmailJob,
  resetPasswordView,
  settingsController,
  settingsView,
  supportAccount,
  twoFactorChallengeController,
  twoFactorChallengeView,
  userRepository,
  verificationEmailJob,
} from './auth-templates'
import {
  jobsAdminMiddleware,
  jobsController,
  jobsStyles,
  jobsView,
  migrationCreateJobRuns,
} from './jobs-page-templates'
import {
  bootstrapListeners,
  eventServiceProvider,
  mailLayout,
  mailServiceProvider,
  sendQueuedMailJob,
  supportEvents,
  supportMail,
  supportMailViews,
} from './mail-templates'
import {
  bootstrapJobsHtml,
  configQueue,
  configQueueHtml,
  queueServiceProvider,
  redisServiceProvider,
  supportQueue,
} from './queue-templates'
import { appNameModule, apiClient, reactFrontend, vueFrontend } from './spa-templates'
import {
  appCss,
  dashboardController,
  dashboardView,
  errorView,
  homeController,
  layoutView,
  loginView,
  registerView,
  spaShell,
  supportErrors,
  welcomeView,
} from './ui-templates'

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
export type Database = 'sqlite' | 'mysql' | 'mariadb' | 'pgsql'

/** The placeholder used in templates for the `@plinthjs/*` dependency range. */
export const PLINTH_VERSION_PLACEHOLDER = '{{plinthVersion}}'

/** The placeholder used in templates for the project name. */
export const NAME_PLACEHOLDER = '{{name}}'

// ── Root files (shared across every stack) ──────────────────────────────────────

/** pnpm refuses to install until the packages that run a build script are approved by name. */
export const PNPM_WORKSPACE = `# Packages that may run their install script. pnpm stops the install for any other that has one.
allowBuilds:
  esbuild: true
`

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

const envExample = `# The HTTP port the server listens on.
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
# Every request is printed in the terminal, except in production. Set this to choose yourself.
# APP_LOG_REQUESTS=false

APP_LOCALE=en
# The time zone of the scheduled tasks.
APP_TIMEZONE=UTC

# LOG_CHANNEL: stack, single, daily or stderr (stack fans out to the channels in LOG_STACK,
# e.g. LOG_STACK=single,stderr).
LOG_CHANNEL=stack
LOG_STACK=single
LOG_LEVEL=debug

# Database.
# The default is SQLite (no setup). To use another, set DB_CONNECTION to mysql, mariadb or
# pgsql, fill in the connection details below, then run: npx plinth db migrate
DB_CONNECTION=sqlite
# DB_DATABASE means different things per driver: a FILE PATH for sqlite
# (storage/database.sqlite) and a DATABASE NAME for the others (e.g. my_app).
DB_DATABASE=storage/database.sqlite
# The table that records which migrations ran. Set this if the database is shared with another
# application that already has a migrations table.
# DB_MIGRATIONS_TABLE=migrations

# MySQL, MariaDB and PostgreSQL. PostgreSQL usually has port 5432 and the user postgres.
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USERNAME=root
DB_PASSWORD=
# DB_POOL=10
# Encrypt the connection (PostgreSQL). Most hosted databases need it.
# DB_SSL=true

# Sessions.
SESSION_DRIVER=file
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
SESSION_PATH=/
SESSION_DOMAIN=null
SESSION_SAME_SITE=lax
# Set it to true when the site uses HTTPS.
SESSION_SECURE_COOKIE=false

# Filesystem, cache & queue.
FILESYSTEM_DISK=local
# sync, database or redis. The last two need a worker: npx plinth jobs run
QUEUE_CONNECTION=sync

CACHE_STORE=file
# CACHE_PREFIX=

# Redis (used when a redis-backed cache/session/queue store is configured).
REDIS_HOST=127.0.0.1
REDIS_PASSWORD=null
REDIS_PORT=6379

# Mail.
MAIL_MAILER=log
# tls, ssl or none.
MAIL_ENCRYPTION=tls
MAIL_HOST=127.0.0.1
MAIL_PORT=2525
MAIL_USERNAME=null
MAIL_PASSWORD=null
# To sign in to Gmail or Microsoft 365 with OAuth instead of a password, set these.
# MAIL_OAUTH_PROVIDER=google
# MAIL_OAUTH_CLIENT_ID=
# MAIL_OAUTH_CLIENT_SECRET=
# MAIL_OAUTH_REFRESH_TOKEN=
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
 * \`plinth app key\` can still run on a keyless app).
 */
export function ensureAppKey(app: Application): void {
  if (
    app.config.string('app.env', 'production') === 'production' &&
    app.config.string('app.key', '') === ''
  ) {
    throw new Error(
      'APP_KEY is not set. Run \`npx plinth app key\` (or set APP_KEY in .env) before serving in production.',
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
 * by the app routes console command (the HTTP entry builds its own router with middleware).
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
 * by the app routes console command (the HTTP entry builds its own router with middleware).
 */
import { Router } from '@plinthjs/http'

import { registerApiRoutes } from '../routes/api.js'

export function buildRouter(): Router {
  const router = new Router()
  registerApiRoutes(router)
  return router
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

import { DB } from './app-service-provider.js'
import { REDIS } from './redis-service-provider.js'

import type { CacheStoreConfig } from '@plinthjs/cache'
import type { Connection } from '@plinthjs/database'
import type { RedisManager } from '@plinthjs/redis'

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
        redis: (name) => this.app.make<RedisManager>(REDIS).connection(name ?? 'cache'),
      },
    })
  }
}
`

const bootstrapProvidersPlinth = `/**
 * The application's service providers. Add your providers
 * here; createApplication() registers (then boots) them in order. The AuthServiceProvider binds the
 * password hasher, session manager, and database-backed user provider that power authentication.
 */
import { AppServiceProvider } from '../providers/app-service-provider.js'
import { AuthServiceProvider } from '../providers/auth-service-provider.js'
import { CacheServiceProvider } from '../providers/cache-service-provider.js'
import { EventServiceProvider } from '../providers/event-service-provider.js'
import { MailServiceProvider } from '../providers/mail-service-provider.js'
import { QueueServiceProvider } from '../providers/queue-service-provider.js'
import { RedisServiceProvider } from '../providers/redis-service-provider.js'
import { StorageServiceProvider } from '../providers/storage-service-provider.js'

import type { ServiceProviderClass } from '@plinthjs/core'

export const providers: ServiceProviderClass[] = [
  AppServiceProvider,
  AuthServiceProvider,
  RedisServiceProvider,
  CacheServiceProvider,
  EventServiceProvider,
  MailServiceProvider,
  QueueServiceProvider,
  StorageServiceProvider,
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
  // The address and port the server listens on. An empty host means every address.
  host: env('APP_HOST', ''),
  port: env('PORT', 3000),
  // Reverse proxies that may set X-Forwarded-* headers: a comma list of IPs, or * for any.
  trustedProxies: env('TRUSTED_PROXIES', ''),
  // The largest request body the server reads, in kilobytes.
  maxBodyKb: env('APP_MAX_BODY_KB', 1024),
  // Print a line in the terminal for every request. On by default, except in production.
  logRequests: env('APP_LOG_REQUESTS', env('APP_ENV', 'production') !== 'production'),
  // The time zone of the times in src/routes/schedule.ts.
  timezone: env('APP_TIMEZONE', 'UTC'),
  // The language of the pages and emails.
  locale: env('APP_LOCALE', 'en'),
  key: env('APP_KEY', ''),
  // Old keys, so what they encrypted can still be read after APP_KEY changes.
  previousKeys: String(env('APP_PREVIOUS_KEYS', '') ?? '')
    .split(',')
    .filter((key) => key !== ''),
}
`

const configDatabase = `/**
 * Database configuration.
 *
 * The default connection is SQLite via Node's built-in node:sqlite (zero native dependencies), so a
 * freshly scaffolded app runs with no setup. MySQL, MariaDB and PostgreSQL are ready too: set
 * DB_CONNECTION=mysql, mariadb or pgsql in your .env. Their drivers are in src/database.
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
      collation: env('DB_COLLATION', 'utf8mb4_unicode_ci'),
      // The most connections this server opens. A transaction keeps one to itself while it runs.
      pool: env('DB_POOL', 10),
    },

    mariadb: {
      driver: 'mariadb',
      host: env('DB_HOST', '127.0.0.1'),
      port: env('DB_PORT', 3306),
      database: env('DB_DATABASE', '{{name}}'),
      username: env('DB_USERNAME', 'root'),
      password: env('DB_PASSWORD', ''),
      collation: env('DB_COLLATION', 'utf8mb4_unicode_ci'),
      // The most connections this server opens. A transaction keeps one to itself while it runs.
      pool: env('DB_POOL', 10),
    },

    pgsql: {
      driver: 'pgsql',
      host: env('DB_HOST', '127.0.0.1'),
      port: env('DB_PORT', 5432),
      database: env('DB_DATABASE', '{{name}}'),
      username: env('DB_USERNAME', 'postgres'),
      password: env('DB_PASSWORD', ''),
      schema: env('DB_SCHEMA', 'public'),
      ssl: env('DB_SSL', false),
      pool: env('DB_POOL', 10),
    },
  },

  // Change it (DB_MIGRATIONS_TABLE) when this app shares a database with another tool that
  // already has a \`migrations\` table.
  migrations: env('DB_MIGRATIONS_TABLE', 'migrations'),
}
`

const configAuth = `/**
 * Accounts: logging in, password resets, email confirmation and the limits on guessing.
 */
import { env } from '@plinthjs/core'

export default {
  /** Password reset links: how long one works in minutes, and the seconds between two emails. */
  passwords: { table: 'password_reset_tokens', expire: 60, throttle: 60 },

  /** How long an email confirmation link works, in minutes. */
  verification: { expire: 60 },

  /** The cookie behind "Remember me", and how many days it lasts. */
  remember: { cookie: env('REMEMBER_COOKIE', 'plinth_remember'), days: env('REMEMBER_DAYS', 400) },

  /**
   * How often one IP address may send each kind of form, per number of seconds: login (and every
   * other form a guest can send), settings, and opening a password reset link.
   */
  throttle: { seconds: 60, login: env('AUTH_THROTTLE_LOGIN', 5), settings: 10, resetLink: 20 },

  /**
   * The two-factor step: wrong codes allowed per account, the seconds before they are forgotten, the
   * minutes someone has to enter one, and how many recovery codes an account gets.
   */
  twoFactor: { attempts: 5, seconds: 300, expire: 10, recoveryCodes: 8 },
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
    database: { driver: 'database', table: 'cache' },
    redis: { driver: 'redis', connection: env('REDIS_CACHE_CONNECTION', 'cache'), prefix: env('CACHE_PREFIX', '{{name}}_cache_') },
    memcached: {
      driver: 'memcached',
      prefix: env('CACHE_PREFIX', '{{name}}_cache_'),
      servers: [{ host: env('MEMCACHED_HOST', '127.0.0.1'), port: 11211, weight: 100 }],
    },
    failover: { driver: 'failover', stores: ['database', 'array'] },
  },
}
`

const configFilesystems = `/**
 * File storage. disk() in src/support/storage.ts opens one of these; FILESYSTEM_DISK is the one it
 * opens when no name is given.
 */
import { env } from '@plinthjs/core'

export default {
  default: env('FILESYSTEM_DISK', 'local'),

  disks: {
    local: { driver: 'local', root: 'storage/app/private' },
    // url is what disk('public').url('a.png') starts with. Have your web server serve the folder there.
    public: {
      driver: 'local',
      root: 'storage/app/public',
      url: env('FILESYSTEM_PUBLIC_URL', '/storage'),
    },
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
      // Used instead of the password once MAIL_OAUTH_REFRESH_TOKEN is set.
      oauth: {
        provider: env('MAIL_OAUTH_PROVIDER', 'google'),
        clientId: env('MAIL_OAUTH_CLIENT_ID', null),
        clientSecret: env('MAIL_OAUTH_CLIENT_SECRET', null),
        refreshToken: env('MAIL_OAUTH_REFRESH_TOKEN', null),
      },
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

  // The .html files for emails, and whether each is compiled once and kept.
  views: {
    path: 'src/resources/mail',
    cache: env('VIEW_CACHE', env('APP_ENV', 'production') === 'production'),
  },

  // Emails written in Markdown: the view around them, and CSS to add to any element, as in
  // button: 'background:#1d4ed8'. The elements are the keys of defaultMarkdownTheme in @plinthjs/mail.
  markdown: {
    layout: 'layout',
    theme: {},
  },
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
 * Session configuration. SESSION_DRIVER is file, database or redis.
 */
import { env } from '@plinthjs/core'

export default {
  driver: env('SESSION_DRIVER', 'file'),
  // Minutes without a visit before someone is logged out.
  lifetime: env('SESSION_LIFETIME', 120),
  // End the session when the browser closes.
  expireOnClose: env('SESSION_EXPIRE_ON_CLOSE', false),
  // Encrypt what is stored, with APP_KEY.
  encrypt: env('SESSION_ENCRYPT', false),

  // Where each driver keeps sessions: a folder, a table, or a store of config/cache.ts.
  files: 'storage/framework/sessions',
  table: 'sessions',
  store: env('SESSION_STORE', 'redis'),
  prefix: 'session:',

  // The cookie. "Remember me" uses the same path, domain, secure and sameSite.
  cookie: env('SESSION_COOKIE', 'plinth_session'),
  path: env('SESSION_PATH', '/'),
  domain: env('SESSION_DOMAIN', null),
  secure: env('SESSION_SECURE_COOKIE', false),
  httpOnly: env('SESSION_HTTP_ONLY', true),
  // lax, strict or none. none also needs secure.
  sameSite: env('SESSION_SAME_SITE', 'lax'),
}
`

const configHashing = `/**
 * Password hashing with scrypt. A higher cost makes each guess, and each login, slower; it has to be a
 * power of two. Passwords hashed with other settings keep working.
 */
import { env } from '@plinthjs/core'

export default {
  cost: env('HASH_COST', 16384),
  blockSize: 8,
  parallelism: 1,
}
`

// ── src/database (MySQL driver - used when DB_CONNECTION=mysql) ──────────────

const postgresDriver = `/**
 * The PostgreSQL {@link Driver} for @plinthjs/database, on the \`pg\` client. It is used when
 * DB_CONNECTION=pgsql; \`pg\` is loaded only then.
 */
import { createRequire } from 'node:module'

import type { Binding, Driver, ReservedDriver, Row, StatementResult } from '@plinthjs/database'

const requireModule = createRequire(import.meta.url)

/** Connection settings for {@link PostgresDriver}. */
export interface PostgresConfig {
  host: string
  port: number
  user: string
  password: string
  database: string
  /** The schema tables are created and looked up in. */
  schema?: string
  /** The most connections to open at once. */
  connectionLimit?: number
  /** Encrypt the connection. Most hosted databases need it. */
  ssl?: boolean
}

interface PostgresResult {
  command: string
  rowCount: number | null
  rows: Row[]
}

/** The part of the \`pg\` pool this driver uses. */
interface PostgresClient {
  query(sql: string, values: readonly unknown[]): Promise<PostgresResult>
}

interface PostgresPool extends PostgresClient {
  connect(): Promise<PostgresClient & { release(destroy?: boolean): void }>
  end(): Promise<void>
  on(event: 'error', listener: (error: Error) => void): void
}

interface PostgresModule {
  Pool: new (options: object) => PostgresPool
  types: { getTypeParser(oid: number, format?: string): (value: string) => unknown }
}

const BIGINT = 20
const DATE = 1082
const TIMESTAMP = 1114

export class PostgresDriver implements Driver {
  readonly dialect = 'pgsql'
  private readonly pool: PostgresPool

  constructor(config: PostgresConfig) {
    const { Pool, types } = requireModule('pg') as PostgresModule
    const { schema = 'public', connectionLimit = 10, ssl = false, ...connection } = config
    this.pool = new Pool({
      ...connection,
      max: connectionLimit,
      ssl,
      options: \`-c timezone=UTC -c search_path=\${schema}\`,
      types: {
        getTypeParser: (oid: number, format?: string) => {
          if (oid === BIGINT) return toNumber
          // The app saves dates and times in UTC.
          if (oid === DATE) return (value: string) => new Date(value)
          if (oid === TIMESTAMP) return (value: string) => new Date(value.replace(' ', 'T') + 'Z')
          return types.getTypeParser(oid, format)
        },
      },
    })
    // A connection that breaks while idle is replaced by the pool. The next query reports a server
    // that is really gone.
    this.pool.on('error', () => undefined)
  }

  select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    return select(this.pool, sql, bindings)
  }

  statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult> {
    return statement(this.pool, sql, bindings)
  }

  /** One connection of the pool: every query of a transaction has to run on the same one. */
  async reserve(): Promise<ReservedDriver> {
    const connection = await this.pool.connect()
    return {
      select: (sql, bindings) => select(connection, sql, bindings),
      statement: (sql, bindings) => statement(connection, sql, bindings),
      release: (broken = false) => {
        connection.release(broken)
      },
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

async function select(
  client: PostgresClient,
  sql: string,
  bindings: readonly Binding[],
): Promise<Row[]> {
  const { rows } = await client.query(numbered(sql), bindings.map(toPostgresValue))
  return rows
}

async function statement(
  client: PostgresClient,
  sql: string,
  bindings: readonly Binding[],
): Promise<StatementResult> {
  const result = await client.query(numbered(sql), bindings.map(toPostgresValue))
  if (sql === 'commit' && result.command === 'ROLLBACK') {
    // After an error PostgreSQL undoes the whole transaction, even when the code caught the error.
    throw new Error('The transaction was rolled back, because one of its queries failed.')
  }
  // An insert that asks for its id ends in \`returning "id"\`.
  const [id] = Object.values(result.rows[0] ?? {})
  return { changes: result.rowCount ?? 0, lastInsertId: Number(id ?? 0) }
}

/** Number the placeholders (\`?\` becomes \`$1\`), leaving quoted text and comments alone. */
function numbered(sql: string): string {
  let count = 0
  return sql.replaceAll(/'(?:[^']|'')*'|"[^"]*"|--[^\\n]*|\\?/g, (part) =>
    part === '?' ? '$' + String((count += 1)) : part,
  )
}

/** Dates are sent as UTC. The client would use the time zone of this server. */
function toPostgresValue(value: Binding): Binding {
  if (value instanceof Date) return value.toISOString()
  return typeof value === 'bigint' ? value.toString() : value
}

/** Counts and ids are numbers, as with the other databases, unless they are too large to be exact. */
function toNumber(value: string): number | string {
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : value
}
`
const mysqlDriver = `/**
 * A MySQL/MariaDB {@link Driver} for @plinthjs/database, backed by the \`mysql2\` client. The framework
 * stays dependency-free, so the actual database client lives here in the application; @plinthjs/database
 * supplies the MySQL SQL grammar. Only loaded when DB_CONNECTION=mysql (or mariadb) - SQLite apps
 * never touch \`mysql2\`.
 *
 * Install the client (already in package.json): \`npm install mysql2\`.
 */
import { createRequire } from 'node:module'

import type { Binding, Driver, ReservedDriver, Row, StatementResult } from '@plinthjs/database'

const requireModule = createRequire(import.meta.url)

/** Connection settings for {@link MySqlDriver}. */
export interface MySqlConfig {
  host: string
  port: number
  user: string
  password: string
  database: string
  /** The most connections to open at once. */
  connectionLimit?: number
  /** The collation of the connection, as in utf8mb4_unicode_ci. */
  charset?: string
}

/** The slice of the \`mysql2/promise\` pool API this driver uses. */
interface MySqlClient {
  query(sql: string, values: readonly unknown[]): Promise<[unknown, unknown]>
}

interface MySqlPool extends MySqlClient {
  getConnection(): Promise<MySqlClient & { release(): void; destroy(): void }>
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
        options: MySqlConfig & { waitForConnections: boolean; timezone: string },
      ): MySqlPool
    }
    this.pool = mysql.createPool({ connectionLimit: 10, ...config, waitForConnections: true, timezone: 'Z' })
  }

  select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    return select(this.pool, sql, bindings)
  }

  statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult> {
    return statement(this.pool, sql, bindings)
  }

  /** One connection of the pool: every query of a transaction has to run on the same one. */
  async reserve(): Promise<ReservedDriver> {
    const connection = await this.pool.getConnection()
    return {
      select: (sql, bindings) => select(connection, sql, bindings),
      statement: (sql, bindings) => statement(connection, sql, bindings),
      release: (broken = false) => {
        if (broken) connection.destroy()
        else connection.release()
      },
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

async function select(client: MySqlClient, sql: string, bindings: readonly Binding[]): Promise<Row[]> {
  const [rows] = await client.query(sql, bindings.map(toMysqlValue))
  return rows as Row[]
}

async function statement(
  client: MySqlClient,
  sql: string,
  bindings: readonly Binding[],
): Promise<StatementResult> {
  const [result] = await client.query(sql, bindings.map(toMysqlValue))
  const header = result as MySqlResultHeader
  return { changes: header.affectedRows ?? 0, lastInsertId: header.insertId ?? 0 }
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
 * default is SQLite (zero-config), DB_CONNECTION=mysql or pgsql uses the driver in src/database.
 */
import { ServiceProvider } from '@plinthjs/core'
import { Connection, sqliteConnection } from '@plinthjs/database'
import { ExceptionHandler, EXCEPTION_HANDLER } from '@plinthjs/http'
import { handlersFromConfig, Logger } from '@plinthjs/logging'

import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { MySqlDriver } from '../database/mysql-driver.js'
import { PostgresDriver } from '../database/postgres-driver.js'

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

  /** Build the {@link Connection} for the default-configured driver. */
  private makeConnection(): Connection {
    const config = this.app.config
    const name = config.get<string>('database.default', 'sqlite')
    const connections = config.get<Record<string, Record<string, unknown>>>(
      'database.connections',
      {},
    )
    const connection = connections[name] ?? {}
    const driver = String(connection['driver'] ?? 'sqlite')
    if (!['sqlite', 'mysql', 'mariadb', 'pgsql'].includes(driver)) {
      throw new Error(
        \`Unsupported database driver [\${driver}] for connection [\${name}]. This app ships sqlite, mysql, mariadb and pgsql drivers; add a driver in AppServiceProvider.buildConnection() to use another.\`,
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
          connectionLimit: Number(connection['pool'] ?? 10),
          charset: String(connection['collation'] ?? 'utf8mb4_unicode_ci'),
        }),
      )
    }

    if (driver === 'pgsql') {
      return new Connection(
        new PostgresDriver({
          host: String(connection['host'] ?? '127.0.0.1'),
          port: Number(connection['port'] ?? 5432),
          user: String(connection['username'] ?? 'postgres'),
          password: String(connection['password'] ?? ''),
          database: String(connection['database'] ?? ''),
          schema: String(connection['schema'] ?? 'public'),
          connectionLimit: Number(connection['pool'] ?? 10),
          ssl: connection['ssl'] === true,
        }),
      )
    }

    // SQLite (the zero-config default) - ensure the parent directory exists, then open the file.
    const file = resolve(String(connection['database'] ?? 'storage/database.sqlite'))
    mkdirSync(dirname(file), { recursive: true })
    return sqliteConnection({
      filename: file,
      foreignKeys: connection['foreignKeyConstraints'] !== false,
    })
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
      table.text('two_factor_secret').nullable()
      table.text('two_factor_recovery_codes').nullable()
      table.bigInteger('two_factor_confirmed_at').nullable()
      table.timestamps()
    })

    await schema.create('password_reset_tokens', (table) => {
      table.string('email').primary()
      table.string('token')
      table.integer('created_at')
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
      table.longText('payload')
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
      table.longText('payload')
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

const databaseSeederPlinth = `/**
 * The root database seeder. Creates a ready-to-use demo account with
 * a scrypt-hashed password so you can sign in immediately:
 *
 *   Email:    test@example.com
 *   Password: password
 *
 * Run it with: npx plinth db seed
 */
import { Seeder } from '@plinthjs/database'
import { Hasher } from '@plinthjs/encryption'

import { app } from '../../support/container.js'

import type { Connection } from '@plinthjs/database'
import type { HashOptions } from '@plinthjs/encryption'

/** The seeded demo account. */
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
      password: new Hasher(app().config.get<HashOptions>('hashing', {})).make(DEMO_PASSWORD),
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

const helloCommand = `import { Command } from '@plinthjs/console'

/** An example: \`plinth hello Ada\`. Change it, or create your own with \`plinth add command\`. */
export class HelloCommand extends Command {
  static override signature = 'hello {name=there : Who to greet}'
  static override description = 'Say hello (an example in src/commands)'

  override handle(): number {
    this.info('Hello, ' + String(this.argument('name')) + '!')
    return 0
  }
}
`

// ── add * generators ──────────────────────────

const routesConsole = `/**
 * Console routes: the commands behind \`plinth <command>\`. The framework's are registered here, and
 * every command class in src/commands is loaded as well (\`plinth add command\` creates one).
 */
import { cacheCommands } from '@plinthjs/cache'
import { appCommands, generatorCommands, loadCommands } from '@plinthjs/console'
import { databaseCommands } from '@plinthjs/database'
import { httpCommands } from '@plinthjs/http'
import { mailCommands } from '@plinthjs/mail'
import { queueCommands } from '@plinthjs/queue'
import { replCommands } from '@plinthjs/repl'
import { scheduleCommands } from '@plinthjs/scheduling'

import { buildRouter } from '../bootstrap/router.js'
import { CACHE } from '../providers/cache-service-provider.js'
import { MAIL } from '../providers/mail-service-provider.js'
import { FAILED_JOBS } from '../providers/queue-service-provider.js'
import { leftovers } from '../support/cleanup.js'
import { app, db } from '../support/container.js'
import { queue } from '../support/queue.js'
import { buildSchedule } from './schedule.js'

import type { CacheManager } from '@plinthjs/cache'
import type { Kernel } from '@plinthjs/console'
import type { MailManager } from '@plinthjs/mail'
import type { DatabaseFailedJobs } from '@plinthjs/queue'

/** Register every command on the given kernel. */
export async function registerConsole(kernel: Kernel): Promise<void> {
  kernel
    .registerAll(appCommands(() => app().config, { clean: leftovers }))
    .registerAll(generatorCommands())
    .registerAll(
      databaseCommands(db, {
        migrationsPath: 'src/database/migrations',
        seedersPath: 'src/database/seeders',
        migrationsTable: app().config.string('database.migrations', 'migrations'),
      }),
    )
    .registerAll(httpCommands(buildRouter))
    .registerAll(cacheCommands(() => app().make<CacheManager>(CACHE)))
    .registerAll(mailCommands(() => app().make<MailManager>(MAIL)))
    .registerAll(
      queueCommands({
        queue,
        failed: () => app().make<DatabaseFailedJobs>(FAILED_JOBS),
        worker: () => ({
          queues: app().config.get<string[]>('queue.names', ['default']),
          sleep: app().config.integer('queue.sleep', 1),
        }),
      }),
    )
    .registerAll(scheduleCommands(buildSchedule))
    // What \`plinth app shell\` makes available by name.
    .registerAll(replCommands(() => ({ app: app(), db: db(), queue: queue() })))
    .registerAll(await loadCommands('src/commands'))
}
`

const supportCleanupAuth = `/** What \`plinth app clean\` deletes. src/routes/schedule.ts runs it every night. */
import { PASSWORD_TOKENS, SESSION_MANAGER } from '../providers/auth-service-provider.js'
import { CACHE } from '../providers/cache-service-provider.js'
import { JOB_HISTORY } from '../providers/queue-service-provider.js'
import { app } from './container.js'

import type { TokenRepository } from '@plinthjs/auth'
import type { CacheManager } from '@plinthjs/cache'
import type { DatabaseJobHistory } from '@plinthjs/queue'
import type { SessionManager } from '@plinthjs/session'

export const leftovers: Record<string, () => Promise<unknown>> = {
  'expired cache entries': () => app().make<CacheManager>(CACHE).store().prune(),
  'expired sessions': () =>
    app()
      .make<SessionManager>(SESSION_MANAGER)
      .prune(app().config.integer('session.lifetime', 120) * 60),
  'expired password reset links': () =>
    app().make<TokenRepository>(PASSWORD_TOKENS).deleteExpired(),
  'old job history': () =>
    app()
      .make<DatabaseJobHistory>(JOB_HISTORY)
      .prune(app().config.integer('queue.history.days', 7) * 86_400),
}
`

const routesSchedule = `/**
 * Scheduled tasks. In production run \`plinth schedule watch\` as a service, or call
 * \`plinth schedule tick\` from cron every minute. \`plinth schedule list\` shows what is here.
 */
import { Schedule } from '@plinthjs/scheduling'

import { leftovers } from '../support/cleanup.js'
import { app } from '../support/container.js'

export function buildSchedule(): Schedule {
  const schedule = new Schedule()
    .useEnvironment(app().config.string('app.env', 'production'))
    .useTimezone(app().config.string('app.timezone', 'UTC'))

  schedule
    .call(async () => {
      for (const clean of Object.values(leftovers)) await clean()
    }, 'clean up')
    .dailyAt('03:00')

  // schedule
  //   .call(() => dispatch(new PruneOldPosts()), 'posts:prune')
  //   .dailyAt('03:00')
  //   .withoutOverlapping()

  return schedule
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
await registerConsole(kernel)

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

const vitestConfig = String.raw`import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The framework opens your commands, migrations and seeders by their path. Running it through
    // Vite as well lets those files import the rest of your app in a test.
    server: { deps: { inline: [/@plinthjs\//] } },
  },
})
`
const consoleTest = `import { ArrayInput, BufferedOutput, createKernel } from '@plinthjs/console'
import { beforeAll, describe, expect, it } from 'vitest'

import { createApplication } from '../../src/bootstrap/app.js'
import { registerConsole } from '../../src/routes/console.js'
import { setApplication } from '../../src/support/container.js'

/** Run \`plinth <words>\` and return what it printed. */
async function plinth(...words: string[]): Promise<{ code: number; output: string }> {
  const kernel = createKernel()
  await registerConsole(kernel)
  const output = new BufferedOutput()
  const code = await kernel.run(words, output, new ArrayInput())
  return { code, output: output.lines.join('\\n') }
}

beforeAll(async () => {
  setApplication(await createApplication({ runningInConsole: true }))
})

describe('plinth hello', () => {
  it('greets by name', async () => {
    const { code, output } = await plinth('hello', 'Ada')
    expect(code).toBe(0)
    expect(output).toContain('Hello, Ada!')
  })
})
`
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

const publicIndexApi = `/**
 * The HTTP entry point. Bootstraps the application, builds the
 * router from the API routes, and serves JSON over node:http.
 */
import { cors, gracefulShutdown, HttpKernel, maintenanceMode, Router, serve } from '@plinthjs/http'

import { createApplication, ensureAppKey } from './bootstrap/app.js'
import { closeDatabase } from './providers/app-service-provider.js'
import { setApplication } from './support/container.js'
import { forceJson, serverOptions } from './support/http.js'
import { registerApiRoutes } from './routes/api.js'

import type { CorsOptions } from '@plinthjs/http'

async function bootstrap(): Promise<void> {
  const app = await createApplication()
  setApplication(app)
  ensureAppKey(app)

  const router = new Router()
  registerApiRoutes(router)

  // cors handles preflight + cross-origin; forceJson makes every error render as JSON, not a redirect.
  const kernel = new HttpKernel(router, {
    container: app,
    middleware: [
      cors(app.config.get<CorsOptions>('cors', {})),
      forceJson(),
      maintenanceMode({ except: ['up'] }),
    ],
  })
  const { host, port, ...options } = serverOptions()
  const server = await serve(kernel, port, host, options)
  gracefulShutdown(server, { onShutdown: closeDatabase })
  console.log(\`\${app.config.string('app.name')} API is running at http://localhost:\${String(port)}/api/health\`)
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
import { EmailVerificationController } from '../controllers/auth/email-verification-controller.js'
import { PasswordResetController } from '../controllers/auth/password-reset-controller.js'
import { RegisteredUserController } from '../controllers/auth/registered-user-controller.js'
import { TwoFactorChallengeController } from '../controllers/auth/two-factor-challenge-controller.js'
import { DashboardController } from '../controllers/dashboard-controller.js'
import { JobsController } from '../controllers/jobs-controller.js'
import { HomeController } from '../controllers/home-controller.js'
import { SettingsController } from '../controllers/settings-controller.js'
import { authenticate } from '../middleware/authenticate.js'
import { jobsAdmin } from '../middleware/jobs-admin.js'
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
    .get('/two-factor-challenge', [TwoFactorChallengeController, 'create'])
    .middleware(guest())
    .name('two-factor')
  router
    .post('/two-factor-challenge', [TwoFactorChallengeController, 'store'])
    .middleware(guest(), throttleAuth())

  // Forgotten passwords. These pages also open for someone who is still logged in.
  router
    .get('/forgot-password', [PasswordResetController, 'create'])
    .name('password.request')
  router
    .post('/forgot-password', [PasswordResetController, 'store'])
    .middleware(throttleAuth())
  router.get('/reset-password/{token}', [PasswordResetController, 'edit']).name('password.reset')
  router.post('/reset-password', [PasswordResetController, 'update']).middleware(throttleAuth())

  // Confirming an email address. Add verified() to the routes that require it.
  router
    .get('/verify-email/{id}/{expires}/{signature}', [EmailVerificationController, 'verify'])
    .name('verification.verify')
  router
    .post('/verify-email', [EmailVerificationController, 'store'])
    .middleware(authenticate(), throttleAuth())

  // Account settings. The forms check a password, so they are rate-limited too.
  router.get('/settings', [SettingsController, 'index']).middleware(authenticate()).name('settings')
  for (const [path, action] of [
    ['/settings/profile', 'updateProfile'],
    ['/settings/password', 'updatePassword'],
    ['/settings/two-factor', 'enableTwoFactor'],
    ['/settings/two-factor/confirm', 'confirmTwoFactor'],
    ['/settings/two-factor/disable', 'disableTwoFactor'],
    ['/settings/delete', 'destroy'],
  ] as const) {
    router.post(path, [SettingsController, action]).middleware(authenticate(), throttleAuth('settings'))
  }

  // The queue, for the people in JOBS_ADMINS.
  router.get('/jobs', [JobsController, 'index']).middleware(jobsAdmin()).name('jobs')
  router.post('/jobs/retry', [JobsController, 'retry']).middleware(jobsAdmin())
  router.post('/jobs/discard', [JobsController, 'discard']).middleware(jobsAdmin())
  router.post('/jobs/clear', [JobsController, 'clear']).middleware(jobsAdmin())

  router
    .post('/logout', [AuthenticatedSessionController, 'destroy'])
    .middleware(authenticate())
    .name('logout')
}
`

// ── PLINTH auth wiring (providers, user provider, middleware, controllers, helpers) ──

const authServiceProvider = `/**
 * Wires authentication services into the container.
 * Binds the password hasher (scrypt), the session manager (file-backed sessions in
 * storage/framework/sessions), and the database-backed user provider used by the auth guards.
 */
import { TwoFactorManager } from '@plinthjs/accounts'
import { DatabaseTokenRepository, EmailVerifier, PasswordBroker } from '@plinthjs/auth'
import { ServiceProvider } from '@plinthjs/core'
import { Encrypter, Hasher } from '@plinthjs/encryption'
import {
  CacheSessionStore,
  DatabaseSessionStore,
  EncryptedSessionStore,
  FileSessionStore,
  SessionManager,
} from '@plinthjs/session'

import { resolve } from 'node:path'

import { DatabaseUserProvider } from '../auth/database-user-provider.js'
import { DatabaseUserRepository } from '../auth/database-user-repository.js'
import { DB } from './app-service-provider.js'
import { CACHE } from './cache-service-provider.js'

import type { TokenRepository, UserProvider } from '@plinthjs/auth'
import type { CacheManager } from '@plinthjs/cache'
import type { Connection } from '@plinthjs/database'
import type { HashOptions } from '@plinthjs/encryption'
import type { SessionStore } from '@plinthjs/session'

/** Container token for the password {@link Hasher}. */
export const HASHER = Symbol.for('app.hasher')
/** Container token for the {@link SessionManager}. */
export const SESSION_MANAGER = Symbol.for('app.session.manager')
/** Container token for the authentication user provider. */
export const USER_PROVIDER = Symbol.for('app.auth.provider')
/** Container token for the users table, as the account pages use it. */
export const USERS = Symbol.for('app.auth.users')
/** Container token for password resets. */
export const PASSWORD_BROKER = Symbol.for('app.auth.passwords')
/** Container token for the emailed password reset tokens. */
export const PASSWORD_TOKENS = Symbol.for('app.auth.password-tokens')
/** Container token for email confirmation links. */
export const EMAIL_VERIFIER = Symbol.for('app.auth.verifier')
/** Container token for two-factor authentication. */
export const TWO_FACTOR = Symbol.for('app.auth.two-factor')

export class AuthServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(HASHER, () => new Hasher(this.app.config.get<HashOptions>('hashing', {})))

    this.app.singleton(SESSION_MANAGER, () => new SessionManager(this.makeSessionStore()))

    this.app.singleton(
      USER_PROVIDER,
      () => new DatabaseUserProvider(this.app.make<Connection>(DB), this.app.make<Hasher>(HASHER)),
    )

    const config = this.app.config
    this.app.singleton(
      USERS,
      () =>
        new DatabaseUserRepository(
          this.app.make<Connection>(DB),
          () =>
            new Encrypter(config.string('app.key'), config.get<string[]>('app.previousKeys', [])),
        ),
    )
    this.app.singleton(
      TWO_FACTOR,
      () =>
        new TwoFactorManager({
          repository: this.app.make<DatabaseUserRepository>(USERS),
          hasher: this.app.make<Hasher>(HASHER),
          recoveryCodeCount: config.integer('auth.twoFactor.recoveryCodes', 8),
        }),
    )
    this.app.singleton(
      PASSWORD_TOKENS,
      () =>
        new DatabaseTokenRepository(this.app.make<Connection>(DB), {
          table: config.string('auth.passwords.table', 'password_reset_tokens'),
          expireMinutes: config.integer('auth.passwords.expire', 60),
          throttleSeconds: config.integer('auth.passwords.throttle', 60),
        }),
    )
    this.app.singleton(
      PASSWORD_BROKER,
      () =>
        new PasswordBroker(
          this.app.make<UserProvider>(USER_PROVIDER),
          this.app.make<TokenRepository>(PASSWORD_TOKENS),
        ),
    )
    this.app.singleton(
      EMAIL_VERIFIER,
      () =>
        new EmailVerifier({
          secret: config.string('app.key'),
          expireMinutes: config.integer('auth.verification.expire', 60),
        }),
    )
  }

  /** The session store of SESSION_DRIVER, encrypted when SESSION_ENCRYPT is on. */
  private makeSessionStore(): SessionStore {
    const config = this.app.config
    const store = this.makePlainSessionStore()
    if (!config.boolean('session.encrypt', false)) return store
    return new EncryptedSessionStore(
      store,
      new Encrypter(config.string('app.key'), config.get<string[]>('app.previousKeys', [])),
    )
  }

  private makePlainSessionStore(): SessionStore {
    const config = this.app.config
    const lifetimeSeconds = config.integer('session.lifetime', 120) * 60
    const driver = config.string('session.driver', 'file')
    switch (driver) {
      case 'file':
        return new FileSessionStore(
          resolve(config.string('session.files', 'storage/framework/sessions')),
        )
      case 'database':
        return new DatabaseSessionStore(this.app.make<Connection>(DB), {
          table: config.string('session.table', 'sessions'),
          lifetimeSeconds,
        })
      case 'redis':
        // A store of config/cache.ts, so flushing that store also logs everyone out.
        return new CacheSessionStore(
          this.app.make<CacheManager>(CACHE).store(config.string('session.store', 'redis')),
          { lifetimeSeconds, prefix: config.string('session.prefix', 'session:') },
        )
      default:
        throw new Error(\`Unknown SESSION_DRIVER [\${driver}]. Use file, database or redis.\`)
    }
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
  const guard = new SessionGuard(app().make<UserProvider>(USER_PROVIDER), session(request))
  return guard.setRememberDuration(app().config.integer('auth.remember.days', 400) * 1440)
}

/** The cookie that logs a remembered visitor back in after their session has ended. */
export function rememberCookie(): string {
  return app().config.string('auth.remember.cookie', 'plinth_remember')
}

const SAME_SITE = { lax: 'Lax', strict: 'Strict', none: 'None' } as const

/** What the session, "Remember me" and CSRF cookies share, from config/session.ts. */
export function cookieOptions(): {
  path: string
  secure: boolean
  sameSite: 'Lax' | 'Strict' | 'None'
  domain?: string
} {
  const config = app().config
  const domain = config.get<string | null>('session.domain', null)
  const setting = config.string('session.sameSite', 'lax').toLowerCase()
  if (!Object.hasOwn(SAME_SITE, setting)) {
    throw new Error(\`Unknown SESSION_SAME_SITE [\${setting}]. Use lax, strict or none.\`)
  }
  return {
    path: config.string('session.path', '/'),
    secure: config.boolean('session.secure', false),
    sameSite: SAME_SITE[setting as keyof typeof SAME_SITE],
    ...(domain ? { domain } : {}),
  }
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
import { join, relative, resolve, sep } from 'node:path'

import { currentUser } from './auth.js'
import { app } from './container.js'

import type { Request } from '@plinthjs/http'

let engine: ViewEngine | undefined

/** The src/resources/views directory of the running app. */
function viewsRoot(): string {
  return resolve(app().config.string('view.path', 'src/resources/views'))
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

/** Build the engine with every view registered under its dotted name (rebuilt per request in dev). */
function viewEngine(): ViewEngine {
  if (engine !== undefined && app().config.boolean('view.cache', false)) return engine
  const root = viewsRoot()
  const built = new ViewEngine()
  built.share({
    appName: app().config.string('app.name'),
    locale: app().config.string('app.locale', 'en'),
  })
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
export function view(
  request: Request,
  name: string,
  data: Record<string, unknown> = {},
  status = 200,
): Response {
  const session = getSession(request)
  // Validation flashes a list of messages per field; pages show the first.
  const errors = Object.fromEntries(
    Object.entries(session?.get<Record<string, string | string[]>>('errors') ?? {}).map(
      ([field, messages]) => [field, Array.isArray(messages) ? messages[0] : messages],
    ),
  )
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
    status,
  )
}
`

const supportHttp = `/**
 * HTTP response helpers - the familiar \`redirect()\` / \`back()\` globals. Chain
 * \`.withErrors()\`/\`.withInput()\`/\`.with()\` on the result; the session middleware flashes them for
 * the next request, so a failed form just \`return redirect('/login').withErrors({ ... })\`.
 */
import { requestLogger, Response, throttle } from '@plinthjs/http'
import { RateLimiter } from '@plinthjs/rate-limiter'

import { app } from './container.js'

import type { Middleware, Request, ServerOptions } from '@plinthjs/http'

/** One process-wide limiter shared by every throttle in the app (the \`RateLimiter\` facade analogue). */
export const limiter = new RateLimiter()

/** Limit how often one IP address may call a route. The limits are \`throttle\` in config/auth.ts. */
export function throttleAuth(limit: 'login' | 'settings' | 'resetLink' = 'login'): Middleware {
  return (request, next) => {
    const config = app().config
    return throttle({
      limiter,
      max: config.integer(\`auth.throttle.\${limit}\`),
      decaySeconds: config.integer('auth.throttle.seconds', 60),
      key: (req) => \`auth|\${req.path()}|\${req.ip() ?? 'unknown'}\`,
    })(request, next)
  }
}

/** Where and how the server listens, from config/app.ts. */
export function serverOptions(): ServerOptions & { host: string | undefined; port: number } {
  const config = app().config
  const proxies = String(config.get('app.trustedProxies', '')).trim()
  return {
    host: String(config.get('app.host', '')) || undefined,
    port: config.integer('app.port', 3000),
    maxBodyBytes: config.integer('app.maxBodyKb', 1024) * 1024,
    trustedProxies:
      proxies === '*' ? true : proxies.split(',').map((entry) => entry.trim()).filter(Boolean),
    onRequest: config.boolean('app.logRequests', false) ? requestLogger() : undefined,
  }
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
 * session, or from the remember-me cookie, and attaches a view-safe copy to the request (read via
 * \`currentUser()\`). Runs after the session middleware so every downstream layer (routes,
 * controllers, views) sees the auth state.
 */
import { GenericUser, PASSWORD_HASH_SESSION_KEY } from '@plinthjs/auth'
import { getSession } from '@plinthjs/session'

import { auth, AUTH_USER, rememberCookie } from '../support/auth.js'

import type { AuthUser } from '../support/auth.js'
import type { Middleware } from '@plinthjs/http'

export function shareCurrentUser(): Middleware {
  return async (request, next) => {
    const session = getSession(request)
    if (session === undefined) return next(request)

    const guard = auth(request)
    let found = await guard.user()
    if (found !== null && session.get(PASSWORD_HASH_SESSION_KEY) !== found.getAuthPassword()) {
      // The password was changed after this session logged in: whoever has it must log in again.
      await guard.logoutCurrentDevice()
      found = null
    }
    if (found === null) {
      const recaller = request.cookie(rememberCookie())
      if (recaller !== undefined) found = await guard.loginUsingRecaller(recaller)
    }
    if (!(found instanceof GenericUser)) return next(request)

    const row = found.attributes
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

const registeredUserController = `/**
 * Registration. Shows the form and creates
 * the user (hashing the password with scrypt), then signs them in and sends them to the dashboard.
 */
import { session } from '@plinthjs/session'
import { validate } from '@plinthjs/validation'

import { Controller } from '../controller.js'
import { SendVerificationEmail } from '../../jobs/send-verification-email.js'
import { HASHER } from '../../providers/auth-service-provider.js'
import { queueEmail } from '../../support/account.js'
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
    await validate(
      request,
      {
        name: 'required|string|max:255',
        email: 'required|email|max:255',
        password: 'required|string|min:8|confirmed',
      },
      {
        'password.min': 'Use at least 8 characters.',
        'password.confirmed': 'The two passwords do not match.',
      },
    )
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
    session(request).flash('status', 'Your account is ready.')

    await queueEmail(new SendVerificationEmail(id))
    return redirect('/dashboard')
  }
}
`

const authenticatedSessionController = `/**
 * Login + logout. Checks the credentials, asks for a code when the account has two-factor
 * authentication, and otherwise logs in. The guard gives the session a new id on login (thwarting
 * fixation), and logout invalidates it.
 */
import { AttemptToAuthenticate } from '@plinthjs/accounts'
import { session } from '@plinthjs/session'
import { validate } from '@plinthjs/validation'

import { Controller } from '../controller.js'
import { PENDING_LOGIN } from './two-factor-challenge-controller.js'
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../database/seeders/database-seeder.js'
import { completeLogin, hasher, twoFactor, users } from '../../support/account.js'
import { auth, cookieOptions, rememberCookie } from '../../support/auth.js'
import { app } from '../../support/container.js'
import { redirect } from '../../support/http.js'
import { view } from '../../support/view.js'

import type { Request, Response } from '@plinthjs/http'

export class AuthenticatedSessionController extends Controller {
  /** GET /login - show the login form, filled in with the seeded demo account outside production. */
  create(request: Request): Response {
    const demo = app().config.string('app.env', 'production') !== 'production'
    return view(request, 'auth.login', {
      demoEmail: demo ? DEMO_EMAIL : '',
      demoPassword: demo ? DEMO_PASSWORD : '',
    })
  }

  /** POST /login - validate, attempt the credentials, and redirect to the dashboard on success. */
  async store(request: Request): Promise<Response> {
    await validate(request, { email: 'required|email', password: 'required|string' })
    const email = request.string('email')

    const user = await new AttemptToAuthenticate(users(), hasher()).handle({
      email,
      password: request.string('password'),
    })
    if (user === null) {
      return redirect('/login')
        .withErrors({ email: 'These credentials do not match our records.' })
        .withInput({ email })
    }

    const remember = request.boolean('remember')
    if (twoFactor().isEnabled(user)) {
      // Not logged in yet: the next page asks for a code.
      session(request).put(PENDING_LOGIN, { id: user.getAuthIdentifier(), remember, at: Date.now() })
      return redirect('/two-factor-challenge')
    }
    return completeLogin(request, user, remember)
  }

  /** POST /logout - log the user out and invalidate the session. */
  async destroy(request: Request): Promise<Response> {
    await auth(request).logout()
    session(request).invalidate()
    return redirect('/').cookie(rememberCookie(), '', { ...cookieOptions(), maxAge: 0, httpOnly: true })
  }
}
`

const publicIndexPlinth = `/**
 * The HTTP entry point. Bootstraps the application, registers the
 * global middleware (session, CSRF, and current-user sharing), builds the router from the web routes,
 * and serves it over node:http.
 */
import {
  EXCEPTION_HANDLER,
  gracefulShutdown,
  HttpKernel,
  maintenanceMode,
  Router,
  securityHeaders,
  serve,
} from '@plinthjs/http'
import { startSession, verifyCsrfToken } from '@plinthjs/session'

import { createApplication, ensureAppKey } from './bootstrap/app.js'
import { shareCurrentUser } from './middleware/share-current-user.js'
import { closeDatabase } from './providers/app-service-provider.js'
import { SESSION_MANAGER } from './providers/auth-service-provider.js'
import { setApplication } from './support/container.js'
import { cookieOptions } from './support/auth.js'
import { registerErrorPages } from './support/errors.js'
import { serverOptions } from './support/http.js'
import { registerWebRoutes } from './routes/web.js'

import type { ExceptionHandler } from '@plinthjs/http'
import type { SessionManager } from '@plinthjs/session'

async function bootstrap(): Promise<void> {
  const app = await createApplication()
  setApplication(app)
  ensureAppKey(app)

  const config = app.config
  const production = config.string('app.env', 'production') === 'production'
  const manager = app.make<SessionManager>(SESSION_MANAGER)

  registerErrorPages(app.make<ExceptionHandler>(EXCEPTION_HANDLER), config.boolean('app.debug', false))

  const router = new Router()
  registerWebRoutes(router)

  const kernel = new HttpKernel(router, {
    container: app,
    // Order: security headers → session → CSRF → current-user. All driven by config/*.
    middleware: [
      securityHeaders({ hsts: production }),
      maintenanceMode({ except: ['up'] }), // \`plinth app pause\` and \`plinth app resume\`
      startSession(manager, {
        cookie: config.string('session.cookie', 'plinth_session'),
        lifetime: config.integer('session.lifetime', 120) * 60,
        expireOnClose: config.boolean('session.expireOnClose', false),
        httpOnly: config.boolean('session.httpOnly', true),
        ...cookieOptions(),
      }),
      verifyCsrfToken({ cookie: false }),
      shareCurrentUser(),
    ],
  })

  const { host, port, ...options } = serverOptions()
  const server = await serve(kernel, port, host, options)
  // Drain in-flight requests and close the DB on SIGTERM/SIGINT (k8s/systemd rolling deploys).
  gracefulShutdown(server, { onShutdown: closeDatabase })
  console.log(\`\${config.string('app.name')} is running at http://localhost:\${String(port)}\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

// ── SPA frontends (Vue / React via @plinthjs/vite) ─────────────────────────────────

const routesWebSpa = `/**
 * Web routes: the JSON endpoints, and a fallback that serves the frontend.
 */
import { NotFoundHttpException, Response } from '@plinthjs/http'

import { existsSync, statSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'

import { HomeController } from '../controllers/home-controller.js'
import { registerAccountRoutes } from './account.js'

import type { Request, Router } from '@plinthjs/http'

const BUILD_DIR = join(process.cwd(), 'public', 'build')

export function registerWebRoutes(router: Router): void {
  registerAccountRoutes(router)
  router.get('/api/message', [HomeController, 'message']).name('api.message')

  // Health check.
  router.get('/up', (): Response => Response.html('OK')).name('up')

  // Everything else is a built JS or CSS file, or a page of the frontend, which has its own router
  // (src/resources/js). In development the Vite dev server serves the files.
  router.fallback((request: Request) => {
    const path = request.path()
    if (path.startsWith('/build/')) return serveBuildAsset(path)
    if (path === '/api' || path.startsWith('/api/')) throw new NotFoundHttpException()
    return new HomeController().index(request)
  })
}

function serveBuildAsset(path: string): Response {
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
import { escapeHtml } from '@plinthjs/view'

import { join } from 'node:path'

import { app } from '../support/container.js'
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
    return Response.json({ message: 'Hello from Plinth' })
  }
}

function shell(head: string): string {
  const name = escapeHtml(app().config.string('app.name'))
  const locale = escapeHtml(app().config.string('app.locale', 'en'))
  return \`${spaShell}\`
}
`

const homeControllerVue = `/**
 * Serves the Vue single-page app - renders the HTML shell with the @plinthjs/vite tags and an empty
 * #app mount point; Vue boots client-side and fetches GET /api/message.
 */
import { Response } from '@plinthjs/http'
import { Vite } from '@plinthjs/vite'
import { escapeHtml } from '@plinthjs/view'

import { join } from 'node:path'

import { app } from '../support/container.js'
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
    return Response.json({ message: 'Hello from Plinth' })
  }
}

function shell(head: string): string {
  const name = escapeHtml(app().config.string('app.name'))
  const locale = escapeHtml(app().config.string('app.locale', 'en'))
  return \`${spaShell}\`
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
import { registerAccountRoutes } from './account.js'

import type { Router } from '@plinthjs/http'

export function registerApiRoutes(router: Router): void {
  registerAccountRoutes(router)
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
    "node": ">=22.18"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "node --enable-source-maps dist/server.js",
    "build": "tsup src/server.ts --format esm --target es2022 --clean --sourcemap",
    "plinth": "plinth",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/accounts": "{{plinthVersion}}",
    "@plinthjs/auth": "{{plinthVersion}}",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/cli": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/encryption": "{{plinthVersion}}",
    "@plinthjs/events": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/queue": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/repl": "{{plinthVersion}}",
    "@plinthjs/scheduling": "{{plinthVersion}}",
    "@plinthjs/session": "{{plinthVersion}}",
    "@plinthjs/storage": "{{plinthVersion}}",
    "@plinthjs/validation": "{{plinthVersion}}",
    "@plinthjs/view": "{{plinthVersion}}",
    "mysql2": "^3.11.0",
    "pg": "^8.13.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsup": "^9.0.0",
    "typescript": "^5.7.2",
    "vitest": "^5.1.2"
  }
}
`

const apiPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22.18"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "node --enable-source-maps dist/server.js",
    "build": "tsup src/server.ts --format esm --target es2022 --clean --sourcemap",
    "plinth": "plinth",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/accounts": "{{plinthVersion}}",
    "@plinthjs/api-tokens": "{{plinthVersion}}",
    "@plinthjs/auth": "{{plinthVersion}}",
    "@plinthjs/encryption": "{{plinthVersion}}",
    "@plinthjs/events": "{{plinthVersion}}",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/cli": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/queue": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/repl": "{{plinthVersion}}",
    "@plinthjs/scheduling": "{{plinthVersion}}",
    "@plinthjs/storage": "{{plinthVersion}}",
    "@plinthjs/validation": "{{plinthVersion}}",
    "@plinthjs/view": "{{plinthVersion}}",
    "mysql2": "^3.11.0",
    "pg": "^8.13.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsup": "^9.0.0",
    "typescript": "^5.7.2",
    "vitest": "^5.1.2"
  }
}
`

const reactPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22.18"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "node --enable-source-maps dist/server.js",
    "build": "tsup src/server.ts --format esm --target es2022 --clean --sourcemap",
    "plinth": "plinth",
    "frontend:dev": "vite",
    "frontend:build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit && tsc --noEmit -p src/resources"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/accounts": "{{plinthVersion}}",
    "@plinthjs/auth": "{{plinthVersion}}",
    "@plinthjs/encryption": "{{plinthVersion}}",
    "@plinthjs/events": "{{plinthVersion}}",
    "@plinthjs/session": "{{plinthVersion}}",
    "@plinthjs/validation": "{{plinthVersion}}",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/cli": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/queue": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/repl": "{{plinthVersion}}",
    "@plinthjs/scheduling": "{{plinthVersion}}",
    "@plinthjs/storage": "{{plinthVersion}}",
    "@plinthjs/view": "{{plinthVersion}}",
    "@plinthjs/vite": "{{plinthVersion}}",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^7.18.8",
    "mysql2": "^3.11.0",
    "pg": "^8.13.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@types/react": "^18.3.12",
    "@types/react-dom": "^18.3.1",
    "@vitejs/plugin-react": "^6.4.0",
    "@plinthjs/vite-plugin": "{{plinthVersion}}",
    "tsup": "^9.0.0",
    "typescript": "^5.7.2",
    "vite": "^8.4.6",
    "vitest": "^5.1.2"
  }
}
`

const vuePackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22.18"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "node --enable-source-maps dist/server.js",
    "build": "tsup src/server.ts --format esm --target es2022 --clean --sourcemap",
    "plinth": "plinth",
    "frontend:dev": "vite",
    "frontend:build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit && vue-tsc --noEmit -p src/resources"
  },
  "dependencies": {
    "tsx": "^4.19.2",
    "@plinthjs/accounts": "{{plinthVersion}}",
    "@plinthjs/auth": "{{plinthVersion}}",
    "@plinthjs/encryption": "{{plinthVersion}}",
    "@plinthjs/events": "{{plinthVersion}}",
    "@plinthjs/session": "{{plinthVersion}}",
    "@plinthjs/validation": "{{plinthVersion}}",
    "@plinthjs/cache": "{{plinthVersion}}",
    "@plinthjs/cli": "{{plinthVersion}}",
    "@plinthjs/console": "{{plinthVersion}}",
    "@plinthjs/core": "{{plinthVersion}}",
    "@plinthjs/database": "{{plinthVersion}}",
    "@plinthjs/support": "{{plinthVersion}}",
    "@plinthjs/http": "{{plinthVersion}}",
    "@plinthjs/logging": "{{plinthVersion}}",
    "@plinthjs/mail": "{{plinthVersion}}",
    "@plinthjs/queue": "{{plinthVersion}}",
    "@plinthjs/rate-limiter": "{{plinthVersion}}",
    "@plinthjs/redis": "{{plinthVersion}}",
    "@plinthjs/repl": "{{plinthVersion}}",
    "@plinthjs/scheduling": "{{plinthVersion}}",
    "@plinthjs/storage": "{{plinthVersion}}",
    "@plinthjs/view": "{{plinthVersion}}",
    "@plinthjs/vite": "{{plinthVersion}}",
    "vue": "^3.5.13",
    "vue-router": "^4.5.0",
    "mysql2": "^3.11.0",
    "pg": "^8.13.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@vitejs/plugin-vue": "^6.1.2",
    "@plinthjs/vite-plugin": "{{plinthVersion}}",
    "tsup": "^9.0.0",
    "typescript": "^5.7.2",
    "vite": "^8.4.6",
    "vitest": "^5.1.2",
    "vue-tsc": "^3.4.5"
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
│   ├── commands/                # console commands (db migrate, db seed, add *, ...)
│   ├── support/                 # small helpers (container, http, view, auth)
│   ├── bootstrap/{app.ts, providers.ts}
│   ├── config/{app.ts, database.ts}
│   ├── database/{migrations, seeders, factories}/
│   ├── resources/               # views, emails and frontend sources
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
npx plinth db migrate   # create the SQLite schema (storage/database.sqlite)
npx plinth db seed   # create the demo account (test@example.com / password)
npm run dev               # serve on http://localhost:3000
\`\`\`

The login page is pre-filled with the seeded demo account - **test@example.com** / **password** - so
you can sign in with one click.

## Accounts

Sign-up, log-in, forgotten passwords, email confirmation, two-factor authentication and a settings page are
ready to use. With \`MAIL_MAILER=log\` the emails, links included, are printed in the terminal. Before you
deploy, set \`APP_URL\` and a real mailer, then check it with \`npx plinth mail try you@example.com\`.

The look of every email is in \`src/resources/mail/layout.html\`. Write your own with \`npx plinth add mail Welcome\`
and send it with \`await mail().to(user.email).queue(new Welcome())\`.

## Plinth

\`\`\`bash
npx plinth list      # list commands
npx plinth db migrate   # run database migrations
npx plinth db seed   # seed the database
npx plinth hello     # the example command in src/commands
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const apiReadme = `# {{name}}

A [Plinth](https://github.com/anilkumarthakur60/plinthjs) JSON API, scaffolded with \`create-plinthjs-app\`. Its directory layout
mirrors a default app, rooted under \`src/\`.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npx plinth db migrate
npm run dev               # serve on http://localhost:3000
\`\`\`

## Endpoints

| Method | Path          | Description                            |
| ------ | ------------- | -------------------------------------- |
| GET    | \`/api/health\` | Liveness probe; returns \`{ status }\`.  |
| POST   | \`/api/greet\`  | Validates \`{ name }\`, echoes a hello.  |

## Accounts

Sign up, log in, password reset, email confirmation, two-factor authentication and account settings
work from the start. The endpoints are in \`src/routes/account.ts\`, and \`POST /api/login\`
answers with a \`token\`. Send it as \`Authorization: Bearer <token>\`. Set \`FRONTEND_URL\` in \`.env\` to the
website or app that uses this API, so that password reset links open there.

With \`MAIL_MAILER=log\` the emails are printed in the terminal, links included.

## Plinth

\`\`\`bash
npx plinth list      # db migrate, db seed, hello, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const reactReadme = `# {{name}}

A [Plinth](https://github.com/anilkumarthakur60/plinthjs) web app with a **Vite + React** frontend, scaffolded with
\`create-plinthjs-app\`. All code lives under \`src/\`; \`public/\`, \`storage/\` and \`tests/\` sit at the root.

## Getting started

Run the Vite dev server and the Plinth server side by side:

\`\`\`bash
cp .env.example .env
npm install
npx plinth db migrate    # create the SQLite schema
npm run frontend:dev       # Vite - HMR for src/resources/js/* on :5173
npm run dev                # Plinth - serves the shell + /api/message on :3000
\`\`\`

Plinth serves an HTML shell with an empty \`<div id="app">\` plus the \`@plinthjs/vite\` tags; React boots
client-side from \`src/resources/js/app.tsx\` and shows the page for the address. Build for production with
\`npm run frontend:build\`.

## Accounts

Sign up, log in, password reset, email confirmation, two-factor authentication and account settings
work from the start. The endpoints are in \`src/routes/account.ts\`, and the pages in
\`src/resources/js/pages\`. \`npx plinth db seed\` creates the demo account \`test@example.com\` with the
password \`password\`.

With \`MAIL_MAILER=log\` the emails are printed in the terminal, links included.

## Plinth

\`\`\`bash
npx plinth list       # db migrate, db seed, hello, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const vueReadme = `# {{name}}

A [Plinth](https://github.com/anilkumarthakur60/plinthjs) web app with a **Vite + Vue** frontend, scaffolded with
\`create-plinthjs-app\`. All code lives under \`src/\`; \`public/\`, \`storage/\` and \`tests/\` sit at the root.

## Getting started

Run the Vite dev server and the Plinth server side by side:

\`\`\`bash
cp .env.example .env
npm install
npx plinth db migrate    # create the SQLite schema
npm run frontend:dev       # Vite - HMR for src/resources/js/* on :5173
npm run dev                # Plinth - serves the shell + /api/message on :3000
\`\`\`

Plinth serves an HTML shell with an empty \`<div id="app">\` plus the \`@plinthjs/vite\` tags; Vue boots
client-side from \`src/resources/js/app.ts\` (mounting \`src/resources/js/App.vue\`) and shows
the page for the address. Build for production with \`npm run frontend:build\`.

## Accounts

Sign up, log in, password reset, email confirmation, two-factor authentication and account settings
work from the start. The endpoints are in \`src/routes/account.ts\`, and the pages in
\`src/resources/js/pages\`. \`npx plinth db seed\` creates the demo account \`test@example.com\` with the
password \`password\`.

With \`MAIL_MAILER=log\` the emails are printed in the terminal, links included.

## Plinth

\`\`\`bash
npx plinth list       # db migrate, db seed, hello, …
\`\`\`

${structureBlurb}

## Note on dependencies

The \`@plinthjs/*\` packages are declared at \`{{plinthVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Plinth monorepo, scaffold with \`--link\` to
use \`workspace:*\` ranges instead.
`

const configView = `/**
 * Views: where the .html files are, and whether each is compiled once and kept. Turn the cache off
 * while editing them.
 */
import { env } from '@plinthjs/core'

export default {
  path: 'src/resources/views',
  cache: env('VIEW_CACHE', env('APP_ENV', 'production') === 'production'),
}
`

const configCors = `/**
 * Which websites may call the API from a browser.
 */
import { env } from '@plinthjs/core'

const origins = String(env('CORS_ALLOWED_ORIGINS', '*')).trim()

export default {
  // A comma list like https://example.com,https://app.example.com, or * for any website.
  origin: origins === '*' ? '*' : origins.split(',').map((origin) => origin.trim()),
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  exposedHeaders: [],
  // Let the browser send cookies along. Needs a list of websites instead of *.
  credentials: env('CORS_CREDENTIALS', false),
  // Seconds a browser remembers the answer.
  maxAge: 86400,
}
`

const storageServiceProvider = `/**
 * Binds the {@link FilesystemManager} under {@link STORAGE}, with the disks of config/filesystems.ts.
 */
import { ServiceProvider } from '@plinthjs/core'
import { FilesystemManager, LocalDisk } from '@plinthjs/storage'

import type { Disk } from '@plinthjs/storage'

/** The container token the {@link FilesystemManager} is bound under. */
export const STORAGE = Symbol.for('app.storage')

export class StorageServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(STORAGE, (): FilesystemManager => this.makeManager())
  }

  private makeManager(): FilesystemManager {
    const config = this.app.config
    const disks: Record<string, Disk> = {}
    const entries = config.get<Record<string, Record<string, unknown>>>('filesystems.disks', {})
    for (const [name, entry] of Object.entries(entries)) disks[name] = this.makeDisk(name, entry)
    return new FilesystemManager({ default: config.string('filesystems.default', 'local'), disks })
  }

  /** Add a case here for a disk that is not a folder on this server. */
  private makeDisk(name: string, entry: Record<string, unknown>): Disk {
    switch (entry['driver']) {
      case 'local':
        return new LocalDisk({
          root: String(entry['root']),
          ...(typeof entry['url'] === 'string' ? { urlBase: entry['url'] } : {}),
        })
      default:
        throw new Error('Disk [' + name + '] has an unknown driver in config/filesystems.ts.')
    }
  }
}
`

const supportStorage = `/** Files: \`await disk().put('a.txt', 'hello')\`, or \`disk('public')\` for another disk. */
import { STORAGE } from '../providers/storage-service-provider.js'
import { app } from './container.js'

import type { Disk, FilesystemManager } from '@plinthjs/storage'

/** A disk of config/filesystems.ts, FILESYSTEM_DISK when no name is given. */
export function disk(name?: string): Disk {
  return app().make<FilesystemManager>(STORAGE).disk(name)
}
`

// ── File lists ──────────────────────────────────────────────────────────────────

/** Files identical across every stack. */
/** The server entry of the React and Vue apps: the HTML one, without its error pages. */
const publicIndexSpa = adapt(publicIndexPlinth, [
  ['import {\n  EXCEPTION_HANDLER,\n', 'import {\n'],
  ["import { registerErrorPages } from './support/errors.js'\n", ''],
  ["import type { ExceptionHandler } from '@plinthjs/http'\n", ''],
  [
    "  registerErrorPages(app.make<ExceptionHandler>(EXCEPTION_HANDLER), config.boolean('app.debug', false))\n\n",
    '',
  ],
  [
    'verifyCsrfToken({ cookie: false })',
    '// The frontend sends the XSRF-TOKEN cookie back in a header (src/resources/js/api.ts).\n      verifyCsrfToken(cookieOptions())',
  ],
])

/** The API has no sessions: it binds the access tokens instead. */
const authServiceProviderApi = `${adapt(
  authServiceProvider.slice(
    0,
    authServiceProvider.indexOf('\n  /** The session store of SESSION_DRIVER'),
  ),
  [
    [
      authServiceProvider.slice(
        authServiceProvider.indexOf('import {\n  CacheSessionStore,'),
        authServiceProvider.indexOf('import { DatabaseUserProvider }'),
      ),
      '\n',
    ],
    [
      "import { TwoFactorManager } from '@plinthjs/accounts'\n",
      "import { TwoFactorManager } from '@plinthjs/accounts'\nimport { DatabaseTokenStore } from '@plinthjs/api-tokens'\n",
    ],
    ["import { CACHE } from './cache-service-provider.js'\n", ''],
    ["import type { CacheManager } from '@plinthjs/cache'\n", ''],
    ["import type { SessionStore } from '@plinthjs/session'\n", ''],
    [
      ' * Binds the password hasher (scrypt), the session manager (file-backed sessions in\n * storage/framework/sessions), and the database-backed user provider used by the auth guards.\n',
      ' * Binds the password hasher (scrypt), the access tokens, and the database-backed user provider.\n',
    ],
    [
      "/** Container token for the {@link SessionManager}. */\nexport const SESSION_MANAGER = Symbol.for('app.session.manager')\n",
      "/** Container token for the access tokens. */\nexport const ACCESS_TOKENS = Symbol.for('app.auth.access-tokens')\n",
    ],
    [
      'this.app.singleton(SESSION_MANAGER, () => new SessionManager(this.makeSessionStore()))',
      "this.app.singleton(ACCESS_TOKENS, () => new DatabaseTokenStore(this.app.make<Connection>(DB), this.app.config.string('auth.tokens.table', 'personal_access_tokens')))",
    ],
  ],
)}}
`

const supportCleanupApi = adapt(supportCleanupAuth, [
  ['PASSWORD_TOKENS, SESSION_MANAGER', 'ACCESS_TOKENS, PASSWORD_TOKENS'],
  ["import type { SessionManager } from '@plinthjs/session'\n", ''],
  [
    'import type { TokenRepository }',
    "import type { DatabaseTokenStore } from '@plinthjs/api-tokens'\nimport type { TokenRepository }",
  ],
  [
    supportCleanupAuth.slice(
      supportCleanupAuth.indexOf("  'expired sessions'"),
      supportCleanupAuth.indexOf("  'expired password reset links'"),
    ),
    "  'expired access tokens': () => app().make<DatabaseTokenStore>(ACCESS_TOKENS).deleteExpired(),\n",
  ],
])

/** `source` (src/bootstrap/app.ts) loading config/<name>.ts too, listed next to `near`. */
function withConfig(name: string, near: string, source = bootstrapApp): string {
  const load = `import ${near}Config from '../config/${near}.js'\n`
  const use = `      ${near}: ${near}Config,\n`
  return adapt(source, [
    [load, `${load}import ${name}Config from '../config/${name}.js'\n`],
    [use, `${use}      ${name}: ${name}Config,\n`],
  ])
}

/** `source` (src/bootstrap/app.ts) without config/<name>.ts. */
function without(source: string, name: string): string {
  return adapt(source, [
    [`import ${name}Config from '../config/${name}.js'\n`, ''],
    [`      ${name}: ${name}Config,\n`, ''],
  ])
}

/** What every starter's accounts are built from, besides its own way of signing in. */
const accountCore: readonly TemplateFile[] = [
  { path: 'src/auth/database-user-provider.ts', contents: databaseUserProvider },
  { path: 'src/auth/database-user-repository.ts', contents: userRepository },
  { path: 'src/bootstrap/jobs.ts', contents: bootstrapJobsHtml },
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProvidersPlinth },
  { path: 'src/database/seeders/database-seeder.ts', contents: databaseSeederPlinth },
  { path: 'src/jobs/send-verification-email.ts', contents: verificationEmailJob },
  { path: 'src/jobs/send-queued-mail.ts', contents: sendQueuedMailJob },
  { path: 'src/support/mail.ts', contents: supportMail },
  { path: 'src/support/mail-views.ts', contents: supportMailViews },
  { path: 'src/resources/mail/layout.html', contents: mailLayout },
]

/** The JSON account endpoints, shared by the React, Vue and API starters. */
const accountApi: readonly TemplateFile[] = [
  ...accountCore,
  { path: 'src/config/queue.ts', contents: configQueue },
  { path: 'src/controllers/auth-controller.ts', contents: authController },
  { path: 'src/middleware/authenticate.ts', contents: middlewareAuthenticateJson },
  { path: 'src/middleware/verified.ts', contents: middlewareVerifiedJson },
  { path: 'src/routes/account.ts', contents: routesAccount },
]

/** What the React and Vue starters share. */
const spaCore: readonly TemplateFile[] = [
  ...accountApi,
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterWeb },
  { path: 'src/controllers/account-controller.ts', contents: accountControllerSpa },
  { path: 'src/jobs/send-password-reset-email.ts', contents: passwordResetEmailJob },
  { path: 'src/middleware/share-current-user.ts', contents: middlewareShareCurrentUser },
  { path: 'src/providers/auth-service-provider.ts', contents: authServiceProvider },
  { path: 'src/resources/css/app.css', contents: appCss },
  { path: 'src/resources/js/api.ts', contents: apiClient },
  { path: 'src/resources/js/app-name.ts', contents: appNameModule },
  { path: 'src/routes/web.ts', contents: routesWebSpa },
  { path: 'src/server.ts', contents: publicIndexSpa },
  { path: 'src/support/account.ts', contents: supportAccountSpa },
  { path: 'src/support/auth.ts', contents: supportAuth },
  { path: 'src/support/cleanup.ts', contents: supportCleanupAuth },
  { path: 'src/support/sign-in.ts', contents: signInSpa },
]

const frontend = (files: Readonly<Record<string, string>>): TemplateFile[] =>
  Object.entries(files).map(([name, contents]) => ({ path: `src/resources/js/${name}`, contents }))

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
  { path: 'src/config/services.ts', contents: configServices },
  { path: 'src/config/session.ts', contents: configSession },
  { path: 'src/providers/storage-service-provider.ts', contents: storageServiceProvider },
  { path: 'src/support/storage.ts', contents: supportStorage },
  { path: 'src/controllers/controller.ts', contents: baseController },
  { path: 'src/models/user.ts', contents: userModel },
  { path: 'src/database/mysql-driver.ts', contents: mysqlDriver },
  { path: 'src/database/postgres-driver.ts', contents: postgresDriver },
  { path: 'src/providers/app-service-provider.ts', contents: appServiceProvider },
  { path: 'src/providers/cache-service-provider.ts', contents: cacheServiceProvider },
  { path: 'src/bootstrap/listeners.ts', contents: bootstrapListeners },
  { path: 'src/providers/event-service-provider.ts', contents: eventServiceProvider },
  { path: 'src/providers/mail-service-provider.ts', contents: mailServiceProvider },
  { path: 'src/support/events.ts', contents: supportEvents },
  { path: 'src/providers/redis-service-provider.ts', contents: redisServiceProvider },
  { path: 'src/providers/queue-service-provider.ts', contents: queueServiceProvider },
  { path: 'src/support/queue.ts', contents: supportQueue },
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
  {
    path: 'src/database/migrations/0001_01_01_000003_create_job_runs_table.ts',
    contents: migrationCreateJobRuns,
  },
  { path: 'src/database/factories/user-factory.ts', contents: userFactory },
  { path: 'src/routes/console.ts', contents: routesConsole },
  { path: 'src/routes/schedule.ts', contents: routesSchedule },
  // The app() accessor + the plinth console commands, shared by every stack.
  { path: 'src/support/container.ts', contents: supportContainer },
  { path: 'src/support/http.ts', contents: supportHttp },
  { path: 'src/commands/hello-command.ts', contents: helloCommand },
  { path: 'public/robots.txt', contents: robotsTxt },
  // Keep the storage tree in git but ignore its runtime contents.
  { path: 'storage/app/.gitignore', contents: storageGitignore },
  { path: 'storage/framework/cache/.gitignore', contents: storageGitignore },
  { path: 'storage/framework/sessions/.gitignore', contents: storageGitignore },
  { path: 'storage/framework/views/.gitignore', contents: storageGitignore },
  { path: 'storage/logs/.gitignore', contents: storageGitignore },
  { path: 'tests/feature/console.test.ts', contents: consoleTest },
  { path: 'tests/feature/example.test.ts', contents: featureTest },
  { path: 'tests/unit/example.test.ts', contents: unitTest },
  { path: 'vitest.config.ts', contents: vitestConfig },
]

/**
 * The `plinth` web stack: server-rendered `.html` templates via the {@link ViewEngine}, plus a
 * beautiful landing page, full session authentication (register / login / logout), and a protected
 * dashboard - baked in.
 */
const plinthFiles: readonly TemplateFile[] = [
  ...sharedCore.filter((file) => !['.env.example', 'src/bootstrap/app.ts'].includes(file.path)),
  {
    path: '.env.example',
    contents: adapt(envExample, [
      [
        'QUEUE_CONNECTION=sync\n',
        'QUEUE_CONNECTION=sync\n# Who may open the /jobs page: confirmed email addresses, separated by commas.\nJOBS_ADMINS=\n',
      ],
    ]),
  },
  ...accountCore,
  { path: 'src/support/cleanup.ts', contents: supportCleanupAuth },
  { path: 'package.json', contents: plinthPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: plinthReadme },
  { path: 'src/jobs/send-password-reset-email.ts', contents: passwordResetEmailJob },
  { path: 'src/support/account.ts', contents: supportAccount },
  { path: 'src/middleware/verified.ts', contents: middlewareVerified },
  { path: 'src/controllers/settings-controller.ts', contents: settingsController },
  { path: 'src/controllers/auth/password-reset-controller.ts', contents: passwordResetController },
  {
    path: 'src/controllers/auth/email-verification-controller.ts',
    contents: emailVerificationController,
  },
  {
    path: 'src/controllers/auth/two-factor-challenge-controller.ts',
    contents: twoFactorChallengeController,
  },
  { path: 'src/resources/views/auth/forgot-password.html', contents: forgotPasswordView },
  { path: 'src/resources/views/auth/reset-password.html', contents: resetPasswordView },
  { path: 'src/resources/views/auth/two-factor-challenge.html', contents: twoFactorChallengeView },
  { path: 'src/resources/views/settings.html', contents: settingsView },
  { path: 'src/server.ts', contents: publicIndexPlinth },
  { path: 'src/routes/web.ts', contents: routesWebPlinth },
  // Providers + auth wiring.
  { path: 'src/providers/auth-service-provider.ts', contents: authServiceProvider },
  // Support helpers (view(), forms, current user). The app() accessor is in the shared core.
  { path: 'src/support/auth.ts', contents: supportAuth },
  { path: 'src/support/view.ts', contents: supportView },
  {
    path: 'src/bootstrap/app.ts',
    contents: withConfig('view', 'session'),
  },
  { path: 'src/config/view.ts', contents: configView },
  { path: 'src/support/errors.ts', contents: supportErrors },
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterWeb },
  // Middleware.
  { path: 'src/middleware/authenticate.ts', contents: middlewareAuthenticate },
  { path: 'src/middleware/redirect-if-authenticated.ts', contents: middlewareGuest },
  { path: 'src/middleware/share-current-user.ts', contents: middlewareShareCurrentUser },
  // Controllers.
  { path: 'src/controllers/home-controller.ts', contents: homeController },
  { path: 'src/controllers/dashboard-controller.ts', contents: dashboardController },
  { path: 'src/controllers/jobs-controller.ts', contents: jobsController },
  { path: 'src/middleware/jobs-admin.ts', contents: jobsAdminMiddleware },
  { path: 'src/resources/views/jobs.html', contents: jobsView },
  { path: 'src/config/queue.ts', contents: configQueueHtml },
  {
    path: 'src/controllers/auth/registered-user-controller.ts',
    contents: registeredUserController,
  },
  {
    path: 'src/controllers/auth/authenticated-session-controller.ts',
    contents: authenticatedSessionController,
  },
  // Views (layout + landing + auth + dashboard).
  { path: 'src/resources/views/layouts/app.html', contents: layoutView },
  { path: 'src/resources/views/partials/styles.html', contents: appCss + jobsStyles },
  { path: 'src/resources/views/errors/error.html', contents: errorView },
  { path: 'src/resources/views/welcome.html', contents: welcomeView },
  { path: 'src/resources/views/auth/login.html', contents: loginView },
  { path: 'src/resources/views/auth/register.html', contents: registerView },
  { path: 'src/resources/views/dashboard.html', contents: dashboardView },
]

/** The React web stack: a Vite-bundled React SPA served through the `@plinthjs/vite` glue. */
const reactFiles: readonly TemplateFile[] = [
  ...sharedCore,
  ...spaCore,
  { path: 'package.json', contents: reactPackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: reactReadme },
  { path: 'src/controllers/home-controller.ts', contents: homeControllerReact },
  { path: 'vite.config.ts', contents: reactViteConfig },
  ...frontend(reactFrontend),
  { path: 'src/resources/tsconfig.json', contents: reactResourcesTsconfig },
]

const vueFiles: readonly TemplateFile[] = [
  ...sharedCore,
  ...spaCore,
  { path: 'package.json', contents: vuePackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: vueReadme },
  { path: 'src/controllers/home-controller.ts', contents: homeControllerVue },
  { path: 'vite.config.ts', contents: vueViteConfig },
  ...frontend(vueFrontend),
  { path: 'src/resources/js/shims-vue.d.ts', contents: vueShim },
  { path: 'src/resources/tsconfig.json', contents: vueResourcesTsconfig },
]

const apiFiles: readonly TemplateFile[] = [
  ...sharedCore.filter(
    (file) =>
      ![
        '.env.example',
        'src/bootstrap/app.ts',
        'src/config/app.ts',
        'src/config/auth.ts',
        'src/config/session.ts',
      ].includes(file.path),
  ),
  ...accountApi,
  {
    path: '.env.example',
    contents: adapt(envExample, [
      [
        'APP_URL=http://localhost:3000\n',
        'APP_URL=http://localhost:3000\n# The website or app that uses this API. Links in emails open it.\nFRONTEND_URL=\n# Websites whose pages may call the API: a comma list like https://example.com, or * for any.\nCORS_ALLOWED_ORIGINS=*\n',
      ],
      [
        envExample.slice(
          envExample.indexOf('# Sessions.'),
          envExample.indexOf('# Filesystem, cache'),
        ),
        '',
      ],
    ]),
  },
  {
    path: 'src/config/app.ts',
    contents: adapt(configApp, [
      [
        "  url: env('APP_URL', 'http://localhost'),\n",
        "  url: env('APP_URL', 'http://localhost'),\n  // Password reset links open /reset-password/{token}?email= here.\n  frontendUrl: env('FRONTEND_URL', ''),\n",
      ],
      ['  // The language of the pages and emails.', '  // The language of the emails.'],
    ]),
  },
  {
    path: 'src/config/auth.ts',
    contents: adapt(configAuth, [
      [
        configAuth.slice(
          configAuth.indexOf('  /** The cookie behind'),
          configAuth.indexOf('  /**\n   * How often'),
        ),
        "  /** Access tokens: their table, and how many days one works after logging in. */\n  tokens: { table: 'personal_access_tokens', expireDays: env('TOKEN_DAYS', 90) },\n\n",
      ],
      [
        '  /**\n   * The two-factor step: wrong codes allowed per account, the seconds before they are forgotten, the\n   * minutes someone has to enter one, and how many recovery codes an account gets.\n   */\n  twoFactor: { attempts: 5, seconds: 300, expire: 10, recoveryCodes: 8 },\n',
        '  /**\n   * The two-factor step: wrong codes allowed per account, the seconds before they are forgotten, and\n   * how many recovery codes an account gets.\n   */\n  twoFactor: { attempts: 5, seconds: 300, recoveryCodes: 8 },\n',
      ],
    ]),
  },
  {
    path: 'src/bootstrap/app.ts',
    contents: withConfig('cors', 'database', without(bootstrapApp, 'session')),
  },
  { path: 'src/config/cors.ts', contents: configCors },
  { path: 'package.json', contents: apiPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: apiReadme },
  { path: 'src/bootstrap/router.ts', contents: bootstrapRouterApi },
  { path: 'src/controllers/account-controller.ts', contents: accountControllerApi },
  { path: 'src/controllers/health-controller.ts', contents: healthController },
  {
    path: 'src/database/migrations/0001_01_01_000003_create_personal_access_tokens_table.ts',
    contents: migrationCreateTokens,
  },
  { path: 'src/jobs/send-password-reset-email.ts', contents: passwordResetEmailJobApi },
  { path: 'src/providers/auth-service-provider.ts', contents: authServiceProviderApi },
  { path: 'src/routes/api.ts', contents: routesApi },
  { path: 'src/server.ts', contents: publicIndexApi },
  { path: 'src/support/account.ts', contents: supportAccountApi },
  { path: 'src/support/cleanup.ts', contents: supportCleanupApi },
  { path: 'src/support/sign-in.ts', contents: signInApi },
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

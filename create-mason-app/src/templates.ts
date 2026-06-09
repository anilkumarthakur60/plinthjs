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
APP_KEY=change-me-to-a-random-secret

# Database (SQLite via node:sqlite — zero native deps).
DB_CONNECTION=sqlite
DB_DATABASE=storage/database.sqlite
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
import databaseConfig from '../config/database.js'
import { providers } from './providers.js'

/** Build a fully-booted {@link Application}. */
export async function createApplication(): Promise<Application> {
  const app = new Application({
    basePath: process.cwd(),
    config: { app: appConfig, database: databaseConfig },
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

const configApp = `/**
 * Application configuration — the config/app.php equivalent. Read via the container's Config, e.g.
 * \`app.config.get('app.name')\`.
 */
import { env } from '@mason/core'

export default {
  name: env('APP_NAME', '{{name}}'),
  env: env('APP_ENV', 'production'),
  key: env('APP_KEY', ''),
}
`

const configDatabase = `/**
 * Database configuration — the config/database.php equivalent. The default connection is SQLite via
 * Node's built-in node:sqlite (zero native dependencies).
 */
import { env } from '@mason/core'

export default {
  default: env('DB_CONNECTION', 'sqlite'),
  connections: {
    sqlite: {
      driver: 'sqlite',
      database: env('DB_DATABASE', 'storage/database.sqlite'),
    },
  },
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
 * Binds the default database connection (SQLite) as a container singleton so controllers, commands,
 * and seeders can resolve it via \`app.make(DB)\`.
 */
import { ServiceProvider } from '@mason/core'
import { sqliteConnection } from '@mason/database'

import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import type { Connection } from '@mason/database'

/** The container token the default database {@link Connection} is bound under. */
export const DB = Symbol.for('app.db')

export class AppServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(DB, (): Connection => {
      const configured = this.app.config.get<string>(
        'database.connections.sqlite.database',
        'storage/database.sqlite',
      )
      const file = resolve(configured)
      mkdirSync(dirname(file), { recursive: true })
      return sqliteConnection({ filename: file })
    })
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
      table.string('password')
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
 * Web routes — the routes/web.ts equivalent (Laravel's routes/web.php).
 */
import { HomeController } from '../app/Http/Controllers/HomeController.js'

import type { Router } from '@mason/http'

export function registerWebRoutes(router: Router): void {
  router.get('/', [HomeController, 'index']).name('home')
}
`

const homeControllerMason = `/**
 * Serves the welcome page — the app/Http/Controllers/HomeController equivalent. Renders the
 * resources/views/welcome.mason template through @mason/view's ViewEngine.
 */
import { Response } from '@mason/http'
import { ViewEngine } from '@mason/view'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Controller } from './Controller.js'

import type { Request } from '@mason/http'

let engine: ViewEngine | undefined

/** Lazily build a ViewEngine with the welcome template registered. */
function views(): ViewEngine {
  if (engine === undefined) {
    engine = new ViewEngine()
    const file = join(process.cwd(), 'resources', 'views', 'welcome.mason')
    engine.register('welcome', readFileSync(file, 'utf8'))
  }
  return engine
}

export class HomeController extends Controller {
  /** GET / — render the welcome view. */
  index(_request: Request): Response {
    return Response.html(views().render('welcome', { framework: 'Mason' }))
  }
}
`

const welcomeMason = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{name}}</title>
    <style>
      body {
        font-family: system-ui, sans-serif;
        display: grid;
        place-items: center;
        min-height: 100vh;
        margin: 0;
        background: #0f172a;
        color: #e2e8f0;
      }
      .card {
        text-align: center;
        padding: 2rem 3rem;
      }
      h1 {
        font-size: 2.5rem;
        margin: 0 0 0.5rem;
      }
      code {
        background: #1e293b;
        padding: 0.15rem 0.4rem;
        border-radius: 0.25rem;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>{{name}}</h1>
      <p>Your Mason application is up and running.</p>
      <p>Powered by {{ framework }}. Edit <code>resources/views/welcome.mason</code> to change this page.</p>
    </div>
  </body>
</html>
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
    "@mason/console": "{{masonVersion}}",
    "@mason/core": "{{masonVersion}}",
    "@mason/database": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/view": "{{masonVersion}}"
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
    "@mason/validation": "{{masonVersion}}"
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
    "react-dom": "^18.3.1"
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
    "vue": "^3.5.13"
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
  { path: 'src/bootstrap/providers.ts', contents: bootstrapProviders },
  { path: 'src/config/app.ts', contents: configApp },
  { path: 'src/config/database.ts', contents: configDatabase },
  { path: 'src/app/Http/Controllers/Controller.ts', contents: baseController },
  { path: 'src/app/Models/User.ts', contents: userModel },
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

/** The `mason` web stack: server-rendered `.mason` templates via the {@link ViewEngine}. */
const masonFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: masonPackageJson },
  { path: '.gitignore', contents: gitignoreServer },
  { path: 'README.md', contents: masonReadme },
  { path: 'public/index.ts', contents: publicIndexWeb },
  { path: 'src/routes/web.ts', contents: routesWebMason },
  { path: 'src/app/Http/Controllers/HomeController.ts', contents: homeControllerMason },
  { path: 'resources/views/welcome.mason', contents: welcomeMason },
]

/** The React web stack: a Vite-bundled React SPA served through the `@mason/vite` glue. */
const reactFiles: readonly TemplateFile[] = [
  ...sharedCore,
  { path: 'package.json', contents: reactPackageJson },
  { path: '.gitignore', contents: gitignoreSpa },
  { path: 'README.md', contents: reactReadme },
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

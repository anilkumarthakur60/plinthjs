/**
 * The starter templates, embedded as DATA so the bundled CLI is fully self-contained (no template
 * files shipped alongside `dist/`). Each stack maps to an ordered list of `{ path, contents }` files
 * whose `contents` carry `{{name}}` placeholders that {@link scaffold} replaces with the project name.
 *
 * The embedded contents are *generated-app* source — they target the real public APIs of
 * `@mason/core`, `@mason/http`, `@mason/view`, `@mason/session`, and `@mason/validation`, so a
 * freshly scaffolded app boots and runs against those packages once their deps are installed.
 *
 * The `@mason/*` dependency ranges are emitted as `{{masonVersion}}` so a single constant
 * ({@link MASON_DEP_RANGE}) — or the CLI's `--link` flag (`workspace:*`) — controls them in one place.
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
 * The default published-range used for the generated app's `@mason/*` dependencies. These packages
 * must be published to the registry for `npm install` to resolve them; for in-monorepo dogfooding the
 * CLI's `--link` flag rewrites this placeholder to `workspace:*` instead.
 */
export const MASON_DEP_RANGE = '^0.1.0'

/** The placeholder used in templates for the `@mason/*` dependency range. */
export const MASON_VERSION_PLACEHOLDER = '{{masonVersion}}'

/** The placeholder used in templates for the project name. */
export const NAME_PLACEHOLDER = '{{name}}'

// ── Shared file contents ──────────────────────────────────────────────────────

const tsconfig = `{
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
  "include": ["src"]
}
`

const gitignore = `node_modules
dist
*.log
.env
.DS_Store
`

const envExample = `# The HTTP port the dev server listens on.
PORT=3000

# The application environment (local | production | testing).
APP_ENV=local

# A random 32+ char secret used for signed URLs, sessions, and CSRF.
APP_KEY=change-me-to-a-random-secret
`

const appConfig = `/**
 * Application configuration — the \`config/app.ts\` equivalent. Read through the container's
 * \`Config\` (e.g. \`app.config.get('app.name')\`). Values fall back to environment variables.
 */
import { env } from '@mason/core'

export default {
  name: env('APP_NAME', '{{name}}'),
  env: env('APP_ENV', 'production'),
  key: env('APP_KEY', ''),
}
`

// ── WEB stack ─────────────────────────────────────────────────────────────────

const webPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/main.ts",
    "start": "tsx src/main.ts",
    "build": "tsup src/main.ts --format esm --target es2022",
    "test": "vitest run"
  },
  "dependencies": {
    "@mason/core": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/session": "{{masonVersion}}",
    "@mason/view": "{{masonVersion}}"
  },
  "devDependencies": {
    "tsup": "^8.3.5",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^3.0.0"
  }
}
`

const webAppConfig = appConfig

const webAppServiceProvider = `/**
 * The application's primary service provider — the \`App\\Providers\\AppServiceProvider\` equivalent.
 * Register container bindings in \`register()\`; perform post-registration wiring in \`boot()\`.
 */
import { ServiceProvider } from '@mason/core'
import { ViewEngine } from '@mason/view'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The container token the view engine is bound under. */
export const VIEW_ENGINE = Symbol.for('app.view')

export class AppServiceProvider extends ServiceProvider {
  override register(): void {
    // Bind a ViewEngine singleton with the app's Blade-equivalent templates registered.
    this.app.singleton(VIEW_ENGINE, () => {
      const engine = new ViewEngine()
      const views = join(process.cwd(), 'resources', 'views')
      engine.register('home', readFileSync(join(views, 'home.mason'), 'utf8'))
      return engine
    })
  }

  override boot(): void {
    // Wire things together once every provider has registered (nothing extra needed yet).
  }
}
`

const webHomeController = `/**
 * Handles requests for the application's home page — the \`App\\Http\\Controllers\\HomeController\`
 * equivalent. Renders the \`home\` view through the shared {@link ViewEngine} and returns HTML.
 */
import { Controller, Response } from '@mason/http'

import type { Application } from '@mason/core'
import type { Request } from '@mason/http'
import type { ViewEngine } from '@mason/view'

import { VIEW_ENGINE } from '../providers/AppServiceProvider.js'

export class HomeController extends Controller {
  constructor(private readonly app: Application) {
    super()
  }

  index(_request: Request): Response {
    const view = this.app.make<ViewEngine>(VIEW_ENGINE)
    const html = view.render('home', { name: '{{name}}' })
    return Response.html(html)
  }
}
`

const webRoutes = `/**
 * Web routes — the \`routes/web.ts\` equivalent. Register browser-facing routes here; they are
 * attached to a {@link Router} in \`src/main.ts\`.
 */
import { HomeController } from '../controllers/HomeController.js'

import type { Router } from '@mason/http'

export function registerWebRoutes(router: Router): void {
  router.get('/', [HomeController, 'index']).name('home')
}
`

const webMain = `/**
 * Application entry point — the \`public/index.php\` + bootstrap equivalent. Boots the
 * {@link Application}, builds a {@link Router}, runs an {@link HttpKernel}, and serves it over
 * Node's built-in HTTP server.
 */
import { Application, env } from '@mason/core'
import { HttpKernel, Router, serve } from '@mason/http'

import { HomeController } from './controllers/HomeController.js'
import { AppServiceProvider } from './providers/AppServiceProvider.js'
import { registerWebRoutes } from './routes/web.js'

async function bootstrap(): Promise<void> {
  // 1. Create + boot the application container, registering service providers.
  const app = new Application({ basePath: process.cwd() })
  await app.bootstrapWith([AppServiceProvider])

  // 2. Resolve controllers through the container so their dependencies are injected.
  app.bind(HomeController, () => new HomeController(app))

  // 3. Build the router and register the application's routes.
  const router = new Router()
  registerWebRoutes(router)

  // 4. Drive the request lifecycle through the HTTP kernel, resolving controllers via the container.
  const kernel = new HttpKernel(router, { container: app })

  // 5. Listen over node:http.
  const port = Number(env('PORT', '3000'))
  await serve(kernel, port)
  console.log(\`{{name}} is running at http://localhost:\${String(port)}\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

const webHomeView = `<!doctype html>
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
      <p>Edit <code>resources/views/home.mason</code> to change this page.</p>
    </div>
  </body>
</html>
`

const webReadme = `# {{name}}

A [Mason](https://github.com/) web application, scaffolded with \`create-mason-app\`.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npm run dev
\`\`\`

Then open http://localhost:3000.

## Structure

| Path                                   | Purpose                                      |
| -------------------------------------- | -------------------------------------------- |
| \`src/main.ts\`                          | Boots the app, router, and HTTP kernel.      |
| \`src/routes/web.ts\`                    | Browser-facing route definitions.            |
| \`src/controllers/HomeController.ts\`    | Renders the home view.                       |
| \`src/providers/AppServiceProvider.ts\`  | Container bindings and boot-time wiring.      |
| \`src/config/app.ts\`                    | Application configuration.                   |
| \`resources/views/home.mason\`           | The home page template (Blade-equivalent).   |

## Note on dependencies

The \`@mason/*\` packages are declared at \`{{masonVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Mason monorepo, scaffold with
\`--link\` to use \`workspace:*\` ranges instead.
`

// ── API stack ─────────────────────────────────────────────────────────────────

const apiPackageJson = `{
  "name": "{{name}}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/main.ts",
    "start": "tsx src/main.ts",
    "build": "tsup src/main.ts --format esm --target es2022",
    "test": "vitest run"
  },
  "dependencies": {
    "@mason/core": "{{masonVersion}}",
    "@mason/http": "{{masonVersion}}",
    "@mason/validation": "{{masonVersion}}"
  },
  "devDependencies": {
    "tsup": "^8.3.5",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^3.0.0"
  }
}
`

const apiAppConfig = appConfig

const apiAppServiceProvider = `/**
 * The application's primary service provider — the \`App\\Providers\\AppServiceProvider\` equivalent.
 * Register container bindings in \`register()\`; perform post-registration wiring in \`boot()\`.
 */
import { ServiceProvider } from '@mason/core'

export class AppServiceProvider extends ServiceProvider {
  override register(): void {
    // Bind your application's services into the container here.
  }

  override boot(): void {
    // Wire things together once every provider has registered.
  }
}
`

const apiHealthController = `/**
 * Health + greeting endpoints — the \`App\\Http\\Controllers\\HealthController\` equivalent. Returns
 * JSON via {@link Response.json}, and demonstrates request validation with \`@mason/validation\`.
 */
import { Controller, Response } from '@mason/http'
import { Validator } from '@mason/validation'

import type { Request } from '@mason/http'

export class HealthController extends Controller {
  /** GET /api/health — a simple liveness probe. */
  health(_request: Request): Response {
    return Response.json({
      status: 'ok',
      app: '{{name}}',
      time: new Date().toISOString(),
    })
  }

  /** POST /api/greet — validates a JSON body, then echoes a greeting. */
  greet(request: Request): Response {
    const validator = Validator.make(request.all(), {
      name: 'required|string|min:1',
    })

    if (validator.fails()) {
      return Response.json({ errors: validator.errors().all() }, 422)
    }

    const { name } = validator.validate() as { name: string }
    return Response.json({ message: \`Hello, \${name}!\` })
  }
}
`

const apiRoutes = `/**
 * API routes — the \`routes/api.ts\` equivalent. Registered under the \`/api\` prefix in
 * \`src/main.ts\`. Everything here returns JSON.
 */
import { HealthController } from '../controllers/HealthController.js'

import type { Router } from '@mason/http'

export function registerApiRoutes(router: Router): void {
  router.group({ prefix: '/api' }, (routes) => {
    routes.get('/health', [HealthController, 'health']).name('health')
    routes.post('/greet', [HealthController, 'greet']).name('greet')
  })
}
`

const apiMain = `/**
 * Application entry point — the \`public/index.php\` + bootstrap equivalent. Boots the
 * {@link Application}, builds a {@link Router}, runs an {@link HttpKernel}, and serves JSON over
 * Node's built-in HTTP server.
 */
import { Application, env } from '@mason/core'
import { HttpKernel, Router, serve } from '@mason/http'

import { AppServiceProvider } from './providers/AppServiceProvider.js'
import { registerApiRoutes } from './routes/api.js'

async function bootstrap(): Promise<void> {
  // 1. Create + boot the application container, registering service providers.
  const app = new Application({ basePath: process.cwd() })
  await app.bootstrapWith([AppServiceProvider])

  // 2. Build the router and register the application's API routes.
  const router = new Router()
  registerApiRoutes(router)

  // 3. Drive the request lifecycle through the HTTP kernel, resolving controllers via the container.
  const kernel = new HttpKernel(router, { container: app })

  // 4. Listen over node:http.
  const port = Number(env('PORT', '3000'))
  await serve(kernel, port)
  console.log(\`{{name}} API is running at http://localhost:\${String(port)}/api/health\`)
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start the application:', error)
  process.exitCode = 1
})
`

const apiReadme = `# {{name}}

A [Mason](https://github.com/) JSON API, scaffolded with \`create-mason-app\`.

## Getting started

\`\`\`bash
cp .env.example .env
npm install
npm run dev
\`\`\`

The API listens on http://localhost:3000.

## Endpoints

| Method | Path           | Description                              |
| ------ | -------------- | ---------------------------------------- |
| GET    | \`/api/health\`  | Liveness probe; returns \`{ status }\`.    |
| POST   | \`/api/greet\`   | Validates \`{ name }\` and echoes a hello. |

## Structure

| Path                                   | Purpose                                    |
| -------------------------------------- | ------------------------------------------ |
| \`src/main.ts\`                          | Boots the app, router, and HTTP kernel.    |
| \`src/routes/api.ts\`                    | API route definitions (\`/api\` prefix).     |
| \`src/controllers/HealthController.ts\`  | JSON endpoints + request validation.       |
| \`src/providers/AppServiceProvider.ts\`  | Container bindings and boot-time wiring.    |
| \`src/config/app.ts\`                    | Application configuration.                 |

## Note on dependencies

The \`@mason/*\` packages are declared at \`{{masonVersion}}\` and must be published to the npm registry
for \`npm install\` to resolve them. When working inside the Mason monorepo, scaffold with
\`--link\` to use \`workspace:*\` ranges instead.
`

/**
 * The starter templates, keyed by {@link Stack}. Each value is the ordered list of files that
 * {@link scaffold} writes (with placeholders replaced) under the target directory.
 */
export const templates: Record<Stack, readonly TemplateFile[]> = {
  web: [
    { path: 'package.json', contents: webPackageJson },
    { path: 'tsconfig.json', contents: tsconfig },
    { path: '.env.example', contents: envExample },
    { path: '.gitignore', contents: gitignore },
    { path: 'README.md', contents: webReadme },
    { path: 'src/main.ts', contents: webMain },
    { path: 'src/config/app.ts', contents: webAppConfig },
    { path: 'src/providers/AppServiceProvider.ts', contents: webAppServiceProvider },
    { path: 'src/controllers/HomeController.ts', contents: webHomeController },
    { path: 'src/routes/web.ts', contents: webRoutes },
    { path: 'resources/views/home.mason', contents: webHomeView },
  ],
  api: [
    { path: 'package.json', contents: apiPackageJson },
    { path: 'tsconfig.json', contents: tsconfig },
    { path: '.env.example', contents: envExample },
    { path: '.gitignore', contents: gitignore },
    { path: 'README.md', contents: apiReadme },
    { path: 'src/main.ts', contents: apiMain },
    { path: 'src/config/app.ts', contents: apiAppConfig },
    { path: 'src/providers/AppServiceProvider.ts', contents: apiAppServiceProvider },
    { path: 'src/controllers/HealthController.ts', contents: apiHealthController },
    { path: 'src/routes/api.ts', contents: apiRoutes },
  ],
}

/**
 * @plinthjs/vite-plugin.
 *
 * This is the build-time half of Plinth's Vite integration; {@link import('@plinthjs/vite').Vite} is the
 * runtime half (the `@vite` directive / the conventional API). Given the entrypoints, the
 * plugin:
 *
 * - **Build:** points Vite at `public/build` (`build.outDir`), turns on the manifest, sets the
 *   entrypoints as Rollup inputs, and writes `public/build/manifest.json` where `@plinthjs/vite` reads
 *   it (relocating Vite 5+'s `.vite/manifest.json`). `publicDir` is disabled so the app's `public/`
 *   isn't recursively copied into the build.
 * - **Dev:** writes the running dev-server URL to the `hot` file (default `public/hot`) so
 *   `@plinthjs/vite` switches to dev mode and points tags at the dev server; the file is removed on
 *   exit. Optional `refresh` triggers a full page reload when server-rendered views/routes change.
 *
 * Zero runtime dependencies - `vite` is a peer dependency and everything else is `node:` built-ins.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { ConfigEnv, Plugin, ResolvedConfig, UserConfig, ViteDevServer } from 'vite'

/** Configuration for the Plinth Vite plugin - the conventional first-party Vite plugin options equivalent. */
export interface PlinthViteOptions {
  /** The entrypoint(s) Vite bundles, e.g. `'src/resources/js/app.tsx'` or a list. */
  input: string | string[]
  /** The web root served by the app. Default `'public'`. */
  publicDirectory?: string
  /** The sub-directory (under the public root) Vite builds into. Default `'build'`. */
  buildDirectory?: string
  /** Path to the dev-server "hot" file. Default `<publicDirectory>/hot`. */
  hotFile?: string
  /**
   * Full-reload on changes to server-rendered files. `true` uses sensible defaults (views, routes,
   * server source); a glob or list of globs customises the watched paths; `false` disables it.
   */
  refresh?: boolean | string | string[]
}

/** The fully-resolved options after defaults are applied. */
interface ResolvedOptions {
  input: string[]
  publicDirectory: string
  buildDirectory: string
  hotFile: string
  refresh: string[]
}

/**
 * Default paths watched for a full reload when `refresh: true`: views, routes and server code under
 * `src/` (the generated layout, where `src/resources/js` is left to Vite's own hot reload), plus the
 * same folders at the project root for projects that keep them there.
 */
const DEFAULT_REFRESH_PATHS = [
  'src/resources/views/**',
  'src/resources/**/*.html',
  // `.plinth` is the extension apps created before views became `.html` still use.
  'src/resources/**/*.plinth',
  'src/routes/**',
  'src/controllers/**',
  'src/middleware/**',
  'src/models/**',
  'src/providers/**',
  'src/support/**',
  'src/auth/**',
  'resources/views/**',
  'resources/**/*.html',
  'resources/**/*.plinth',
  'routes/**',
]

/** The dev-server URL `@plinthjs/vite` falls back to when the hot file is empty. */
const DEFAULT_DEV_URL = 'http://localhost:5173'

/**
 * The Plinth Vite plugin. Pass the entrypoint(s) directly, or an options object. Returns the plugin
 * (plus a refresh plugin when `refresh` is enabled), ready to drop into `vite.config.ts`:
 *
 * ```ts
 * import plinth from '@plinthjs/vite-plugin'
 * export default defineConfig({ plugins: [plinth({ input: ['src/resources/js/app.tsx'], refresh: true })] })
 * ```
 */
export function plinth(config: string | string[] | PlinthViteOptions): Plugin[] {
  const options = resolveOptions(config)
  const plugins: Plugin[] = [plinthPlugin(options)]
  if (options.refresh.length > 0) plugins.push(fullReloadPlugin(options.refresh))
  return plugins
}

/** Normalise the loose constructor argument into {@link ResolvedOptions}. */
function resolveOptions(config: string | string[] | PlinthViteOptions): ResolvedOptions {
  const raw: PlinthViteOptions =
    typeof config === 'string' || Array.isArray(config) ? { input: config } : config

  const publicDirectory = trimSlashes(raw.publicDirectory ?? 'public')
  const buildDirectory = trimSlashes(raw.buildDirectory ?? 'build')

  return {
    input: typeof raw.input === 'string' ? [raw.input] : raw.input,
    publicDirectory,
    buildDirectory,
    hotFile: raw.hotFile ?? path.join(publicDirectory, 'hot'),
    refresh: resolveRefreshPaths(raw.refresh),
  }
}

/** Resolve the `refresh` option to a list of glob patterns (empty when disabled). */
function resolveRefreshPaths(refresh: PlinthViteOptions['refresh']): string[] {
  if (refresh === undefined || refresh === false) return []
  if (refresh === true) return [...DEFAULT_REFRESH_PATHS]
  return typeof refresh === 'string' ? [refresh] : [...refresh]
}

/** The core plugin: Vite config, the dev hot file, and the build manifest relocation. */
function plinthPlugin(options: ResolvedOptions): Plugin {
  const outDir = `${options.publicDirectory}/${options.buildDirectory}`
  let resolvedOutDir = outDir

  return {
    name: 'plinth',

    config(_userConfig: UserConfig, env: ConfigEnv): UserConfig {
      return {
        base: env.command === 'build' ? `/${options.buildDirectory}/` : '/',
        // The app serves its own public/ directory; disabling publicDir stops Vite from copying
        // public/ into outDir (which lives inside it).
        publicDir: false,
        build: {
          manifest: true,
          outDir,
          emptyOutDir: true,
          // Vite 5 to 7 read `rollupOptions`; Vite 8 still honours it as a deprecated alias.
          // eslint-disable-next-line @typescript-eslint/no-deprecated
          rollupOptions: { input: options.input },
        },
        server: { cors: true },
      }
    },

    configResolved(config: ResolvedConfig): void {
      resolvedOutDir = config.build.outDir
    },

    configureServer(server: ViteDevServer): void {
      const { hotFile } = options
      server.httpServer?.once('listening', () => {
        mkdirSync(path.dirname(hotFile), { recursive: true })
        writeFileSync(hotFile, devServerUrl(server))
      })

      const clean = (): void => {
        if (existsSync(hotFile)) rmSync(hotFile)
      }
      process.once('exit', clean)
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
        process.once(signal, () => {
          clean()
          process.exit()
        })
      }
    },

    closeBundle(): void {
      // Vite 5+ writes the manifest to `<outDir>/.vite/manifest.json`; copy it to the location
      // `@plinthjs/vite` reads (`<outDir>/manifest.json`).
      const viteManifest = path.join(resolvedOutDir, '.vite', 'manifest.json')
      const target = path.join(resolvedOutDir, 'manifest.json')
      if (existsSync(viteManifest)) copyFileSync(viteManifest, target)
    },
  }
}

/** A best-effort full-reload plugin: reloads the page when a watched (server-side) file changes. */
function fullReloadPlugin(patterns: string[]): Plugin {
  const matchers = patterns.map((pattern) => globToRegExp(pattern))

  return {
    name: 'plinth:refresh',
    apply: 'serve',

    configureServer(server: ViteDevServer): void {
      const root = server.config.root
      const reload = (file: string): void => {
        const relativePath = path.relative(root, file).split(path.sep).join('/')
        if (matchers.some((matcher) => matcher.test(relativePath))) {
          server.ws.send({ type: 'full-reload', path: '*' })
        }
      }
      server.watcher.on('add', reload)
      server.watcher.on('change', reload)
    },
  }
}

/** Resolve the dev server's externally reachable URL for the hot file. */
function devServerUrl(server: ViteDevServer): string {
  const fromVite = server.resolvedUrls?.local[0]
  if (fromVite !== undefined && fromVite !== '') return trimSlashes(fromVite)

  const address = server.httpServer?.address()
  if (address !== null && typeof address === 'object') {
    const protocol = server.config.server.https ? 'https' : 'http'
    return `${protocol}://${formatHost(address.address)}:${String(address.port)}`
  }
  return DEFAULT_DEV_URL
}

/** Strip leading/trailing slashes from a path fragment. */
function trimSlashes(value: string): string {
  return value.replace(/^\/+/, '').replace(/\/+$/, '')
}

/** A browser-usable host: loopback (incl. IPv6 `::1`) becomes `localhost`; other IPv6 is bracketed. */
function formatHost(host: string): string {
  if (host === '::' || host === '::1' || host === '0.0.0.0' || host === '127.0.0.1') {
    return 'localhost'
  }
  return host.includes(':') ? `[${host}]` : host
}

/** Compile a simple glob (`*`, `**`, `?`) into an anchored RegExp for path matching. */
function globToRegExp(glob: string): RegExp {
  let pattern = ''
  let index = 0
  while (index < glob.length) {
    const char = glob[index] ?? ''
    if (char === '*') {
      if (glob[index + 1] === '*') {
        pattern += '.*'
        index += 2
        if (glob[index] === '/') index += 1
      } else {
        pattern += '[^/]*'
        index += 1
      }
    } else if (char === '?') {
      pattern += '[^/]'
      index += 1
    } else if ('.+^${}()|[]\\'.includes(char)) {
      pattern += `\\${char}`
      index += 1
    } else {
      pattern += char
      index += 1
    }
  }
  return new RegExp(`^${pattern}$`)
}

export default plinth

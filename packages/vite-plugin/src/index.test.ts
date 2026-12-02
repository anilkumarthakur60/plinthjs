import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import defaultExport, { plinth } from '.'

import type { ConfigEnv, Plugin, ResolvedConfig, UserConfig, ViteDevServer } from 'vite'

/** Hook callable shapes (every hook in this plugin is a plain function). */
type ConfigHook = (c: UserConfig, e: ConfigEnv) => UserConfig
type ServerHook = (s: ViteDevServer) => void
type ResolvedHook = (c: ResolvedConfig) => void
type CloseHook = () => void

/** The core `plinth` plugin from the returned plugin list. */
function core(plugins: Plugin[]): Plugin {
  const plugin = plugins.find((p) => p.name === 'plinth')
  if (plugin === undefined) throw new Error('plinth plugin missing')
  return plugin
}

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'plinth-vite-'))
  tempDirs.push(dir)
  return dir
}

/** A minimal stand-in for the dev server's `httpServer` (`once('listening')` + `address()`). */
function httpStub(address: unknown): {
  once(e: string, cb: () => void): void
  emit(e: string): void
} {
  let listener: (() => void) | undefined
  return {
    once(event, cb): void {
      if (event === 'listening') listener = cb
    },
    emit(event): void {
      if (event === 'listening') listener?.()
    },
    address: () => address,
  } as { once(e: string, cb: () => void): void; emit(e: string): void }
}

function runConfig(
  options: Parameters<typeof plinth>[0],
  command: ConfigEnv['command'],
): UserConfig {
  const fn = core(plinth(options)).config as unknown as ConfigHook
  return fn({}, { command, mode: command === 'build' ? 'production' : 'development' })
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('plinth() plugin list', () => {
  it('returns the core plugin and, with refresh, a refresh plugin', () => {
    expect(plinth({ input: 'resources/js/app.ts', refresh: true }).map((p) => p.name)).toEqual([
      'plinth',
      'plinth:refresh',
    ])
    expect(plinth({ input: 'resources/js/app.ts' }).map((p) => p.name)).toEqual(['plinth'])
    expect(plinth('resources/js/app.ts').map((p) => p.name)).toEqual(['plinth'])
  })
})

describe('config hook', () => {
  it('targets public/build with a manifest and the given input on build', () => {
    const config = runConfig({ input: ['resources/js/app.tsx'] }, 'build')
    expect(config.base).toBe('/build/')
    expect(config.publicDir).toBe(false)
    expect(config.build?.outDir).toBe('public/build')
    expect(config.build?.manifest).toBe(true)
    expect(config.build?.emptyOutDir).toBe(true)
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    expect(config.build?.rollupOptions?.input).toEqual(['resources/js/app.tsx'])
  })

  it('uses base "/" in dev and honours a custom build directory', () => {
    expect(runConfig('resources/js/app.ts', 'serve').base).toBe('/')
    const config = runConfig({ input: 'resources/js/app.ts', buildDirectory: 'assets' }, 'build')
    expect(config.base).toBe('/assets/')
    expect(config.build?.outDir).toBe('public/assets')
  })
})

describe('dev hot file', () => {
  it('writes the dev-server URL on listening', () => {
    const dir = makeTempDir()
    const hotFile = path.join(dir, 'hot')
    const httpServer = httpStub({ address: '127.0.0.1', port: 5180, family: 'IPv4' })
    const server = {
      httpServer,
      resolvedUrls: { local: ['http://localhost:5173/'], network: [] },
      config: { root: dir, server: {} },
    } as unknown as ViteDevServer

    const configureServer = core(plinth({ input: 'a.ts', hotFile }))
      .configureServer as unknown as ServerHook
    configureServer(server)
    expect(existsSync(hotFile)).toBe(false)
    httpServer.emit('listening')
    expect(readFileSync(hotFile, 'utf8')).toBe('http://localhost:5173')
  })

  it('falls back to the http server address, normalising loopback (incl. IPv6 ::1) to localhost', () => {
    for (const host of ['0.0.0.0', '::1', '127.0.0.1']) {
      const dir = makeTempDir()
      const hotFile = path.join(dir, 'hot')
      const httpServer = httpStub({ address: host, port: 5190, family: 'IPv6' })
      const server = {
        httpServer,
        config: { root: dir, server: {} },
      } as unknown as ViteDevServer

      const configureServer = core(plinth({ input: 'a.ts', hotFile }))
        .configureServer as unknown as ServerHook
      configureServer(server)
      httpServer.emit('listening')
      expect(readFileSync(hotFile, 'utf8')).toBe('http://localhost:5190')
    }
  })
})

describe('manifest relocation', () => {
  it('copies Vite 5+ .vite/manifest.json to <outDir>/manifest.json', () => {
    const outDir = path.join(makeTempDir(), 'public', 'build')
    mkdirSync(path.join(outDir, '.vite'), { recursive: true })
    writeFileSync(path.join(outDir, '.vite', 'manifest.json'), '{"a.ts":{"file":"x.js"}}')

    const plugin = core(plinth({ input: 'a.ts' }))
    const configResolved = plugin.configResolved as unknown as ResolvedHook
    configResolved({ build: { outDir } } as unknown as ResolvedConfig)
    const closeBundle = plugin.closeBundle as unknown as CloseHook
    closeBundle()

    const target = path.join(outDir, 'manifest.json')
    expect(existsSync(target)).toBe(true)
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ 'a.ts': { file: 'x.js' } })
  })

  it('exports the plugin both by name and as the default export', () => {
    expect(defaultExport).toBe(plinth)
  })
})

/** Run the refresh plugin against a fake dev server and report which files trigger a reload. */
function reloadsFor(files: string[]): boolean[] {
  const plugin = plinth({ input: 'src/resources/js/app.ts', refresh: true }).find(
    (candidate) => candidate.name === 'plinth:refresh',
  )
  if (plugin === undefined) throw new Error('refresh plugin missing')
  const handlers = new Map<string, ((file: string) => void)[]>()
  const watcher = {
    on(event: string, handler: (file: string) => void): void {
      handlers.set(event, [...(handlers.get(event) ?? []), handler])
    },
  }
  const send = vi.fn()
  const server = { config: { root: '/app' }, watcher, ws: { send } } as unknown as ViteDevServer
  ;(plugin.configureServer as ServerHook)(server)
  return files.map((file) => {
    send.mockClear()
    for (const handler of handlers.get('change') ?? []) handler(file)
    return send.mock.calls.length > 0
  })
}

describe('refresh: true (the default watched paths)', () => {
  it('reloads for views, routes and application code in the generated src/ layout', () => {
    expect(
      reloadsFor([
        '/app/src/resources/views/welcome.plinth',
        '/app/src/resources/views/auth/login.plinth',
        '/app/src/routes/web.ts',
        '/app/src/controllers/home-controller.ts',
      ]),
    ).toEqual([true, true, true, true])
  })

  it('still reloads for the same folders at the project root', () => {
    expect(reloadsFor(['/app/resources/views/welcome.plinth', '/app/routes/web.ts'])).toEqual([
      true,
      true,
    ])
  })

  it('does not reload for unrelated files', () => {
    expect(
      reloadsFor(['/app/src/resources/js/app.ts', '/app/storage/logs/app.log', '/app/README.md']),
    ).toEqual([false, false, false])
  })
})

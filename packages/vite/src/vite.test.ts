import { describe, expect, it } from 'vitest'

import { Vite } from './vite'

import type { ViteFileSystem } from './vite'

/** An in-memory {@link ViteFileSystem} for tests - a path exists iff it has content. */
function fakeFs(files: Record<string, string>): ViteFileSystem {
  return {
    exists: (path) => Object.hasOwn(files, path),
    read: (path) => {
      const content = files[path]
      if (content === undefined) throw new Error(`fakeFs: no file at ${path}`)
      return content
    },
  }
}

const MANIFEST = JSON.stringify({
  'resources/js/app.ts': {
    file: 'assets/app.4f3a.js',
    isEntry: true,
    css: ['assets/app.9b2c.css'],
    imports: ['_vendor.1a2b.js'],
  },
  '_vendor.1a2b.js': {
    file: 'assets/vendor.1a2b.js',
    css: ['assets/vendor.7d8e.css'],
  },
  'resources/css/site.css': {
    file: 'assets/site.55aa.css',
    isEntry: true,
  },
})

const buildFs = (): ViteFileSystem => fakeFs({ 'public/build/manifest.json': MANIFEST })

const hotFs = (): ViteFileSystem =>
  fakeFs({ 'public/hot': 'http://localhost:5173\n', 'public/build/manifest.json': MANIFEST })

describe('Vite - build mode', () => {
  it('is not running hot without a hot file', () => {
    expect(new Vite({ fileSystem: buildFs() }).isRunningHot()).toBe(false)
  })

  it('resolves a single asset URL from the manifest', () => {
    expect(new Vite({ fileSystem: buildFs() }).asset('resources/js/app.ts')).toBe(
      '/build/assets/app.4f3a.js',
    )
  })

  it('emits stylesheet, modulepreload, and module-script tags for an entry', () => {
    const html = new Vite({ fileSystem: buildFs() }).tags('resources/js/app.ts')
    expect(html).toContain('<link rel="stylesheet" href="/build/assets/app.9b2c.css" />')
    expect(html).toContain('<link rel="stylesheet" href="/build/assets/vendor.7d8e.css" />')
    expect(html).toContain('<link rel="modulepreload" href="/build/assets/vendor.1a2b.js" />')
    expect(html).toContain('<script type="module" src="/build/assets/app.4f3a.js"></script>')
  })

  it('orders stylesheets before the module script', () => {
    const html = new Vite({ fileSystem: buildFs() }).tags('resources/js/app.ts')
    expect(html.indexOf('stylesheet')).toBeLessThan(html.indexOf('<script'))
  })

  it('prefixes a configured CDN asset URL', () => {
    const vite = new Vite({ fileSystem: buildFs(), assetUrl: 'https://cdn.test/' })
    expect(vite.asset('resources/js/app.ts')).toBe('https://cdn.test/build/assets/app.4f3a.js')
  })

  it('throws when the manifest is missing', () => {
    expect(() => new Vite({ fileSystem: fakeFs({}) }).tags('x')).toThrow(/manifest not found/)
  })

  it('throws when the entry is absent from the manifest', () => {
    expect(() => new Vite({ fileSystem: buildFs() }).tags('missing.ts')).toThrow(
      /not found in the Vite manifest/,
    )
  })

  it('caches the manifest after the first read', () => {
    let reads = 0
    const fs: ViteFileSystem = {
      exists: (path) => path === 'public/build/manifest.json',
      read: () => {
        reads += 1
        return MANIFEST
      },
    }
    const vite = new Vite({ fileSystem: fs })
    vite.tags('resources/js/app.ts')
    vite.tags('resources/css/site.css')
    expect(reads).toBe(1)
  })

  it('renders the React refresh preamble as empty in build mode', () => {
    expect(new Vite({ fileSystem: buildFs() }).reactRefresh()).toBe('')
  })
})

describe('Vite - hot mode', () => {
  it('detects the running dev server', () => {
    expect(new Vite({ fileSystem: hotFs() }).isRunningHot()).toBe(true)
  })

  it('emits the client runtime and dev-server module tags', () => {
    const html = new Vite({ fileSystem: hotFs() }).tags('resources/js/app.ts')
    expect(html).toContain(
      '<script type="module" src="http://localhost:5173/@vite/client"></script>',
    )
    expect(html).toContain(
      '<script type="module" src="http://localhost:5173/resources/js/app.ts"></script>',
    )
  })

  it('emits a stylesheet tag for a CSS entry in hot mode', () => {
    const html = new Vite({ fileSystem: hotFs() }).tags('resources/css/site.css')
    expect(html).toContain(
      '<link rel="stylesheet" href="http://localhost:5173/resources/css/site.css" />',
    )
  })

  it('points asset() at the dev server', () => {
    expect(new Vite({ fileSystem: hotFs() }).asset('resources/js/app.ts')).toBe(
      'http://localhost:5173/resources/js/app.ts',
    )
  })

  it('renders the React refresh preamble in hot mode', () => {
    const html = new Vite({ fileSystem: hotFs() }).reactRefresh()
    expect(html).toContain('http://localhost:5173/@react-refresh')
    expect(html).toContain('injectIntoGlobalHook')
  })

  it('falls back to the default dev-server URL when the hot file is empty', () => {
    const vite = new Vite({
      fileSystem: fakeFs({ 'public/hot': '', 'public/build/manifest.json': MANIFEST }),
    })
    expect(vite.asset('resources/js/app.ts')).toBe('http://localhost:5173/resources/js/app.ts')
  })
})

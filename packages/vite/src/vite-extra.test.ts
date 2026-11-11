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
    integrity: 'sha384-app',
  },
  '_vendor.1a2b.js': {
    file: 'assets/vendor.1a2b.js',
    css: ['assets/vendor.7d8e.css'],
    integrity: 'sha384-vendor',
  },
  'resources/css/site.css': {
    file: 'assets/site.55aa.css',
    isEntry: true,
    integrity: 'sha384-site',
  },
})

const APP_JS = 'console.log("built app")\n'

const buildFs = (): ViteFileSystem =>
  fakeFs({
    'public/build/manifest.json': MANIFEST,
    'public/build/assets/app.4f3a.js': APP_JS,
  })

const hotFs = (): ViteFileSystem =>
  fakeFs({ 'public/hot': 'http://localhost:5173\n', 'public/build/manifest.json': MANIFEST })

describe('Vite - asset()', () => {
  it('resolves a hashed manifest file in build mode', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    expect(vite.asset('resources/js/app.ts')).toBe('/build/assets/app.4f3a.js')
    expect(vite.asset('resources/css/site.css')).toBe('/build/assets/site.55aa.css')
  })

  it('resolves a dev-server URL in hot mode', () => {
    const vite = new Vite({ fileSystem: hotFs() })
    expect(vite.asset('resources/js/app.ts')).toBe('http://localhost:5173/resources/js/app.ts')
    expect(vite.isRunningHot()).toBe(true)
  })
})

describe('Vite - content()', () => {
  it('reads a built asset through the filesystem seam', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    expect(vite.content('resources/js/app.ts')).toBe(APP_JS)
    expect(vite.content('resources/js/app.ts')).toContain('built app')
  })

  it('throws for an entry absent from the manifest', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    expect(() => vite.content('missing.ts')).toThrow(/not found in the Vite manifest/)
    expect(() => new Vite({ fileSystem: fakeFs({}) }).content('x')).toThrow(/manifest not found/)
  })
})

describe('Vite - CSP nonce', () => {
  it('uses a supplied nonce verbatim and exposes it via cspNonce()', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    expect(vite.useCspNonce('abc123')).toBe('abc123')
    expect(vite.cspNonce()).toBe('abc123')
  })

  it('attaches the nonce to both script and link tags', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    vite.useCspNonce('abc123')
    vite.useIntegrityKey(false)
    const html = vite.tags('resources/js/app.ts')
    expect(html).toContain(
      '<script type="module" src="/build/assets/app.4f3a.js" nonce="abc123"></script>',
    )
    expect(html).toContain(
      '<link rel="stylesheet" href="/build/assets/app.9b2c.css" nonce="abc123"',
    )
    expect(html).toContain(
      '<link rel="modulepreload" href="/build/assets/vendor.1a2b.js" nonce="abc123"',
    )
  })

  it('attaches the nonce in hot mode and to the react-refresh preamble', () => {
    const vite = new Vite({ fileSystem: hotFs() })
    vite.useCspNonce('hotnonce')
    expect(vite.tags('resources/js/app.ts')).toContain('nonce="hotnonce"')
    expect(vite.reactRefresh()).toContain('<script type="module" nonce="hotnonce">')
  })

  it('generates a fresh nonce when none is supplied', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    const nonce = vite.useCspNonce()
    expect(nonce).toMatch(/^[\w+/=]+$/)
    expect(nonce.length).toBeGreaterThan(0)
  })

  it('omits the nonce attribute when unset', () => {
    const html = new Vite({ fileSystem: buildFs() }).tags('resources/js/app.ts')
    expect(html).not.toContain('nonce=')
  })
})

describe('Vite - subresource integrity', () => {
  it('emits integrity from the default manifest key for every tag type', () => {
    const html = new Vite({ fileSystem: buildFs() }).tags('resources/js/app.ts')
    expect(html).toContain('integrity="sha384-app"')
    expect(html).toContain('integrity="sha384-vendor"')
  })

  it('reads integrity from a custom key', () => {
    const manifest = JSON.stringify({
      'resources/js/app.ts': { file: 'assets/app.4f3a.js', isEntry: true, hash: 'sha512-custom' },
    })
    const vite = new Vite({ fileSystem: fakeFs({ 'public/build/manifest.json': manifest }) })
    vite.useIntegrityKey('hash')
    const html = vite.tags('resources/js/app.ts')
    expect(html).toContain('integrity="sha512-custom"')
    expect(html).not.toContain('integrity="sha384')
  })

  it('omits integrity when disabled with false', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    vite.useIntegrityKey(false)
    const html = vite.tags('resources/js/app.ts')
    expect(html).not.toContain('integrity=')
    expect(html).toContain('<script type="module" src="/build/assets/app.4f3a.js"></script>')
  })
})

describe('Vite - custom tag attributes', () => {
  it('merges static script and style attributes', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    vite.useScriptTagAttributes({ 'data-turbo-track': 'reload', defer: true, async: false })
    vite.useStyleTagAttributes({ 'data-theme': 'dark' })
    const html = vite.tags('resources/js/app.ts')
    expect(html).toContain('data-turbo-track="reload"')
    expect(html).toContain(' defer')
    expect(html).not.toContain('async')
    expect(html).toContain('data-theme="dark"')
  })

  it('supports a callback that varies attributes per tag', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    vite.useScriptTagAttributes(({ src, url }) => ({ 'data-src': src, 'data-url': url }))
    const html = vite.tags('resources/js/app.ts')
    expect(html).toContain('data-src="resources/js/app.ts"')
    expect(html).toContain('data-url="/build/assets/app.4f3a.js"')
  })

  it('merges preload attributes', () => {
    const vite = new Vite({ fileSystem: buildFs() })
    vite.useIntegrityKey(false)
    vite.usePreloadTagAttributes({ crossorigin: 'anonymous' })
    const html = vite.tags('resources/js/app.ts')
    expect(html).toContain(
      '<link rel="modulepreload" href="/build/assets/vendor.1a2b.js" crossorigin="anonymous" />',
    )
    expect(html).toContain('<script type="module" src="/build/assets/app.4f3a.js"></script>')
  })
})

describe('Vite - fluent configuration', () => {
  it('honours useBuildDirectory and useManifestFilename', () => {
    const fs = fakeFs({ 'public/dist/.vite/manifest.json': MANIFEST })
    const vite = new Vite({ fileSystem: fs })
      .useBuildDirectory('dist')
      .useManifestFilename('.vite/manifest.json')
    expect(vite.asset('resources/js/app.ts')).toBe('/dist/assets/app.4f3a.js')
  })

  it('honours useHotFile for dev detection', () => {
    const fs = fakeFs({ 'public/custom-hot': 'http://localhost:1234\n' })
    const vite = new Vite({ fileSystem: fs }).useHotFile('public/custom-hot')
    expect(vite.isRunningHot()).toBe(true)
    expect(vite.asset('resources/js/app.ts')).toBe('http://localhost:1234/resources/js/app.ts')
  })
})

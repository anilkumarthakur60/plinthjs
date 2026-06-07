/**
 * `Vite` — the Laravel `Illuminate\Foundation\Vite` equivalent. It turns entrypoints into the HTML
 * tags a page needs, in either of Vite's two modes:
 *
 * - **Hot (dev):** when the dev server's "hot" file exists, tags point at the running dev server and
 *   include the `@vite/client` runtime (and, optionally, the React Fast Refresh preamble) for HMR.
 * - **Build (prod):** otherwise it reads the build `manifest.json` and emits the hashed `<script>`
 *   for each entry, `<link rel="stylesheet">` for its CSS (and its imports' CSS), and
 *   `<link rel="modulepreload">` for statically-imported chunks.
 *
 * Filesystem access goes through an injectable {@link ViteFileSystem} seam, so it is unit-testable
 * without touching disk. It is renderer-agnostic — call {@link Vite.tags} from a view via raw
 * output (e.g. Mason Blade's `{!! ... !!}`).
 */
import { existsSync, readFileSync } from 'node:fs'

import { parseManifest } from './manifest'

import type { Manifest, ManifestChunk } from './manifest'

/** Filesystem seam so the integration is testable without touching disk. */
export interface ViteFileSystem {
  exists(path: string): boolean
  read(path: string): string
}

const nodeFileSystem: ViteFileSystem = {
  exists: (path) => existsSync(path),
  read: (path) => readFileSync(path, 'utf8'),
}

/** Options controlling where Vite looks for its manifest and hot file, and how it builds URLs. */
export interface ViteOptions {
  /** Filesystem directory served as the web root (Laravel's `public/`). Default `'public'`. */
  publicDirectory?: string
  /** Sub-directory (under the public root and the URL) Vite builds into. Default `'build'`. */
  buildDirectory?: string
  /** The manifest filename inside the build directory. Default `'manifest.json'`. */
  manifestFilename?: string
  /** Path to the dev-server "hot" file; its presence switches on dev mode. Default `<public>/hot`. */
  hotFile?: string
  /** URL prefix prepended to built asset URLs (e.g. a CDN origin). Default `''` (same-origin). */
  assetUrl?: string
  /** Filesystem seam (defaults to `node:fs`). */
  fileSystem?: ViteFileSystem
}

const DEFAULT_DEV_SERVER = 'http://localhost:5173'

/** Resolves entrypoints to the `<script>`/`<link>` tags a page needs, in hot or build mode. */
export class Vite {
  private readonly publicDirectory: string
  private readonly buildDirectory: string
  private readonly manifestFilename: string
  private readonly hotFilePath: string
  private readonly assetUrl: string
  private readonly fs: ViteFileSystem
  private manifestCache: Manifest | undefined

  constructor(options: ViteOptions = {}) {
    this.publicDirectory = options.publicDirectory ?? 'public'
    this.buildDirectory = options.buildDirectory ?? 'build'
    this.manifestFilename = options.manifestFilename ?? 'manifest.json'
    this.hotFilePath = options.hotFile ?? `${this.publicDirectory}/hot`
    this.assetUrl = options.assetUrl ?? ''
    this.fs = options.fileSystem ?? nodeFileSystem
  }

  /** Whether the Vite dev server is running (the hot file exists). */
  isRunningHot(): boolean {
    return this.fs.exists(this.hotFilePath)
  }

  /** Load (and cache) the build manifest, throwing if it has not been generated yet. */
  manifest(): Manifest {
    if (this.manifestCache !== undefined) return this.manifestCache
    const path = `${this.publicDirectory}/${this.buildDirectory}/${this.manifestFilename}`
    if (!this.fs.exists(path)) {
      throw new Error(`Vite manifest not found at "${path}". Run the production build first.`)
    }
    const manifest = parseManifest(this.fs.read(path))
    this.manifestCache = manifest
    return manifest
  }

  /** Resolve one entrypoint to its asset URL — the dev server in hot mode, the hashed file in build. */
  asset(entry: string): string {
    if (this.isRunningHot()) return `${this.devServerUrl()}/${entry}`
    return this.assetPath(this.chunkFor(this.manifest(), entry).file)
  }

  /** Render the tags for one or more entrypoints (the `@vite([...])` equivalent). */
  tags(entrypoints: string | readonly string[]): string {
    const entries = typeof entrypoints === 'string' ? [entrypoints] : entrypoints
    return this.isRunningHot() ? this.hotTags(entries) : this.buildTags(entries)
  }

  /** The React Fast Refresh preamble (hot mode only; empty in build mode), the `@viteReactRefresh`. */
  reactRefresh(): string {
    if (!this.isRunningHot()) return ''
    const url = escapeAttribute(this.devServerUrl())
    return (
      '<script type="module">' +
      `import RefreshRuntime from "${url}/@react-refresh";` +
      'RefreshRuntime.injectIntoGlobalHook(window);' +
      'window.$RefreshReg$ = () => {};' +
      'window.$RefreshSig$ = () => (type) => type;' +
      'window.__vite_plugin_react_preamble_installed__ = true;' +
      '</script>'
    )
  }

  /** The dev-server URL read from the hot file (trailing slashes trimmed, with a sensible default). */
  private devServerUrl(): string {
    const url = this.fs.read(this.hotFilePath).trim().replace(/\/+$/, '')
    return url === '' ? DEFAULT_DEV_SERVER : url
  }

  /** Build a public URL for a built file (`<assetUrl>/<buildDirectory>/<file>`). */
  private assetPath(file: string): string {
    const base = this.assetUrl === '' ? '' : this.assetUrl.replace(/\/+$/, '')
    return `${base}/${this.buildDirectory}/${file}`
  }

  /** Look a chunk up in the manifest, throwing on a missing entry. */
  private chunkFor(manifest: Manifest, entry: string): ManifestChunk {
    const chunk = manifest[entry]
    if (chunk === undefined) {
      throw new Error(`Entry "${entry}" was not found in the Vite manifest.`)
    }
    return chunk
  }

  /** Hot-mode tags: the client runtime plus a module/style tag per entry, all on the dev server. */
  private hotTags(entries: readonly string[]): string {
    const url = this.devServerUrl()
    const tags = [scriptTag(`${url}/@vite/client`)]
    for (const entry of entries) {
      const href = `${url}/${entry}`
      tags.push(isStylesheet(entry) ? styleTag(href) : scriptTag(href))
    }
    return tags.join('')
  }

  /** Build-mode tags: stylesheets, then modulepreloads for imports, then the entry module scripts. */
  private buildTags(entries: readonly string[]): string {
    const manifest = this.manifest()
    const scripts: string[] = []
    const preloads = new Set<string>()
    const styles = new Set<string>()
    const seen = new Set<string>()

    const collectImports = (chunk: ManifestChunk): void => {
      for (const name of chunk.imports ?? []) {
        if (seen.has(name)) continue
        seen.add(name)
        const imported = this.chunkFor(manifest, name)
        preloads.add(this.assetPath(imported.file))
        for (const css of imported.css ?? []) styles.add(this.assetPath(css))
        collectImports(imported)
      }
    }

    for (const entry of entries) {
      const chunk = this.chunkFor(manifest, entry)
      scripts.push(this.assetPath(chunk.file))
      for (const css of chunk.css ?? []) styles.add(this.assetPath(css))
      collectImports(chunk)
    }

    const tags: string[] = []
    for (const href of styles) tags.push(styleTag(href))
    for (const href of preloads) tags.push(preloadTag(href))
    for (const src of scripts) tags.push(scriptTag(src))
    return tags.join('')
  }
}

/** Escape a value for safe use inside a double-quoted HTML attribute. */
function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

function scriptTag(src: string): string {
  return `<script type="module" src="${escapeAttribute(src)}"></script>`
}

function styleTag(href: string): string {
  return `<link rel="stylesheet" href="${escapeAttribute(href)}" />`
}

function preloadTag(href: string): string {
  return `<link rel="modulepreload" href="${escapeAttribute(href)}" />`
}

/** Whether a path is a stylesheet Vite would serve as CSS (for hot-mode tag selection). */
function isStylesheet(path: string): boolean {
  return /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss)(?:\?.*)?$/i.test(path)
}

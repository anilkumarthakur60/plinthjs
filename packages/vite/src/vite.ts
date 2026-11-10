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
 * Tags can carry a CSP `nonce`, Subresource Integrity `integrity` hashes from the manifest, and any
 * custom attributes supplied via {@link Vite.useScriptTagAttributes} /
 * {@link Vite.useStyleTagAttributes} / {@link Vite.usePreloadTagAttributes}.
 *
 * Filesystem access goes through an injectable {@link ViteFileSystem} seam, so it is unit-testable
 * without touching disk. It is renderer-agnostic — call {@link Vite.tags} from a view via raw
 * output (e.g. Plinth Blade's `{!! ... !!}`).
 */
import { randomBytes } from 'node:crypto'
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

/**
 * The value of a rendered tag attribute. A `string` renders `name="value"`; `true` renders the bare
 * `name`; `false` and `null` omit the attribute entirely.
 */
export type TagAttributeValue = string | boolean | null

/** A bag of attributes to merge onto a rendered tag. */
export type TagAttributes = Record<string, TagAttributeValue>

/** Context handed to a {@link TagAttributesResolver} so it can vary attributes per tag. */
export interface TagAttributesContext {
  /** The source/entry path this tag was generated for (the manifest key, when known). */
  readonly src: string
  /** The resolved public URL of the tag's `src`/`href`. */
  readonly url: string
  /** The manifest chunk backing this tag, when in build mode. */
  readonly chunk: ManifestChunk | undefined
  /** The full build manifest, when in build mode. */
  readonly manifest: Manifest | undefined
}

/** A callback that computes per-tag attributes from the tag's {@link TagAttributesContext}. */
export type TagAttributesResolver = (context: TagAttributesContext) => TagAttributes

/** Either a static attribute bag or a {@link TagAttributesResolver} that computes one per tag. */
export type TagAttributesInput = TagAttributes | TagAttributesResolver

const DEFAULT_DEV_SERVER = 'http://localhost:5173'

/** The default manifest key under which an SRI plugin writes a chunk's integrity hash. */
const DEFAULT_INTEGRITY_KEY = 'integrity'

/** Resolves entrypoints to the `<script>`/`<link>` tags a page needs, in hot or build mode. */
export class Vite {
  private readonly publicDirectory: string
  private buildDirectory: string
  private manifestFilename: string
  private hotFilePath: string
  private readonly assetUrl: string
  private readonly fs: ViteFileSystem
  private manifestCache: Manifest | undefined
  private nonceValue: string | undefined
  private integrityKey: string | false = DEFAULT_INTEGRITY_KEY
  private scriptAttributes: TagAttributesInput = {}
  private styleAttributes: TagAttributesInput = {}
  private preloadAttributes: TagAttributesInput = {}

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

  /** Set the build sub-directory (Laravel's `Vite::useBuildDirectory()`). Returns `this`. */
  useBuildDirectory(directory: string): this {
    this.buildDirectory = directory
    this.manifestCache = undefined
    return this
  }

  /** Set the path to the dev-server hot file (Laravel's `Vite::useHotFile()`). Returns `this`. */
  useHotFile(path: string): this {
    this.hotFilePath = path
    return this
  }

  /** Set the manifest filename (Laravel's `Vite::useManifestFilename()`). Returns `this`. */
  useManifestFilename(name: string): this {
    this.manifestFilename = name
    this.manifestCache = undefined
    return this
  }

  /**
   * Set (or generate) the Content Security Policy nonce attached to every emitted tag — the Laravel
   * `Vite::useCspNonce()`. When `nonce` is given it is used verbatim (deterministic for tests);
   * otherwise a fresh random nonce is generated. Returns the nonce in use.
   */
  useCspNonce(nonce?: string): string {
    this.nonceValue = nonce ?? Vite.generateNonce()
    return this.nonceValue
  }

  /** The CSP nonce currently attached to emitted tags, if any (Laravel's `Vite::cspNonce()`). */
  cspNonce(): string | undefined {
    return this.nonceValue
  }

  /**
   * Set the manifest key under which a chunk's Subresource Integrity hash is read — the Laravel
   * `Vite::useIntegrityKey()`. Pass `false` to disable emitting `integrity` attributes. Returns
   * `this`.
   */
  useIntegrityKey(key: string | false): this {
    this.integrityKey = key
    return this
  }

  /** Merge custom attributes onto every emitted `<script>` tag (Laravel's `useScriptTagAttributes`). */
  useScriptTagAttributes(attributes: TagAttributesInput): this {
    this.scriptAttributes = attributes
    return this
  }

  /** Merge custom attributes onto every emitted `<link rel="stylesheet">` tag. */
  useStyleTagAttributes(attributes: TagAttributesInput): this {
    this.styleAttributes = attributes
    return this
  }

  /** Merge custom attributes onto every emitted `<link rel="modulepreload">` tag. */
  usePreloadTagAttributes(attributes: TagAttributesInput): this {
    this.preloadAttributes = attributes
    return this
  }

  /** Load (and cache) the build manifest, throwing if it has not been generated yet. */
  manifest(): Manifest {
    if (this.manifestCache !== undefined) return this.manifestCache
    const path = this.manifestPath()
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

  /**
   * Read a built asset's raw contents through the filesystem seam — the Laravel `Vite::content()`.
   * Resolves `entry` to its hashed file via the manifest, then reads it from the build directory.
   * Hot mode has no built files, so this always reads from the manifest.
   */
  content(entry: string): string {
    const file = this.chunkFor(this.manifest(), entry).file
    return this.fs.read(`${this.publicDirectory}/${this.buildDirectory}/${file}`)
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
    const nonce =
      this.nonceValue === undefined ? '' : ` nonce="${escapeAttribute(this.nonceValue)}"`
    return (
      `<script type="module"${nonce}>` +
      `import RefreshRuntime from "${url}/@react-refresh";` +
      'RefreshRuntime.injectIntoGlobalHook(window);' +
      'window.$RefreshReg$ = () => {};' +
      'window.$RefreshSig$ = () => (type) => type;' +
      'window.__vite_plugin_react_preamble_installed__ = true;' +
      '</script>'
    )
  }

  /** A fresh, URL-safe random nonce (used when {@link Vite.useCspNonce} is called without one). */
  private static generateNonce(): string {
    return randomBytes(20).toString('base64')
  }

  /** The dev-server URL read from the hot file (trailing slashes trimmed, with a sensible default). */
  private devServerUrl(): string {
    const url = this.fs.read(this.hotFilePath).trim().replace(/\/+$/, '')
    return url === '' ? DEFAULT_DEV_SERVER : url
  }

  /** The on-disk path to the build manifest. */
  private manifestPath(): string {
    return `${this.publicDirectory}/${this.buildDirectory}/${this.manifestFilename}`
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
    const tags = [this.scriptTag(`${url}/@vite/client`, '@vite/client')]
    for (const entry of entries) {
      const href = `${url}/${entry}`
      tags.push(isStylesheet(entry) ? this.styleTag(href, entry) : this.scriptTag(href, entry))
    }
    return tags.join('')
  }

  /** Build-mode tags: stylesheets, then modulepreloads for imports, then the entry module scripts. */
  private buildTags(entries: readonly string[]): string {
    const manifest = this.manifest()
    const scripts: TagSource[] = []
    const preloads = new Map<string, TagSource>()
    const styles = new Map<string, TagSource>()
    const seen = new Set<string>()

    const collectImports = (chunk: ManifestChunk): void => {
      for (const name of chunk.imports ?? []) {
        if (seen.has(name)) continue
        seen.add(name)
        const imported = this.chunkFor(manifest, name)
        const url = this.assetPath(imported.file)
        preloads.set(url, { url, src: name, chunk: imported })
        for (const css of imported.css ?? []) {
          const cssUrl = this.assetPath(css)
          styles.set(cssUrl, { url: cssUrl, src: name, chunk: imported })
        }
        collectImports(imported)
      }
    }

    for (const entry of entries) {
      const chunk = this.chunkFor(manifest, entry)
      scripts.push({ url: this.assetPath(chunk.file), src: entry, chunk })
      for (const css of chunk.css ?? []) {
        const cssUrl = this.assetPath(css)
        styles.set(cssUrl, { url: cssUrl, src: entry, chunk })
      }
      collectImports(chunk)
    }

    const tags: string[] = []
    for (const style of styles.values()) tags.push(this.styleTag(style.url, style.src, style.chunk))
    for (const preload of preloads.values()) {
      tags.push(this.preloadTag(preload.url, preload.src, preload.chunk))
    }
    for (const script of scripts) tags.push(this.scriptTag(script.url, script.src, script.chunk))
    return tags.join('')
  }

  /** Render a `<script type="module">` tag, applying nonce, integrity, and custom attributes. */
  private scriptTag(url: string, src: string, chunk?: ManifestChunk): string {
    const attributes = renderAttributes({
      type: 'module',
      src: url,
      ...this.commonTagAttributes(url, src, chunk),
      ...this.resolveAttributes(this.scriptAttributes, url, src, chunk),
    })
    return `<script${attributes}></script>`
  }

  /** Render a `<link rel="stylesheet">` tag, applying nonce, integrity, and custom attributes. */
  private styleTag(url: string, src: string, chunk?: ManifestChunk): string {
    const attributes = renderAttributes({
      rel: 'stylesheet',
      href: url,
      ...this.commonTagAttributes(url, src, chunk),
      ...this.resolveAttributes(this.styleAttributes, url, src, chunk),
    })
    return `<link${attributes} />`
  }

  /** Render a `<link rel="modulepreload">` tag, applying nonce, integrity, and custom attributes. */
  private preloadTag(url: string, src: string, chunk?: ManifestChunk): string {
    const attributes = renderAttributes({
      rel: 'modulepreload',
      href: url,
      ...this.commonTagAttributes(url, src, chunk),
      ...this.resolveAttributes(this.preloadAttributes, url, src, chunk),
    })
    return `<link${attributes} />`
  }

  /** The nonce + integrity attributes common to every emitted tag. */
  private commonTagAttributes(
    url: string,
    src: string,
    chunk: ManifestChunk | undefined,
  ): TagAttributes {
    const attributes: TagAttributes = {}
    if (this.nonceValue !== undefined) attributes['nonce'] = this.nonceValue
    const integrity = this.integrityFor(chunk)
    if (integrity !== undefined) attributes['integrity'] = integrity
    return attributes
  }

  /** Read a chunk's integrity hash under the configured key, when integrity is enabled. */
  private integrityFor(chunk: ManifestChunk | undefined): string | undefined {
    if (this.integrityKey === false || chunk === undefined) return undefined
    const value = chunk[this.integrityKey]
    return typeof value === 'string' ? value : undefined
  }

  /** Resolve a {@link TagAttributesInput} to a concrete bag for one tag. */
  private resolveAttributes(
    input: TagAttributesInput,
    url: string,
    src: string,
    chunk: ManifestChunk | undefined,
  ): TagAttributes {
    if (typeof input !== 'function') return input
    return input({ src, url, chunk, manifest: this.manifestCache })
  }
}

/** A resolved tag's URL and the manifest source/chunk it came from. */
interface TagSource {
  readonly url: string
  readonly src: string
  readonly chunk: ManifestChunk | undefined
}

/** Escape a value for safe use inside a double-quoted HTML attribute. */
function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

/**
 * Serialize an attribute bag to a string with a leading space per attribute. A `string` renders
 * `name="value"`, `true` renders the bare `name`, and `false`/`null` are skipped.
 */
function renderAttributes(attributes: TagAttributes): string {
  let rendered = ''
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value === null) continue
    rendered += value === true ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`
  }
  return rendered
}

/** Whether a path is a stylesheet Vite would serve as CSS (for hot-mode tag selection). */
function isStylesheet(path: string): boolean {
  return /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss)(?:\?.*)?$/i.test(path)
}

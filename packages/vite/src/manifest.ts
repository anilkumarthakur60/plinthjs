/**
 * Types and parsing for the Vite build manifest (`manifest.json`). Vite writes this file when it
 * builds for production; it maps each source entry to its hashed output chunk, that chunk's CSS, and
 * the chunks it statically imports — everything {@link import('./vite').Vite} needs to emit the right
 * `<script>`, `<link rel="stylesheet">`, and `<link rel="modulepreload">` tags.
 */

/** One chunk in a Vite build manifest. */
export interface ManifestChunk {
  /** The built (hashed) file path, relative to the build directory. */
  file: string
  /** The original source path, when present. */
  src?: string
  /** Whether this chunk is a declared entrypoint. */
  isEntry?: boolean
  /** Whether this chunk is a dynamic-import entrypoint. */
  isDynamicEntry?: boolean
  /** Source paths of the chunks this one statically imports. */
  imports?: string[]
  /** Source paths of the chunks this one dynamically imports. */
  dynamicImports?: string[]
  /** Built CSS files emitted for this chunk. */
  css?: string[]
  /** Other built assets (images, fonts, …) referenced by this chunk. */
  assets?: string[]
  /**
   * Extra keys a Vite plugin may add to a chunk (e.g. the `integrity` hash written by an SRI
   * plugin). Looked up by name for Subresource Integrity; see {@link import('./vite').Vite}.
   */
  [key: string]: unknown
}

/** A parsed Vite build manifest: each source path mapped to its built chunk. */
export type Manifest = Record<string, ManifestChunk>

/** Parse a `manifest.json` string into a typed {@link Manifest}. */
export function parseManifest(json: string): Manifest {
  const parsed: unknown = JSON.parse(json)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid Vite manifest: expected a JSON object.')
  }
  return parsed as Manifest
}

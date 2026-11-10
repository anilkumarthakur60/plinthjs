/**
 * @plinthjs/vite — the Laravel Vite integration (the `Illuminate\Foundation\Vite` equivalent).
 *
 * {@link Vite} resolves entrypoints to the HTML tags a page needs: in development it points at the
 * running dev server (with the HMR client and optional React refresh preamble); in production it
 * reads the build {@link Manifest} and emits hashed `<script>`, `<link rel="stylesheet">`, and
 * `<link rel="modulepreload">` tags. Filesystem access goes through the injectable
 * {@link ViteFileSystem} seam, so it is fully unit-testable.
 *
 * It is renderer-agnostic; in a Plinth Blade template, share a `Vite` instance and emit its tags raw:
 * `{!! vite.tags(['resources/js/app.ts']) !!}`.
 */

/** The Plinth version this build of `vite` ships with. */
export const VERSION = '0.1.0'

export { type Manifest, type ManifestChunk, parseManifest } from './manifest'
export {
  type TagAttributes,
  type TagAttributesContext,
  type TagAttributesInput,
  type TagAttributesResolver,
  type TagAttributeValue,
  Vite,
  type ViteFileSystem,
  type ViteOptions,
} from './vite'

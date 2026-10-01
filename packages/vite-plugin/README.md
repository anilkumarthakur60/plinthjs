# @mason/vite-plugin

The Mason Vite plugin, the `laravel-vite-plugin` equivalent. It is the build-time half of Mason's
Vite integration; `@mason/vite` is the runtime half that turns entrypoints into `<script>` and
`<link>` tags. Given your entrypoints, the plugin:

- **Build:** points Vite at `public/build`, enables the manifest, sets the entrypoints as Rollup
  inputs, and writes `public/build/manifest.json` where `@mason/vite` reads it (copying Vite 5+'s
  `.vite/manifest.json`). `publicDir` is disabled so your `public/` is not copied into the build.
- **Dev:** writes the running dev-server URL to the hot file (default `public/hot`) so
  `@mason/vite` switches to dev mode. The file is removed when the dev server exits.
- **Refresh (optional):** triggers a full page reload when server-rendered views or routes change.

It has no runtime dependencies beyond Node built-ins.

## Install

```sh
npm install @mason/vite-plugin
```

`vite` is a peer dependency (`^5.0.0` or `^6.0.0`), so install it alongside: `npm install -D vite`.

## Usage

```ts
// vite.config.ts
import mason from '@mason/vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    mason({
      input: ['resources/js/app.ts', 'resources/css/app.css'],
      refresh: true,
    }),
  ],
})
```

The plugin is the package's default export. For a single entrypoint (or a list) with no other
options, pass it directly: `mason('resources/js/app.ts')`.

Then render the tags at runtime with `@mason/vite`:

```ts
import { Vite } from '@mason/vite'

new Vite().tags(['resources/js/app.ts', 'resources/css/app.css'])
```

Run `vite` for development (writes `public/hot`) and `vite build` for production (writes
`public/build/manifest.json`).

## Options

`mason()` accepts an entrypoint, a list of entrypoints, or a `MasonViteOptions` object:

```ts
import mason, { type MasonViteOptions } from '@mason/vite-plugin'

const options: MasonViteOptions = {
  input: 'resources/js/app.tsx', // required: string or string[]
  publicDirectory: 'public', // the app's web root (default 'public')
  buildDirectory: 'build', // build sub-directory under the web root (default 'build')
  hotFile: 'public/hot', // dev-server hot file (default '<publicDirectory>/hot')
  refresh: ['resources/views/**', 'routes/**'], // true, a glob, a list of globs, or false
}

export default defineConfig({ plugins: [mason(options)] })
```

When you change `publicDirectory`, `buildDirectory` or `hotFile`, pass the same values to
`new Vite({ ... })` from `@mason/vite` so both halves agree.

During `vite build` the plugin sets `base` to `/<buildDirectory>/`, and to `/` in dev. It also
enables `server.cors` so pages served by your app can load modules from the dev server.

## Full-page refresh

With `refresh: true` a second plugin (`mason:refresh`) is added that sends a full reload when a
matching file is added or changed. The default patterns are:

```
resources/views/**
resources/**/*.mason
routes/**
src/app/**/*.ts
```

Patterns are simple globs (`*`, `**`, `?`) matched against paths relative to the Vite root. With
`refresh` omitted or `false`, only the core `mason` plugin is returned.

import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: false,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  // A self-contained CLI: bundle the @plinthjs/* deps so `npx create-plinthjs-app` works
  // without those packages being published. Node built-ins stay external.
  noExternal: [/^@plinthjs\//],
  banner: { js: '#!/usr/bin/env node' },
})

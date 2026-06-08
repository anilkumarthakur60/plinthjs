import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: false,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  // A self-contained CLI: bundle the @mason/* deps so `npx create-mason-app` works
  // without those packages being published. Node built-ins stay external.
  noExternal: [/^@mason\//],
  banner: { js: '#!/usr/bin/env node' },
})

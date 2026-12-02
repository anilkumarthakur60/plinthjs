import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: false,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  // A self-contained CLI with no runtime dependencies: Node built-ins only.
  banner: { js: '#!/usr/bin/env node' },
})

import { readFileSync } from 'node:fs'

/** The package version, read from this package's `package.json` so it can never drift. */
function readVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version?: string }
    return manifest.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** The package version, surfaced by `--version`. */
export const VERSION: string = readVersion()

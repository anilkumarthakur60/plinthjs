import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** Console entry files, in the order they are looked for inside a project root. */
export const CONSOLE_ENTRIES: readonly string[] = [
  'src/console.ts',
  'src/console.mts',
  'src/console.js',
  'src/console.mjs',
  'console.ts',
  'console.js',
]

/** A located Plinth application. */
export interface Project {
  /** Absolute path of the folder that holds `package.json` and the console entry. */
  readonly root: string
  /** Absolute path of the console entry file. */
  readonly entry: string
}

/**
 * Walk upward from `from` until a folder contains both a `package.json` and a console entry.
 * Returns `null` when the filesystem root is reached first.
 */
export function findProject(from: string): Project | null {
  let dir = path.resolve(from)
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) {
      for (const candidate of CONSOLE_ENTRIES) {
        const entry = path.join(dir, candidate)
        if (existsSync(entry)) return { root: dir, entry }
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Read a JSON file, returning `null` when it is missing or invalid. */
export function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/** The `@plinthjs/*` packages (and their ranges) that a project declares. */
export function declaredPlinthPackages(root: string): Record<string, string> {
  const pkg = readJson(path.join(root, 'package.json'))
  const found: Record<string, string> = {}
  for (const key of ['dependencies', 'devDependencies'] as const) {
    const deps = pkg?.[key]
    if (deps === null || typeof deps !== 'object') continue
    for (const [name, range] of Object.entries(deps as Record<string, unknown>)) {
      if (name.startsWith('@plinthjs/') && typeof range === 'string') found[name] = range
    }
  }
  return found
}

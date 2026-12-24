/**
 * The pure scaffolder: turn a chosen {@link Stack} + project name into a written project tree.
 *
 * All filesystem access flows through an injectable {@link FsSeam}, so the generator itself is pure
 * and testable - production passes the {@link nodeFsSeam} (backed by `node:fs`), while tests inject an
 * in-memory seam and assert on what would have been written. {@link scaffold} validates the project
 * name, refuses to overwrite a non-empty target, writes every template file (with `{{name}}` and
 * `{{plinthVersion}}` replaced), creating directories as needed, and returns the relative paths it
 * wrote.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import {
  PLINTH_VERSION_PLACEHOLDER,
  NAME_PLACEHOLDER,
  PNPM_WORKSPACE,
  templatesFor,
} from './templates.js'
import { VERSION } from './version.js'

import type { Database, Frontend, Stack } from './templates.js'

/**
 * The filesystem operations {@link scaffold} needs, abstracted so tests can supply an in-memory
 * implementation. The default ({@link nodeFsSeam}) is backed by `node:fs`.
 */
export interface FsSeam {
  /** Recursively create `dir` (a no-op if it already exists). */
  mkdir(dir: string): void
  /** Write `contents` to `path`, overwriting any existing file. */
  writeFile(path: string, contents: string): void
  /** Whether a directory at `path` exists and contains at least one entry. */
  isNonEmptyDir(path: string): boolean
}

/** An error thrown when scaffolding cannot proceed (bad name, or a non-empty target directory). */
export class ScaffoldError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScaffoldError'
  }
}

/** Options for {@link scaffold}. */
export interface ScaffoldOptions {
  /** The project (and package) name; validated as an npm-package-ish name. */
  readonly name: string
  /** Which starter stack to generate. */
  readonly stack: Stack
  /**
   * The web frontend flavour: `plinth` (server-rendered views), or a `vue` / `react` SPA. Ignored for
   * the `api` stack. Defaults to `'html'`.
   */
  readonly frontend?: Frontend
  /** The directory the project is written into (created if absent; must be empty if it exists). */
  readonly targetDir: string
  /** The filesystem seam; defaults to {@link nodeFsSeam} (backed by `node:fs`). */
  readonly fs?: FsSeam
  /**
   * Emit `workspace:*` for the generated app's `@plinthjs/*` deps instead of the published range, for
   * in-monorepo dogfooding. Defaults to `false` (this version or newer).
   */
  readonly link?: boolean
  /**
   * The database the app is configured for: sets `DB_CONNECTION` (and, except for SQLite, a
   * `DB_DATABASE` name derived from the project name) in `.env` and `.env.example`. Defaults to
   * `'sqlite'`, which needs no setup.
   */
  readonly database?: Database
}

/** The `node:fs`-backed {@link FsSeam} used in production. */
export const nodeFsSeam: FsSeam = {
  mkdir(dir: string): void {
    mkdirSync(dir, { recursive: true })
  },
  writeFile(path: string, contents: string): void {
    writeFileSync(path, contents)
  },
  isNonEmptyDir(path: string): boolean {
    if (!existsSync(path)) return false
    return readdirSync(path).length > 0
  },
}

/**
 * Validate a project name the way npm validates package names (the subset that matters here): a
 * non-empty, ≤ 214-char, lower-case string of url-safe characters that does not start with a dot or
 * underscore. Throws a {@link ScaffoldError} describing the first problem found.
 */
export function assertValidName(name: string): void {
  if (name.trim() === '') {
    throw new ScaffoldError('Project name is required.')
  }
  if (name.length > 214) {
    throw new ScaffoldError('Project name must be 214 characters or fewer.')
  }
  if (name.startsWith('.') || name.startsWith('_')) {
    throw new ScaffoldError('Project name must not start with a dot or underscore.')
  }
  if (name.toLowerCase() !== name) {
    throw new ScaffoldError('Project name must be lower-case.')
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    throw new ScaffoldError(
      'Project name may only contain lower-case letters, digits, hyphens, dots, and underscores.',
    )
  }
}

/** Point a `.env` file's `DB_CONNECTION` (and `DB_DATABASE` name) at the chosen database. */
function applyDatabase(contents: string, database: Database, name: string): string {
  if (database === 'sqlite') return contents
  const databaseName = name.replaceAll(/[^a-z0-9_]/gi, '_')
  if (database === 'pgsql') {
    contents = contents
      .replace(/^DB_PORT=.*$/m, 'DB_PORT=5432')
      .replace(/^DB_USERNAME=.*$/m, 'DB_USERNAME=postgres')
  }
  return contents
    .replace(/^DB_CONNECTION=.*$/m, `DB_CONNECTION=${database}`)
    .replace(/^DB_DATABASE=.*$/m, `DB_DATABASE=${databaseName}`)
}

/** Replace every `{{name}}` / `{{plinthVersion}}` placeholder in `contents`. */
function applyPlaceholders(contents: string, name: string, plinthRange: string): string {
  return contents
    .replaceAll(NAME_PLACEHOLDER, name)
    .replaceAll(PLINTH_VERSION_PLACEHOLDER, plinthRange)
}

/**
 * Generate a new project. Validates the name, ensures the target is writable (absent or empty),
 * then writes every file for the chosen `stack` with placeholders replaced - creating parent
 * directories as needed. Returns the project-relative paths written, in template order.
 *
 * @throws ScaffoldError when the name is invalid or the target directory already has contents.
 */
export function scaffold(options: ScaffoldOptions): string[] {
  const { name, stack, targetDir } = options
  const fs = options.fs ?? nodeFsSeam
  const frontend = options.frontend ?? 'html'
  const database = options.database ?? 'sqlite'
  // Ask for this version at least: the generated code uses it, and pnpm prefers older releases to
  // ones published in the last day when the range allows both.
  const plinthRange = options.link === true ? 'workspace:*' : `^${VERSION}`

  assertValidName(name)

  if (fs.isNonEmptyDir(targetDir)) {
    throw new ScaffoldError(
      `Target directory "${targetDir}" already exists and is not empty. ` +
        'Choose a different name or remove its contents.',
    )
  }

  const files = templatesFor(stack, frontend)
  const written: string[] = []

  fs.mkdir(targetDir)
  for (const file of files) {
    const fullPath = path.join(targetDir, file.path)
    fs.mkdir(path.dirname(fullPath))
    const contents = applyPlaceholders(file.contents, name, plinthRange)
    fs.writeFile(
      fullPath,
      file.path === '.env.example' ? applyDatabase(contents, database, name) : contents,
    )
    written.push(file.path)
  }

  // Not for a linked app: it belongs to the monorepo's workspace, and this file would start its own.
  if (options.link !== true) {
    fs.writeFile(path.join(targetDir, 'pnpm-workspace.yaml'), PNPM_WORKSPACE)
    written.push('pnpm-workspace.yaml')
  }

  // Generate a ready-to-run .env from .env.example with a fresh APP_KEY, so the app boots and
  // migrates immediately with no manual app key step.
  const envExample = files.find((file) => file.path === '.env.example')
  if (envExample !== undefined) {
    const key = `base64:${randomBytes(32).toString('base64')}`
    const env = applyDatabase(
      applyPlaceholders(envExample.contents, name, plinthRange),
      database,
      name,
    ).replace(/^APP_KEY=.*$/m, `APP_KEY=${key}`)
    fs.writeFile(path.join(targetDir, '.env'), env)
    written.push('.env')
  }

  return written
}

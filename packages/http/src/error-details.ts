import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect } from 'node:util'

/** One line of a stack trace. */
export interface ErrorFrame {
  /** The function, when it has a name. */
  name: string | undefined
  file: string
  line: number
  column: number
  /** Whether the file belongs to the application, not to a package or to Node. */
  inApp: boolean
}

/** The lines around the place an error was thrown. */
export interface ErrorSource {
  /** The number of the first line in `lines`. */
  start: number
  lines: readonly string[]
}

/** What {@link describeError} finds out about an error. */
export interface ErrorDetails {
  name: string
  message: string
  frames: readonly ErrorFrame[]
  /** The first frame inside the application, or the first one of all. */
  origin: ErrorFrame | undefined
  /** The code at `origin`, when it is a source file of the application. */
  source: ErrorSource | undefined
  /** The error that caused this one. */
  cause: ErrorDetails | undefined
}

const FRAME = /^\s*at (?:(.+?) \()?((?:file:\/\/)?(?:\/|[A-Za-z]:[\\/]).+?):(\d+):(\d+)\)?$/
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx|vue)$/
const LINES_AROUND = 6
const MAX_CAUSES = 5

/** Read an error's stack and the code it points at. `root` is the folder of the application. */
export function describeError(error: unknown, root: string = process.cwd()): ErrorDetails {
  return describe(error, root, 0)
}

function describe(error: unknown, root: string, depth: number): ErrorDetails {
  if (!(error instanceof Error)) {
    return {
      name: 'Thrown value',
      message: printValue(error),
      frames: [],
      origin: undefined,
      source: undefined,
      cause: undefined,
    }
  }
  const frames = framesOf(error, root)
  const origin = frames.find((frame) => frame.inApp) ?? frames[0]
  return {
    name: error.name,
    message: error.message,
    frames,
    origin,
    source: origin?.inApp === true ? sourceAt(origin) : undefined,
    cause:
      error.cause === undefined || depth >= MAX_CAUSES
        ? undefined
        : describe(error.cause, root, depth + 1),
  }
}

function printValue(value: unknown): string {
  return typeof value === 'string' ? value : inspect(value)
}

function framesOf(error: Error, root: string): ErrorFrame[] {
  const stack = error.stack ?? ''
  // The stack repeats the message, which can hold text from a visitor that looks like a frame.
  const at = error.message === '' ? -1 : stack.indexOf(error.message)
  const trace = at === -1 ? stack : stack.slice(at + error.message.length)
  const frames: ErrorFrame[] = []
  for (const line of trace.split('\n')) {
    const match = FRAME.exec(line)
    if (match === null) continue
    const file = match[2]!.startsWith('file://') ? fileURLToPath(match[2]!) : match[2]!
    frames.push({
      name: match[1],
      file,
      line: Number(match[3]),
      column: Number(match[4]),
      inApp: isInside(root, file),
    })
  }
  return frames
}

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return (
    !relative.startsWith('..') &&
    !path.isAbsolute(relative) &&
    !relative.split(path.sep).includes('node_modules')
  )
}

function sourceAt({ file, line }: ErrorFrame): ErrorSource | undefined {
  if (!SOURCE_FILE.test(file)) return undefined
  try {
    const lines = readFileSync(file, 'utf8').split('\n')
    if (line > lines.length) return undefined
    const start = Math.max(1, line - LINES_AROUND)
    return { start, lines: lines.slice(start - 1, line + LINES_AROUND) }
  } catch {
    return undefined
  }
}

import path from 'node:path'

import { describeError } from './error-details'
import { printable, usesColor } from './terminal'

import type { ErrorDetails, ErrorFrame, ErrorSource } from './error-details'

/** Options for {@link errorPrinter}. */
export interface ErrorPrinterOptions {
  /** Where the text goes. Default `console.error`. */
  write?: (text: string) => void
  /** Whether to use colours. Default: when the output is a terminal and `NO_COLOR` is not set. */
  color?: boolean
  /** The folder of the application. Default: the current one. */
  root?: string
}

/** How many stack frames are printed when none is inside the application. */
const MAX_FRAMES = 5

/**
 * Print errors in the terminal: what went wrong, the line of your code it happened on, and how the
 * program got there. Use it with `reportable`, next to a log.
 *
 * @example
 * const print = errorPrinter()
 * handler.reportable((error) => print(error))
 */
export function errorPrinter(options: ErrorPrinterOptions = {}): (error: unknown) => void {
  const write = options.write ?? console.error
  const root = options.root ?? process.cwd()
  const color = options.color ?? usesColor(process.stderr)
  const paint = (code: number, text: string): string =>
    color ? `\u001B[${String(code)}m${text}\u001B[0m` : text

  const section = (error: ErrorDetails, label: string): string[] => {
    const lines = ['', `  ${paint(31, `${label}${error.name}`)}: ${printable(error.message)}`]
    if (error.origin !== undefined) lines.push(`  ${paint(36, place(error.origin, root))}`)
    if (error.source !== undefined && error.origin !== undefined) {
      lines.push('', ...excerpt(error.source, error.origin.line, paint))
    }
    const rest = framesToShow(error)
    if (rest.length > 0) {
      lines.push('')
      for (const frame of rest) {
        lines.push(paint(90, `    at ${frame.name ?? 'anonymous'} (${place(frame, root)})`))
      }
    }
    return error.cause === undefined ? lines : [...lines, ...section(error.cause, 'Caused by ')]
  }

  return (error) => {
    write([...section(describeError(error, root), ''), ''].join('\n'))
  }
}

/** The frames after the origin that are in the application, or the first few when none is. */
function framesToShow({ frames, origin }: ErrorDetails): readonly ErrorFrame[] {
  if (origin?.inApp !== true) return frames.slice(1, MAX_FRAMES)
  return frames.filter((frame) => frame.inApp && frame !== origin)
}

function place(frame: ErrorFrame, root: string): string {
  const file = frame.inApp ? path.relative(root, frame.file) : frame.file
  return printable(`${file}:${String(frame.line)}:${String(frame.column)}`)
}

function excerpt(
  source: ErrorSource,
  at: number,
  paint: (code: number, text: string) => string,
): string[] {
  const width = String(source.start + source.lines.length - 1).length
  return source.lines
    .map((text, index) => ({ text, number: source.start + index }))
    .filter(({ number }) => Math.abs(number - at) <= 2)
    .map(({ text, number }) => {
      const line = `${String(number).padStart(width)} | ${printable(text)}`
      return number === at ? `  ${paint(31, '>')} ${line}` : paint(90, `    ${line}`)
    })
}

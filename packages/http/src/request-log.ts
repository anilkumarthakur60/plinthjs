/** A request the server has finished with. */
export interface HandledRequest {
  method: string
  /** The requested path. The query string is left out, because it can hold secrets. */
  path: string
  /** The status that was sent. */
  status: number
  /** Milliseconds from the arrival of the request to the end of the response. */
  duration: number
  /** Whether the connection closed before the whole response was sent. */
  aborted: boolean
}

/** Options for {@link requestLogger}. */
export interface RequestLoggerOptions {
  /** Where each line goes. Default `console.log`. */
  write?: (line: string) => void
  /** Whether to colour the status. Default: when the output is a terminal and `NO_COLOR` is not set. */
  color?: boolean
}

/**
 * Print a line for every request: the time, method, status, duration and path. Pass it to `serve` as
 * `onRequest`.
 *
 * @example
 * await serve(kernel, 3000, undefined, { onRequest: requestLogger() })
 * // 14:03:07  GET     200     12 ms  /dashboard
 */
export function requestLogger(
  options: RequestLoggerOptions = {},
): (request: HandledRequest) => void {
  const write = options.write ?? console.log
  const color = options.color ?? (process.stdout.isTTY && !process.env['NO_COLOR'])
  return ({ method, path, status, duration, aborted }) => {
    const code = aborted ? '---' : String(status)
    const columns = [
      new Date().toTimeString().slice(0, 8),
      method.padEnd(6),
      color ? `\u001B[${String(colorOf(status, aborted))}m${code}\u001B[0m` : code,
      formatDuration(duration).padStart(8),
      printable(path),
    ]
    write(columns.join('  ') + (aborted ? '  (closed early)' : ''))
  }
}

/** Green for success, cyan for a redirect, yellow for a refused request and red for a failure. */
function colorOf(status: number, aborted: boolean): number {
  if (aborted || (status >= 400 && status < 500)) return 33
  if (status >= 500) return 31
  return status >= 300 ? 36 : 32
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(2)} s`
}

/** Escape control characters, so a crafted address cannot send commands to the terminal. */
function printable(path: string): string {
  return path.replaceAll(
    /\p{Cc}/gu,
    (char) => `%${char.codePointAt(0)!.toString(16).toUpperCase().padStart(2, '0')}`,
  )
}

import { readSync } from 'node:fs'

import { Input } from './input'

/** Options for {@link StdinInput}; every field exists so tests can drive it with a fake stream. */
export interface StdinInputOptions {
  /**
   * Whether the stream is an interactive terminal. Defaults to `process.stdin.isTTY`. When false the
   * input never reads and every prompt falls back to its default, so scripts and CI never hang.
   */
  isTTY?: boolean
  /**
   * Fill `buffer` with the next bytes and return how many were read (`0` means end of input).
   * Defaults to a blocking read of file descriptor 0.
   */
  read?: (buffer: Uint8Array) => number
  /** Toggle raw mode so typed characters are not echoed. Defaults to `process.stdin.setRawMode`. */
  setRawMode?: (raw: boolean) => void
  /** Echo target for the newline after a hidden entry. Defaults to `process.stdout.write`. */
  write?: (text: string) => void
  /** Read piped (non-TTY) input instead of falling back to defaults. Default false. */
  readPiped?: boolean
}

const CHUNK = 1024

/** Default blocking read of fd 0; end of input and a closed stream both read as `0`. */
function readFd0(buffer: Uint8Array): number {
  for (;;) {
    try {
      return readSync(0, buffer, 0, buffer.length, null)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EAGAIN') {
        continue
      }
      if (code === 'EOF') {
        return 0
      }
      throw error
    }
  }
}

/**
 * `StdinInput` - an {@link Input} backed by a real stream. It reads line by line (the prompts the
 * package offers are all line-based), hides typed characters for {@link StdinInput.readSecret} on a
 * TTY, and, when stdin is not a TTY, reports end of input so each prompt uses its default.
 */
export class StdinInput extends Input {
  private pending = ''
  private ended = false
  private readonly decoder = new TextDecoder()
  private readonly isTTY: boolean
  private readonly reader: (buffer: Uint8Array) => number
  private readonly rawMode: ((raw: boolean) => void) | undefined
  private readonly echo: (text: string) => void
  private readonly readPiped: boolean

  constructor(options: StdinInputOptions = {}) {
    super({ source: (): string | undefined => this.nextLine() })
    this.isTTY = options.isTTY ?? process.stdin.isTTY
    this.reader = options.read ?? readFd0
    this.rawMode =
      options.setRawMode ??
      (typeof process.stdin.setRawMode === 'function'
        ? (raw: boolean): void => {
            process.stdin.setRawMode(raw)
          }
        : undefined)
    this.echo =
      options.write ??
      ((text: string): void => {
        process.stdout.write(text)
      })
    this.readPiped = options.readPiped ?? false
  }

  /** Whether reads reach the stream at all (a TTY, or piped input explicitly allowed). */
  private get active(): boolean {
    return this.isTTY || this.readPiped
  }

  private nextLine(): string | undefined {
    if (!this.active) {
      return undefined
    }
    for (;;) {
      const newline = this.pending.indexOf('\n')
      if (newline !== -1) {
        const line = this.pending.slice(0, newline)
        this.pending = this.pending.slice(newline + 1)
        return line.endsWith('\r') ? line.slice(0, -1) : line
      }
      if (this.ended) {
        return this.drain()
      }
      const buffer = new Uint8Array(CHUNK)
      const count = this.reader(buffer)
      if (count === 0) {
        this.ended = true
        this.pending += this.decoder.decode()
        continue
      }
      this.pending += this.decoder.decode(buffer.subarray(0, count), { stream: true })
    }
  }

  /** At end of input, hand back a final unterminated line once, then report exhaustion. */
  private drain(): string | undefined {
    if (this.pending === '') {
      return undefined
    }
    const rest = this.pending
    this.pending = ''
    return rest
  }

  override readSecret(): string | undefined {
    if (!this.isTTY || this.rawMode === undefined) {
      return this.readLine()
    }
    this.rawMode(true)
    let value = ''
    try {
      for (;;) {
        const buffer = new Uint8Array(CHUNK)
        const count = this.reader(buffer)
        if (count === 0) {
          break
        }
        let done = false
        for (const char of this.decoder.decode(buffer.subarray(0, count), { stream: true })) {
          if (char === '\r' || char === '\n') {
            done = true
            break
          }
          if (char === '\u0003') {
            throw new Error('Input cancelled.')
          }
          if (char === '\u007F' || char === '\b') {
            value = value.replace(/.$/su, '')
          } else {
            value += char
          }
        }
        if (done) {
          break
        }
      }
    } finally {
      this.rawMode(false)
      this.echo('\n')
    }
    return value
  }
}

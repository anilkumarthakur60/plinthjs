/**
 * Console output — the Laravel `Illuminate\Console\OutputStyle` / Symfony `OutputInterface`
 * equivalent. An {@link Output} writes formatted lines to an injectable `sink`, so production
 * writes to stdout while tests capture lines without touching `process`. {@link BufferedOutput}
 * is the in-memory capture used throughout the test suite.
 */

/** Where an {@link Output} sends each rendered line — the injection seam for I/O. */
export type OutputSink = (line: string) => void

/** Options for constructing an {@link Output}. */
export interface OutputOptions {
  /** Receives each rendered line. Defaults to `(line) => console.log(line)`. */
  sink?: OutputSink
}

/** The verbosity/severity styles an {@link Output} can render — the Symfony style tag equivalents. */
export type OutputStyle = 'line' | 'info' | 'comment' | 'warn' | 'error'

/**
 * `Output` — writes lines through an injected `sink`. The Laravel command output object
 * equivalent. The default sink is `console.log`; tests pass {@link BufferedOutput} instead so no
 * write ever reaches the real console.
 */
export class Output {
  protected readonly sink: OutputSink

  /**
   * @param options Injects the `sink`; defaults to `console.log` so production prints to stdout
   *                while tests capture lines deterministically.
   */
  constructor(options: OutputOptions = {}) {
    this.sink =
      options.sink ??
      ((line: string) => {
        console.log(line)
      })
  }

  /** Write a plain, unstyled line. The `$this->line()` equivalent. */
  line(message = ''): void {
    this.write(message)
  }

  /** Write an informational line. The `$this->info()` equivalent. */
  info(message: string): void {
    this.write(message)
  }

  /** Write a commented (de-emphasised) line. The `$this->comment()` equivalent. */
  comment(message: string): void {
    this.write(message)
  }

  /** Write a warning line. The `$this->warn()` equivalent. */
  warn(message: string): void {
    this.write(message)
  }

  /** Write an error line. The `$this->error()` equivalent. */
  error(message: string): void {
    this.write(message)
  }

  /**
   * Render an ASCII table of `headers` over `rows` and write it line by line. The Laravel
   * `$this->table($headers, $rows)` equivalent (a minimal box-drawing renderer, not Symfony's full
   * `Table` helper). Each column is padded to the widest cell in that column; ragged rows are padded
   * with empty cells and any extra cells are dropped to the header count.
   */
  table(headers: string[], rows: string[][]): void {
    const columns = headers.length
    const widths = headers.map((header, column) =>
      rows.reduce((max, row) => Math.max(max, (row[column] ?? '').length), header.length),
    )

    const separator = `+${widths.map((width) => '-'.repeat(width + 2)).join('+')}+`
    const renderRow = (cells: string[]): string =>
      `|${widths.map((width, column) => ` ${(cells[column] ?? '').padEnd(width)} `).join('|')}|`

    this.write(separator)
    if (columns > 0) {
      this.write(renderRow(headers))
      this.write(separator)
    }
    for (const row of rows) {
      this.write(renderRow(row))
    }
    if (rows.length > 0) {
      this.write(separator)
    }
  }

  /** Send a single rendered line to the sink — the one place output reaches the outside world. */
  protected write(line: string): void {
    this.sink(line)
  }
}

/**
 * `BufferedOutput` — captures every written line into {@link BufferedOutput.lines} instead of
 * printing. The Symfony `BufferedOutput` equivalent, used to assert on command output in tests.
 */
export class BufferedOutput extends Output {
  /** Every line written so far, in order. */
  readonly lines: string[]

  constructor() {
    // Capture into a shared array the sink closes over, then expose it as `lines`. This avoids
    // referencing `this` in the `super(...)` argument (illegal before the super call returns).
    const captured: string[] = []
    super({ sink: (line: string) => captured.push(line) })
    this.lines = captured
  }

  /** The captured lines joined by newlines — convenient for whole-output assertions. */
  override toString(): string {
    return this.lines.join('\n')
  }

  /** Discard all captured lines. */
  clear(): void {
    this.lines.length = 0
  }
}

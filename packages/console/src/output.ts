/**
 * Console output - the conventional API / Symfony `OutputInterface`
 * equivalent. An {@link Output} writes formatted lines to an injectable `sink`, so production
 * writes to stdout while tests capture lines without touching `process`. {@link BufferedOutput}
 * is the in-memory capture used throughout the test suite.
 */

/** Where an {@link Output} sends each rendered line - the injection seam for I/O. */
export type OutputSink = (line: string) => void

/** Options for constructing an {@link Output}. */
export interface OutputOptions {
  /** Receives each rendered line. Defaults to `(line) => console.log(line)`. */
  sink?: OutputSink
  /**
   * Whether the destination is an interactive terminal. When true (and a {@link OutputOptions.live}
   * writer exists) progress bars and spinners redraw one line in place instead of printing a new
   * line per update. Default false, so piped output and tests keep deterministic line output.
   */
  isTTY?: boolean
  /** Raw text writer used for in-place redraws (carriage return, no newline). Required for `isTTY`. */
  live?: (text: string) => void
}

/** The verbosity/severity styles an {@link Output} can render - the Symfony style tag equivalents. */
export type OutputStyle = 'line' | 'info' | 'comment' | 'warn' | 'error'

/**
 * `Output` - writes lines through an injected `sink`. The default sink is `console.log`; tests pass {@link BufferedOutput} instead so no
 * write ever reaches the real console.
 */
export class Output {
  protected readonly sink: OutputSink
  private readonly live: ((text: string) => void) | undefined
  /** Whether a live (in-place) line is currently on screen and needs a newline to close it. */
  private liveOpen = false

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
    this.live = options.isTTY === true ? options.live : undefined
  }

  /**
   * An {@link Output} bound to the process's stdout: lines go to `process.stdout`, and when stdout
   * is a TTY progress bars and spinners redraw in place.
   */
  static forStdout(): Output {
    return new Output({
      sink: (line: string): void => {
        process.stdout.write(`${line}\n`)
      },
      isTTY: process.stdout.isTTY,
      live: (text: string): void => {
        process.stdout.write(text)
      },
    })
  }

  /** Whether updates redraw one line in place (a TTY with a live writer) rather than append lines. */
  get isLive(): boolean {
    return this.live !== undefined
  }

  /**
   * Show `line` as the current in-place status: on a live terminal it overwrites the previous
   * redraw (carriage return + clear line); otherwise it is an ordinary line. Close it with
   * {@link Output.endLive} once the status is final.
   */
  redraw(line: string): void {
    if (this.live === undefined) {
      this.write(line)
      return
    }
    this.live(`\r\u001B[2K${line}`)
    this.liveOpen = true
  }

  /** Finish an in-place status started with {@link Output.redraw} by moving to the next line. */
  endLive(): void {
    if (this.live !== undefined && this.liveOpen) {
      this.live('\n')
    }
    this.liveOpen = false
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

  /** Write `count` blank lines (default one). */
  newLine(count = 1): void {
    for (let i = 0; i < count; i++) {
      this.write('')
    }
  }

  /**
   * Render an ASCII table of `headers` over `rows` and write it line by line. The conventional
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

  /**
   * Create a {@link ProgressBar} bound to this output with `total` steps. The conventional
   * `$this->getOutput()->createProgressBar($total)` equivalent - the caller drives it manually via
   * {@link ProgressBar.start}/{@link ProgressBar.advance}/{@link ProgressBar.finish}.
   */
  createProgressBar(total: number): ProgressBar {
    return new ProgressBar(this, total)
  }

  /**
   * Iterate `items`, invoking `callback` for each while rendering a {@link ProgressBar} that advances
   * one step per item and finishes at the end. The `$this->withProgressBar()` equivalent;
   * returns the values `callback` produced, in order, mirroring a mapped iteration.
   */
  withProgressBar<TItem, TResult>(
    items: readonly TItem[],
    callback: (item: TItem) => TResult,
  ): TResult[] {
    const bar = new ProgressBar(this, items.length)
    bar.start()
    const results: TResult[] = []
    for (const item of items) {
      results.push(callback(item))
      bar.advance()
    }
    bar.finish()
    return results
  }

  /** Send a single rendered line to the sink - the one place output reaches the outside world. */
  protected write(line: string): void {
    this.sink(line)
  }
}

/**
 * `BufferedOutput` - captures every written line into {@link BufferedOutput.lines} instead of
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

  /** The captured lines joined by newlines - convenient for whole-output assertions. */
  override toString(): string {
    return this.lines.join('\n')
  }

  /** Discard all captured lines. */
  clear(): void {
    this.lines.length = 0
  }
}

/** The character count of the rendered progress bar's filled/empty track. */
const PROGRESS_BAR_WIDTH = 20

/**
 * `ProgressBar` - a minimal textual progress indicator written through an {@link Output}. The conventional
 * `Symfony\Component\Console\Helper\ProgressBar` equivalent, pared down to a deterministic line-based
 * renderer so it can be asserted on in tests rather than driven by ANSI cursor moves.
 *
 * Each of {@link ProgressBar.start}, {@link ProgressBar.advance}, and {@link ProgressBar.finish}
 * writes (or, on a TTY output, redraws in place) one line of the form `[====>               ] 1/4 ( 25%)`; the current step is clamped to the
 * `[0, total]` range, and a zero-`total` bar reads as complete (`100%`) from the first render.
 */
export class ProgressBar {
  /** How many steps have completed so far, always within `[0, total]`. */
  private current = 0

  /**
   * @param output The channel each rendered bar line is written through.
   * @param total  The number of steps the bar represents; values below zero are treated as zero.
   */
  constructor(
    private readonly output: Output,
    private readonly total: number,
  ) {}

  /** The current step count - convenient for assertions. */
  get progress(): number {
    return this.current
  }

  /** The configured total step count (never negative). */
  get max(): number {
    return Math.max(0, this.total)
  }

  /** Render the bar at its current (initial) position. The `ProgressBar::start()` equivalent. */
  start(): void {
    this.render()
  }

  /**
   * Advance the bar by `step` steps (default one) and re-render. The `ProgressBar::advance()`
   * equivalent; the position is clamped so over-advancing never exceeds the total.
   */
  advance(step = 1): void {
    this.setProgress(this.current + step)
  }

  /**
   * Jump the bar to an explicit `step` and re-render. The `ProgressBar::setProgress()` equivalent;
   * the value is clamped into `[0, total]`.
   */
  setProgress(step: number): void {
    this.current = Math.min(this.max, Math.max(0, step))
    this.render()
  }

  /** Fill the bar to completion and render the final line. The `ProgressBar::finish()` equivalent. */
  finish(): void {
    this.current = this.max
    this.render()
    this.output.endLive()
  }

  /** Build and write the current bar line. */
  private render(): void {
    const ratio = this.max === 0 ? 1 : this.current / this.max
    const filled = Math.round(ratio * PROGRESS_BAR_WIDTH)
    const arrow = filled > 0 && filled < PROGRESS_BAR_WIDTH ? '>' : ''
    const bar = (
      '='.repeat(Math.max(0, filled - arrow.length)) +
      arrow +
      ' '.repeat(PROGRESS_BAR_WIDTH - filled)
    ).slice(0, PROGRESS_BAR_WIDTH)
    const percent = `${String(Math.round(ratio * 100)).padStart(3)}%`
    this.output.redraw(`[${bar}] ${String(this.current)}/${String(this.max)} (${percent})`)
  }
}

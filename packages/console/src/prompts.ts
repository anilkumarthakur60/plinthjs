/**
 * Prompts — the Laravel **Prompts** (`laravel/prompts`) equivalent: a suite of standalone functions
 * for beautiful, validated terminal prompts. Laravel Prompts ships full TTY cursor navigation (arrow
 * keys, live filtering, spinners); a deterministic, dependency-free harness can't drive raw mode, so
 * this is a **line-based** port — the user (or a scripted {@link InputSource}) *types* the value or
 * the option number/value and presses enter. That line-based path is the tested, supported contract;
 * true cursor navigation would need a raw-mode reader layered on top of the same {@link Input} seam.
 *
 * Every function reuses the package's {@link Input}/{@link Output} seams: production reads stdin and
 * writes stdout, while tests inject a scripted {@link Input} (a queue of answer lines) and a
 * {@link BufferedOutput}, so each prompt is asserted deterministically with no real TTY. Functions
 * are free functions (matching `laravel/prompts`), each taking an options bag that carries the
 * Laravel-style options plus the injectable `input`/`output`.
 */

import { Input } from './input'
import { Output } from './output'

/**
 * A validator for a text-like prompt — the Laravel Prompts `validate` callback equivalent. Returns
 * an error message string when `value` is invalid, or `undefined` when it passes.
 */
export type PromptValidator = (value: string) => string | undefined

/** Options common to the text-like prompts ({@link text}, {@link password}, {@link suggest}). */
export interface TextPromptOptions {
  /** The question shown to the user — the Laravel Prompts `label`. */
  label: string
  /** Greyed-out example text shown in the prompt hint (Laravel Prompts `placeholder`). */
  placeholder?: string
  /** Value applied when the answer is blank — the Laravel Prompts `default`. */
  default?: string
  /** When true, a blank answer is rejected and re-prompted (Laravel Prompts `required`). */
  required?: boolean
  /** Returns an error message to reject + re-prompt the value, or `undefined` to accept it. */
  validate?: PromptValidator
  /** The input seam answers are read through; defaults to an always-exhausted {@link Input}. */
  input?: Input
  /** The output seam prompt lines are written through; defaults to a stdout-backed {@link Output}. */
  output?: Output
}

/**
 * Options for {@link textarea} — the Laravel Prompts `textarea()` bag, minus the label (which Plinth
 * passes positionally). `default`, `required`, and `validate` apply to the *joined* multi-line value.
 */
export interface TextareaPromptOptions {
  /** Value applied when the typed block is blank — the Laravel Prompts `default`. */
  default?: string
  /** When true, a blank block is rejected and re-prompted (Laravel Prompts `required`). */
  required?: boolean
  /** Returns an error message to reject + re-prompt the joined value, or `undefined` to accept it. */
  validate?: PromptValidator
  /** The input seam answer lines are read through; defaults to an always-exhausted {@link Input}. */
  input?: Input
  /** The output seam prompt lines are written through; defaults to a stdout-backed {@link Output}. */
  output?: Output
}

/** Options for {@link pause} — just the injectable input/output seams. */
export interface PausePromptOptions {
  /** The input seam the continue keypress (line) is read through. */
  input?: Input
  /** The output seam the message is written through. */
  output?: Output
}

/** Options for {@link confirm} — the Laravel Prompts `confirm()` bag. */
export interface ConfirmPromptOptions {
  /** The yes/no question shown to the user. */
  label: string
  /** The value returned for a blank/unrecognised answer (Laravel Prompts `default`, default false). */
  default?: boolean
  /** The label for the truthy choice in the hint (Laravel Prompts `yes`, default `'Yes'`). */
  yes?: string
  /** The label for the falsy choice in the hint (Laravel Prompts `no`, default `'No'`). */
  no?: string
  /** The input seam answers are read through. */
  input?: Input
  /** The output seam prompt lines are written through. */
  output?: Output
}

/**
 * The option set for {@link select}/{@link multiselect}: either a list of values (each its own
 * label) or a `value → label` map. The Laravel Prompts `options` parameter equivalent.
 */
export type PromptOptions = readonly string[] | Record<string, string>

/** Options for {@link select} — the Laravel Prompts `select()` bag. */
export interface SelectPromptOptions {
  /** The question shown above the option list. */
  label: string
  /** The options to choose from, as a value list or a `value → label` map. */
  options: PromptOptions
  /** The value pre-selected when the answer is blank (Laravel Prompts `default`). */
  default?: string
  /** The input seam answers are read through. */
  input?: Input
  /** The output seam prompt lines are written through. */
  output?: Output
}

/** Options for {@link multiselect} — the Laravel Prompts `multiselect()` bag. */
export interface MultiselectPromptOptions {
  /** The question shown above the option list. */
  label: string
  /** The options to choose from, as a value list or a `value → label` map. */
  options: PromptOptions
  /** The values pre-selected when the answer is blank (Laravel Prompts `default`). */
  default?: readonly string[]
  /** When true, an empty selection is rejected and re-prompted (Laravel Prompts `required`). */
  required?: boolean
  /** The input seam answers are read through. */
  input?: Input
  /** The output seam prompt lines are written through. */
  output?: Output
}

/** Options for {@link search} — the Laravel Prompts `search()` bag. */
export interface SearchPromptOptions {
  /** The question shown to the user. */
  label: string
  /** Produces the matching option labels for a typed `query` (Laravel Prompts `options` callback). */
  options: (query: string) => readonly string[]
  /** The input seam answers are read through. */
  input?: Input
  /** The output seam prompt lines are written through. */
  output?: Output
}

/** Options for {@link progress} — the Laravel Prompts `progress()` bag. */
export interface ProgressPromptOptions<TItem, TResult> {
  /** The label shown alongside the progress track. */
  label: string
  /** The items iterated, one progress step each (Laravel Prompts `steps`). */
  steps: readonly TItem[]
  /** Invoked for each step; its results are collected and returned in order. */
  callback?: (item: TItem) => TResult
  /** The output seam progress lines are written through. */
  output?: Output
}

/** The severity of a {@link note} block — the Laravel Prompts note `type` equivalent. */
export type NoteType = 'info' | 'warning' | 'error' | 'alert' | 'intro' | 'outro'

/** A source of input default to use when an options bag omits `input` — always exhausted (EOF). */
const exhaustedInput = (): Input => new Input()

/** Resolve the {@link Input} for a prompt, falling back to an always-exhausted source. */
const inputOf = (input: Input | undefined): Input => input ?? exhaustedInput()

/** Resolve the {@link Output} for a prompt, falling back to a stdout-backed sink. */
const outputOf = (output: Output | undefined): Output => output ?? new Output()

/** Render a text-like prompt line, appending a `placeholder`/`default` hint when present. */
const formatLabel = (
  label: string,
  placeholder: string | undefined,
  fallback: string | undefined,
): string => {
  if (placeholder !== undefined && placeholder !== '') {
    return `${label} (${placeholder})`
  }
  if (fallback !== undefined && fallback !== '') {
    return `${label} [${fallback}]`
  }
  return label
}

/**
 * Resolve one raw answer line into a final text value, applying `default` on blank. Returns
 * `undefined` only when the line is blank *and* no default applies, signalling the caller to decide
 * whether to re-prompt (more input remains) or surface the empty value.
 */
const applyDefault = (
  line: string | undefined,
  fallback: string | undefined,
): string | undefined => {
  if (line === undefined || line.trim() === '') {
    return fallback
  }
  return line
}

/**
 * The shared read-validate-default loop behind the text-like prompts. Reads a line, applies the
 * `default` on blank, enforces `required`, then runs `validate`. On a rejected value it re-prompts
 * while the input still yields lines; once the source is exhausted it throws, so a misconfigured
 * scripted input fails loudly rather than looping forever (the Laravel Prompts non-interactive
 * fallback equivalent). The accepted, defaulted value is returned.
 *
 * @throws Error when the input is exhausted before a valid value is read.
 */
const readText = (
  input: Input,
  output: Output,
  promptLine: string,
  fallback: string | undefined,
  required: boolean,
  validate: PromptValidator | undefined,
): string => {
  for (;;) {
    output.line(promptLine)
    const line = input.readLine()
    const exhausted = line === undefined
    const resolved = applyDefault(line, fallback)

    if (resolved === undefined || resolved === '') {
      if (!required) {
        return ''
      }
      output.error('A value is required.')
      if (exhausted) {
        throw new Error(`Required prompt "${promptLine}" received no value (input exhausted).`)
      }
      continue
    }

    if (validate !== undefined) {
      const message = validate(resolved)
      if (message !== undefined) {
        output.error(message)
        if (exhausted) {
          throw new Error(`Prompt "${promptLine}" failed validation: ${message} (input exhausted).`)
        }
        continue
      }
    }

    return resolved
  }
}

/**
 * Normalise a {@link PromptOptions} value into ordered `[value, label]` entries, preserving
 * insertion order for both the array and record forms.
 */
const optionEntries = (options: PromptOptions): [string, string][] => {
  if (Array.isArray(options)) {
    return (options as readonly string[]).map((value) => [value, value])
  }
  return Object.entries(options as Record<string, string>)
}

/** Write a numbered option list (`  [0] label`) through `output`. */
const renderOptions = (output: Output, entries: readonly [string, string][]): void => {
  for (const [index, entry] of entries.entries()) {
    output.line(`  [${String(index)}] ${entry[1]}`)
  }
}

/** Resolve a single token (a zero-based index or an option value) to an option value, or undefined. */
const resolveToken = (token: string, entries: readonly [string, string][]): string | undefined => {
  const trimmed = token.trim()
  if (trimmed === '') {
    return undefined
  }
  if (/^\d+$/.test(trimmed)) {
    const byIndex = entries[Number(trimmed)]
    if (byIndex !== undefined) {
      return byIndex[0]
    }
  }
  const byValue = entries.find((entry) => entry[0] === trimmed)
  return byValue?.[0]
}

/**
 * Prompt for free-text input — the Laravel Prompts `text()` equivalent. Writes the `label`
 * (with a `placeholder`/`default` hint when given), reads one line, applies `default` on blank,
 * enforces `required`, and runs `validate`; a rejected value re-prompts while input remains and
 * otherwise throws. Returns the accepted value.
 */
export function text(options: TextPromptOptions): string {
  return readText(
    inputOf(options.input),
    outputOf(options.output),
    formatLabel(options.label, options.placeholder, options.default),
    options.default,
    options.required ?? false,
    options.validate,
  )
}

/**
 * Prompt for a hidden value — the Laravel Prompts `password()` equivalent. Shares {@link text}'s
 * read/validate path through the same {@link Input} seam; without a real TTY the typed characters
 * cannot actually be masked on screen, so this differs only in name + the omitted placeholder/default
 * (a password has none). Returns the accepted value.
 */
export function password(options: Omit<TextPromptOptions, 'default' | 'placeholder'>): string {
  return readText(
    inputOf(options.input),
    outputOf(options.output),
    options.label,
    undefined,
    options.required ?? false,
    options.validate,
  )
}

/**
 * Prompt for multi-line input — the Laravel Prompts `textarea()` equivalent. Laravel Prompts ends a
 * textarea with a raw-mode key chord; this line-based port instead reads answer lines until a line
 * containing only `.` (the sentinel, which is discarded) or until the input is exhausted — the
 * Ctrl-D / EOF convention, consistent with how {@link text} reads through the {@link Input} seam.
 * The collected lines are joined with `\n`; a blank block takes `default`, `required` re-prompts a
 * blank block, and `validate` runs against the joined value (a rejected block re-prompts while input
 * remains, then throws — matching {@link text}'s exhausted-input behaviour).
 *
 * @throws Error when the input is exhausted before a valid (required/validated) block is read.
 */
export function textarea(label: string, options: TextareaPromptOptions = {}): string {
  const input = inputOf(options.input)
  const output = outputOf(options.output)
  const required = options.required ?? false
  const promptLine = formatLabel(label, undefined, options.default)

  for (;;) {
    output.line(promptLine)
    output.line('  (finish with a line containing only "." or end of input)')

    const lines: string[] = []
    let exhausted = false
    for (;;) {
      const line = input.readLine()
      if (line === undefined) {
        exhausted = true
        break
      }
      if (line === '.') {
        break
      }
      lines.push(line)
    }

    const joined = lines.join('\n')
    const resolved = joined.trim() === '' ? (options.default ?? '') : joined

    if (resolved === '') {
      if (!required) {
        return ''
      }
      output.error('A value is required.')
      if (exhausted) {
        throw new Error(`Required textarea "${label}" received no value (input exhausted).`)
      }
      continue
    }

    const validate = options.validate
    if (validate !== undefined) {
      const message = validate(resolved)
      if (message !== undefined) {
        output.error(message)
        if (exhausted) {
          throw new Error(`Textarea "${label}" failed validation: ${message} (input exhausted).`)
        }
        continue
      }
    }

    return resolved
  }
}

/**
 * Display `message` and wait for the user to press enter — the Laravel Prompts `pause()` equivalent.
 * Reads (and discards) one line through the {@link Input} seam. Returns `true` once a line was read
 * (the user continued), or `false` when the input was already exhausted — so a scripted run that
 * never answers is observable rather than silently "continuing".
 */
export function pause(
  message = 'Press enter to continue...',
  options: PausePromptOptions = {},
): boolean {
  outputOf(options.output).line(message)
  return inputOf(options.input).readLine() !== undefined
}

/**
 * Ask a yes/no question — the Laravel Prompts `confirm()` equivalent. Accepts `y`/`yes`/`1`/`true`
 * (case-insensitively) as true and `n`/`no`/`0`/`false` as false; a blank or unrecognised answer
 * (or exhausted input) yields `default`. Returns the boolean choice.
 */
export function confirm(options: ConfirmPromptOptions): boolean {
  const output = outputOf(options.output)
  const fallback = options.default ?? false
  const yes = options.yes ?? 'Yes'
  const no = options.no ?? 'No'
  output.line(`${options.label} (${yes}/${no}) [${fallback ? yes : no}]`)

  const line = inputOf(options.input).readLine()
  if (line === undefined) {
    return fallback
  }
  const normalised = line.trim().toLowerCase()
  if (['y', 'yes', '1', 'true'].includes(normalised)) {
    return true
  }
  if (['n', 'no', '0', 'false'].includes(normalised)) {
    return false
  }
  return fallback
}

/**
 * Choose one option — the Laravel Prompts `select()` equivalent. Renders the numbered option list,
 * then reads a line that may be the option's zero-based index or its value; a blank answer uses
 * `default` when given, otherwise the first option. Returns the chosen option's value.
 *
 * @throws Error when `options` is empty (nothing can be selected).
 */
export function select(options: SelectPromptOptions): string {
  const output = outputOf(options.output)
  const entries = optionEntries(options.options)
  if (entries.length === 0) {
    throw new Error(`select("${options.label}") requires at least one option.`)
  }

  output.line(options.label)
  renderOptions(output, entries)

  const fallback = options.default ?? entries[0]![0]
  const line = inputOf(options.input).readLine()
  if (line === undefined || line.trim() === '') {
    return fallback
  }
  return resolveToken(line, entries) ?? fallback
}

/**
 * Choose any number of options — the Laravel Prompts `multiselect()` equivalent. Renders the
 * numbered option list, then reads one line of comma/space-separated tokens, each a zero-based index
 * or an option value; unknown tokens are ignored. A blank answer uses `default` (or `[]`). When
 * `required` is set an empty result re-prompts while input remains, else throws. Returns the chosen
 * values in option order, de-duplicated.
 */
export function multiselect(options: MultiselectPromptOptions): string[] {
  const input = inputOf(options.input)
  const output = outputOf(options.output)
  const entries = optionEntries(options.options)
  const required = options.required ?? false
  const fallback = options.default ?? []

  output.line(options.label)
  renderOptions(output, entries)

  for (;;) {
    const line = input.readLine()
    const exhausted = line === undefined
    const trimmed = line?.trim() ?? ''

    let chosen: string[]
    if (trimmed === '') {
      chosen = [...fallback]
    } else {
      const tokens = trimmed.split(/[\s,]+/).filter((token) => token !== '')
      const resolved = tokens
        .map((token) => resolveToken(token, entries))
        .filter((value): value is string => value !== undefined)
      chosen = [...new Set(resolved)]
    }

    // Preserve option order regardless of the order tokens were typed in.
    const ordered = entries.map((entry) => entry[0]).filter((value) => chosen.includes(value))

    if (ordered.length === 0 && required) {
      output.error('At least one option is required.')
      if (exhausted) {
        throw new Error(`Required multiselect "${options.label}" received no selection.`)
      }
      continue
    }

    return ordered
  }
}

/**
 * Free-text input offering non-binding suggestions — the Laravel Prompts `suggest()` equivalent.
 * The `options` are shown after the label as hints; any answer is accepted (no enforcement), while
 * `default`, `required`, and `validate` behave as in {@link text}. Returns the accepted value.
 */
export function suggest(options: TextPromptOptions & { options: PromptOptions }): string {
  const output = outputOf(options.output)
  const entries = optionEntries(options.options)
  if (entries.length > 0) {
    output.line(`  (suggestions: ${entries.map((entry) => entry[1]).join(', ')})`)
  }
  return readText(
    inputOf(options.input),
    output,
    formatLabel(options.label, options.placeholder, options.default),
    options.default,
    options.required ?? false,
    options.validate,
  )
}

/**
 * Search then pick from filtered results — the Laravel Prompts `search()` equivalent. Reads a query
 * line, passes it to the `options` callback, renders the numbered matches, then reads a second line
 * to pick one (by index or value). Returns the chosen value, or `''` when no matches were produced.
 *
 * @throws Error when a non-empty match list is shown but the pick is blank/unrecognised and input is
 *         exhausted (so a misconfigured scripted input fails loudly).
 */
export function search(options: SearchPromptOptions): string {
  const input = inputOf(options.input)
  const output = outputOf(options.output)

  output.line(`${options.label} (type to search)`)
  const query = input.readLine() ?? ''
  const entries = optionEntries(options.options(query))
  if (entries.length === 0) {
    output.line('  (no matches)')
    return ''
  }

  renderOptions(output, entries)
  const pick = input.readLine()
  if (pick !== undefined && pick.trim() !== '') {
    const resolved = resolveToken(pick, entries)
    if (resolved !== undefined) {
      return resolved
    }
  }
  if (pick === undefined) {
    throw new Error(`search("${options.label}") found matches but the selection was exhausted.`)
  }
  // A non-empty but unrecognised pick falls back to the first match (Laravel highlights it).
  return entries[0]![0]
}

/**
 * Run `callback` while showing a spinner message — the Laravel Prompts `spin()` equivalent. Without
 * a real TTY there is no animation: this emits a start line, awaits the (sync or async) `callback`,
 * emits a completion line, and returns the callback's result. `message` defaults to a generic label.
 */
export async function spin<TResult>(
  callback: () => TResult | Promise<TResult>,
  message?: string,
): Promise<TResult> {
  const output = new Output()
  return spinThrough(output, callback, message ?? 'Working...')
}

/**
 * Run `callback` while showing a spinner message through an explicit {@link Output} — the injectable
 * sibling of {@link spin} used in tests. Emits the start/done lines via `output` and returns the
 * callback's result.
 */
export async function spinWith<TResult>(
  output: Output,
  callback: () => TResult | Promise<TResult>,
  message?: string,
): Promise<TResult> {
  return spinThrough(output, callback, message ?? 'Working...')
}

/** Shared body for {@link spin}/{@link spinWith}: emit start, run callback, emit done, return result. */
const spinThrough = async <TResult>(
  output: Output,
  callback: () => TResult | Promise<TResult>,
  message: string,
): Promise<TResult> => {
  output.line(`⠋ ${message}`)
  const result = await callback()
  output.info(`✔ ${message}`)
  return result
}

/**
 * Iterate `steps`, emitting a progress line per step — the Laravel Prompts `progress()` equivalent.
 * Reuses the package {@link ProgressBar} (via {@link Output.withProgressBar}) for a deterministic,
 * line-based track. Runs the optional `callback` for each step and returns the collected results in
 * order (an empty array when no `callback` is given).
 */
export function progress<TItem, TResult>(
  options: ProgressPromptOptions<TItem, TResult>,
): TResult[] {
  const output = outputOf(options.output)
  output.line(options.label)
  const callback = options.callback
  if (callback === undefined) {
    // Still render the track so the user sees the steps complete, but produce no results.
    output.withProgressBar(options.steps, (): undefined => undefined)
    return []
  }
  return output.withProgressBar(options.steps, callback)
}

/**
 * Write a styled, optionally typed note block — the Laravel Prompts `note()` equivalent. Routes the
 * message through the matching {@link Output} channel for its `type` (info/warning/error map to the
 * info/warn/error styles; alert/intro/outro render as emphasised plain lines). With no `type` it is
 * a plain line.
 */
export function note(message: string, type?: NoteType): void {
  noteThrough(new Output(), message, type)
}

/**
 * Write a styled note through an explicit {@link Output} — the injectable sibling of {@link note}
 * used in tests (and by {@link info}/{@link warning}/etc. when an output is threaded through).
 */
export function noteWith(output: Output, message: string, type?: NoteType): void {
  noteThrough(output, message, type)
}

/** Shared body for the note family: dispatch `message` to the right {@link Output} channel. */
const noteThrough = (output: Output, message: string, type: NoteType | undefined): void => {
  switch (type) {
    case 'info': {
      output.info(message)
      return
    }
    case 'warning': {
      output.warn(message)
      return
    }
    case 'error': {
      output.error(message)
      return
    }
    case 'alert': {
      output.warn(`*** ${message} ***`)
      return
    }
    case 'intro': {
      output.info(`┌ ${message}`)
      return
    }
    case 'outro': {
      output.info(`└ ${message}`)
      return
    }
    default: {
      output.line(message)
    }
  }
}

/** Write an informational note — the Laravel Prompts `info()` equivalent. */
export function info(message: string, output?: Output): void {
  noteThrough(outputOf(output), message, 'info')
}

/** Write a warning note — the Laravel Prompts `warning()` equivalent. */
export function warning(message: string, output?: Output): void {
  noteThrough(outputOf(output), message, 'warning')
}

/** Write an error note — the Laravel Prompts `error()` equivalent. */
export function error(message: string, output?: Output): void {
  noteThrough(outputOf(output), message, 'error')
}

/** Write a prominent alert note — the Laravel Prompts `alert()` equivalent. */
export function alert(message: string, output?: Output): void {
  noteThrough(outputOf(output), message, 'alert')
}

/** Write an intro banner — the Laravel Prompts `intro()` equivalent. */
export function intro(message: string, output?: Output): void {
  noteThrough(outputOf(output), message, 'intro')
}

/** Write an outro banner — the Laravel Prompts `outro()` equivalent. */
export function outro(message: string, output?: Output): void {
  noteThrough(outputOf(output), message, 'outro')
}

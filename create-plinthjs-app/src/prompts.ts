import { emitKeypressEvents } from 'node:readline'

import type { Readable, Writable } from 'node:stream'

/** A keypress as reported by `node:readline`. */
interface Key {
  readonly name?: string | undefined
  readonly ctrl?: boolean | undefined
  readonly meta?: boolean | undefined
  readonly sequence?: string | undefined
}

/** The input side of a terminal: a readable stream that may be a TTY in raw mode. */
export type PromptInput = Readable & {
  isTTY?: boolean
  setRawMode?: (mode: boolean) => unknown
}

/** The output side of a terminal. */
export type PromptOutput = Writable & { isTTY?: boolean }

/** Thrown when the user cancels a prompt (Ctrl+C or Escape). */
export class PromptCancelled extends Error {
  constructor() {
    super('Cancelled.')
    this.name = 'PromptCancelled'
  }
}

/** One choice in a {@link Prompter.select} list. */
export interface SelectOption<T extends string> {
  readonly value: T
  readonly label: string
  /** A short dimmed note shown beside the label. */
  readonly hint?: string
}

/** Options for {@link Prompter.text}. */
export interface TextOptions {
  readonly label: string
  readonly placeholder?: string
  /** Used when the answer is left blank. */
  readonly default?: string
  /** Return a message to reject the answer and ask again, or `undefined` to accept it. */
  readonly validate?: (value: string) => string | undefined
}

/** Options for {@link Prompter.select}. */
export interface SelectOptions<T extends string> {
  readonly label: string
  readonly options: readonly SelectOption<T>[]
  readonly default?: T
}

/** Options for {@link Prompter.confirm}. */
export interface ConfirmOptions {
  readonly label: string
  readonly default?: boolean
}

/**
 * Interactive questions. When the terminal is not interactive (CI, a pipe) every method returns its
 * default without reading anything, so scripted runs never hang.
 */
export interface Prompter {
  /** Whether questions are really asked (both stdin and stdout are terminals). */
  readonly interactive: boolean
  text(options: TextOptions): Promise<string>
  select<T extends string>(options: SelectOptions<T>): Promise<T>
  confirm(options: ConfirmOptions): Promise<boolean>
  /** Show `label` with a spinner while `task` runs, then a tick (or a cross if it throws). */
  spinner<T>(label: string, task: () => Promise<T> | T): Promise<T>
  /** Print an informational line. */
  info(message: string): void
}

/** What a prompt does with a keypress: finish with a value, or keep waiting. */
type Step<T> = { readonly done: true; readonly value: T } | { readonly done: false }

const PENDING: Step<never> = { done: false }
const ESC = '\u001B['
const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

/** Create a {@link Prompter} over the given terminal streams (defaults to the process's). */
export function createPrompter(
  input: PromptInput = process.stdin,
  output: PromptOutput = process.stdout,
  options: { readonly color?: boolean } = {},
): Prompter {
  const interactive = input.isTTY === true && output.isTTY === true
  const color = options.color ?? (interactive && process.env['NO_COLOR'] === undefined)
  const paint = (code: string, text: string): string =>
    color ? `${ESC}${code}m${text}${ESC}0m` : text
  const dim = (text: string): string => paint('2', text)
  const cyan = (text: string): string => paint('36', text)
  const green = (text: string): string => paint('32', text)
  const red = (text: string): string => paint('31', text)
  const write = (text: string): void => {
    output.write(text)
  }

  /**
   * Run one interactive prompt: put the terminal in raw mode, feed each keypress to `onKey`, and
   * resolve with the value it returns. Always restores the terminal, even on cancel.
   */
  function ask<T>(onKey: (str: string | undefined, key: Key) => Step<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      emitKeypressEvents(input)
      const hadRawMode = typeof input.setRawMode === 'function'
      if (hadRawMode) input.setRawMode?.(true)
      input.resume()
      const finish = (): void => {
        input.off('keypress', handler)
        if (hadRawMode) input.setRawMode?.(false)
        input.pause()
      }
      const handler = (str: string | undefined, key: Key | undefined): void => {
        const pressed: Key = key ?? {}
        if ((pressed.ctrl === true && pressed.name === 'c') || pressed.name === 'escape') {
          finish()
          write('\n')
          reject(new PromptCancelled())
          return
        }
        let result: Step<T>
        try {
          result = onKey(str, pressed)
        } catch (error) {
          finish()
          reject(error instanceof Error ? error : new Error(String(error)))
          return
        }
        if (result.done) {
          finish()
          resolve(result.value)
        }
      }
      input.on('keypress', handler)
    })
  }

  const prompter: Prompter = {
    interactive,

    info(message) {
      write(`${message}\n`)
    },

    async text(opts) {
      const fallback = opts.default ?? ''
      if (!interactive) return fallback
      let value = ''
      const render = (): void => {
        const shown = value === '' ? dim(opts.placeholder ?? opts.default ?? '') : value
        write(`\r${ESC}2K${cyan('?')} ${opts.label} ${dim('›')} ${shown}`)
      }
      render()
      for (;;) {
        const submitted = await ask<string>((str, key) => {
          if (key.name === 'return' || key.name === 'enter') {
            return { done: true, value: value === '' ? fallback : value }
          }
          if (key.name === 'backspace') {
            value = value.slice(0, -1)
          } else if (str !== undefined && key.ctrl !== true && key.meta !== true && str >= ' ') {
            value += str
          }
          render()
          return PENDING
        })
        const candidate = submitted
        const error = opts.validate?.(candidate)
        if (error === undefined) {
          write(`\r${ESC}2K${green('✔')} ${opts.label} ${dim('›')} ${candidate}\n`)
          return candidate
        }
        write(`\n${red(`  ${error}`)}\n`)
        value = ''
        render()
      }
    },

    async select<T extends string>(opts: SelectOptions<T>): Promise<T> {
      const choices = opts.options
      const fallbackIndex = Math.max(
        0,
        choices.findIndex((choice) => choice.value === opts.default),
      )
      const fallback = choices[fallbackIndex]
      if (fallback === undefined) throw new Error(`No options to choose from for "${opts.label}".`)
      if (!interactive) return fallback.value

      let index = fallbackIndex
      let drawn = 0
      const draw = (): void => {
        if (drawn > 0) write(`${ESC}${String(drawn)}A${ESC}0J`)
        const lines = [
          `${cyan('?')} ${opts.label} ${dim('(use the arrow keys, Enter to confirm)')}`,
        ]
        for (const [position, choice] of choices.entries()) {
          const hint = choice.hint === undefined ? '' : ` ${dim(choice.hint)}`
          lines.push(
            position === index
              ? `  ${cyan('❯')} ${cyan(choice.label)}${hint}`
              : `    ${choice.label}${hint}`,
          )
        }
        write(`${lines.join('\n')}\n`)
        drawn = lines.length
      }
      draw()
      const chosen = await ask<number>((_str, key) => {
        switch (key.name) {
          case 'up':
          case 'k': {
            index = (index - 1 + choices.length) % choices.length
            break
          }
          case 'down':
          case 'j': {
            index = (index + 1) % choices.length
            break
          }
          case 'return':
          case 'enter': {
            return { done: true, value: index }
          }
          default: {
            break
          }
        }
        draw()
        return PENDING
      })
      const picked = choices[chosen] ?? fallback
      write(`${ESC}${String(drawn)}A${ESC}0J`)
      write(`${green('✔')} ${opts.label} ${dim('›')} ${picked.label}\n`)
      return picked.value
    },

    async confirm(opts) {
      const fallback = opts.default ?? true
      if (!interactive) return fallback
      let answer = fallback
      const render = (): void => {
        const yes = answer ? cyan('● Yes') : dim('○ Yes')
        const no = answer ? dim('○ No') : cyan('● No')
        write(`\r${ESC}2K${cyan('?')} ${opts.label} ${yes} ${dim('/')} ${no}`)
      }
      render()
      const result = await ask<boolean>((str, key) => {
        const typed = str?.toLowerCase()
        if (typed === 'y') return { done: true, value: true }
        if (typed === 'n') return { done: true, value: false }
        switch (key.name) {
          case 'left':
          case 'right':
          case 'tab': {
            answer = !answer
            break
          }
          case 'return':
          case 'enter': {
            return { done: true, value: answer }
          }
          default: {
            break
          }
        }
        render()
        return PENDING
      })
      write(`\r${ESC}2K${green('✔')} ${opts.label} ${dim('›')} ${result ? 'Yes' : 'No'}\n`)
      return result
    },

    async spinner<T>(label: string, task: () => Promise<T> | T): Promise<T> {
      if (!interactive) {
        write(`${label}...\n`)
        return await task()
      }
      let frame = 0
      const tick = (): void => {
        write(`\r${ESC}2K${cyan(FRAMES[frame % FRAMES.length] ?? '-')} ${label}`)
        frame += 1
      }
      tick()
      const timer = setInterval(tick, 80)
      try {
        const value = await task()
        clearInterval(timer)
        write(`\r${ESC}2K${green('✔')} ${label}\n`)
        return value
      } catch (error) {
        clearInterval(timer)
        write(`\r${ESC}2K${red('✖')} ${label}\n`)
        throw error
      }
    },
  }

  return prompter
}

import { PassThrough } from 'node:stream'

import { describe, expect, it, vi } from 'vitest'

import { createPrompter, PromptCancelled } from './prompts'

import type { PromptInput, PromptOutput } from './prompts'

const DOWN = '\u001B[B'
const UP = '\u001B[A'
const LEFT = '\u001B[D'
const ENTER = '\r'
const CTRL_C = '\u0003'
const BACKSPACE = '\u007F'

interface Terminal {
  readonly input: PromptInput
  readonly output: PromptOutput
  readonly setRawMode: ReturnType<typeof vi.fn>
  readonly written: () => string
  readonly press: (...keys: string[]) => Promise<void>
}

function terminal(interactive = true): Terminal {
  const stream = new PassThrough()
  const input = stream as unknown as PromptInput
  const output = new PassThrough() as unknown as PromptOutput
  const setRawMode = vi.fn()
  input.isTTY = interactive
  input.setRawMode = setRawMode
  output.isTTY = interactive
  let text = ''
  output.on('data', (chunk: Buffer) => {
    text += chunk.toString()
  })
  return {
    input,
    output,
    setRawMode,
    written: () => text,
    press: async (...keys) => {
      for (const key of keys) {
        stream.write(key)
        // Let readline turn the bytes into a keypress and the prompt handle it.
        await new Promise((resolve) => setImmediate(resolve))
      }
    },
  }
}

function prompter(term: Terminal) {
  return createPrompter(term.input, term.output, { color: false })
}

/** The characters of `text`, one keypress each. */
function chars(text: string): string[] {
  const keys: string[] = []
  for (const character of text) keys.push(character)
  return keys
}

const noSpaces = (value: string): string | undefined =>
  value.includes(' ') ? 'No spaces allowed.' : undefined

const OPTIONS = [
  { value: 'web', label: 'Web application' },
  { value: 'api', label: 'JSON API' },
  { value: 'spa', label: 'Single page app', hint: 'Vite' },
] as const

describe('createPrompter in a non-interactive terminal', () => {
  it('returns every default without reading input', async () => {
    const term = terminal(false)
    const ask = prompter(term)
    expect(ask.interactive).toBe(false)
    expect(await ask.text({ label: 'Name', default: 'my-app' })).toBe('my-app')
    expect(await ask.text({ label: 'Name' })).toBe('')
    expect(await ask.select({ label: 'Starter', options: OPTIONS, default: 'api' })).toBe('api')
    expect(await ask.select({ label: 'Starter', options: OPTIONS })).toBe('web')
    expect(await ask.confirm({ label: 'Git?', default: false })).toBe(false)
    expect(await ask.confirm({ label: 'Git?' })).toBe(true)
    expect(term.setRawMode).not.toHaveBeenCalled()
  })

  it('runs a spinner task and prints its label', async () => {
    const term = terminal(false)
    const result = await prompter(term).spinner('Installing', () => 42)
    expect(result).toBe(42)
    expect(term.written()).toContain('Installing...')
  })
})

describe(')select', () => {
  it('moves with the arrow keys and confirms with Enter', async () => {
    const term = terminal()
    const answer = prompter(term).select({ label: 'Starter', options: OPTIONS })
    await term.press(DOWN, DOWN, ENTER)
    expect(await answer).toBe('spa')
    expect(term.written()).toContain('Starter')
    expect(term.written()).toContain('Single page app')
  })

  it('wraps around at both ends', async () => {
    const term = terminal()
    const up = prompter(term).select({ label: 'Starter', options: OPTIONS })
    await term.press(UP, ENTER)
    expect(await up).toBe('spa')

    const term2 = terminal()
    const down = prompter(term2).select({ label: 'Starter', options: OPTIONS, default: 'spa' })
    await term2.press(DOWN, ENTER)
    expect(await down).toBe('web')
  })

  it('starts on the default and accepts it with Enter', async () => {
    const term = terminal()
    const answer = prompter(term).select({ label: 'Starter', options: OPTIONS, default: 'api' })
    await term.press(ENTER)
    expect(await answer).toBe('api')
  })

  it('restores the terminal afterwards', async () => {
    const term = terminal()
    const answer = prompter(term).select({ label: 'Starter', options: OPTIONS })
    await term.press(ENTER)
    await answer
    expect(term.setRawMode).toHaveBeenNthCalledWith(1, true)
    expect(term.setRawMode).toHaveBeenLastCalledWith(false)
  })
})

describe('text', () => {
  it('returns what was typed', async () => {
    const term = terminal()
    const answer = prompter(term).text({ label: 'Name', default: 'my-app' })
    await term.press(...chars('blog'), ENTER)
    expect(await answer).toBe('blog')
  })

  it('uses the default for a blank answer', async () => {
    const term = terminal()
    const answer = prompter(term).text({ label: 'Name', default: 'my-app' })
    await term.press(ENTER)
    expect(await answer).toBe('my-app')
  })

  it('supports backspace', async () => {
    const term = terminal()
    const answer = prompter(term).text({ label: 'Name' })
    await term.press(...chars('blogx'), BACKSPACE, ENTER)
    expect(await answer).toBe('blog')
  })

  it('asks again while validation rejects the answer', async () => {
    const term = terminal()
    const answer = prompter(term).text({ label: 'Name', validate: noSpaces })
    await term.press(...chars('a b'), ENTER)
    await term.press(...chars('ab'), ENTER)
    expect(await answer).toBe('ab')
    expect(term.written()).toContain('No spaces allowed.')
  })
})

describe('confirm', () => {
  it('answers with y and n', async () => {
    const term = terminal()
    const no = prompter(term).confirm({ label: 'Git?' })
    await term.press('n')
    expect(await no).toBe(false)

    const term2 = terminal()
    const yes = prompter(term2).confirm({ label: 'Git?', default: false })
    await term2.press('y')
    expect(await yes).toBe(true)
  })

  it('toggles with the arrow keys and confirms with Enter', async () => {
    const term = terminal()
    const answer = prompter(term).confirm({ label: 'Git?', default: true })
    await term.press(LEFT, ENTER)
    expect(await answer).toBe(false)
  })

  it('takes the default on Enter', async () => {
    const term = terminal()
    const answer = prompter(term).confirm({ label: 'Git?', default: false })
    await term.press(ENTER)
    expect(await answer).toBe(false)
  })
})

describe('cancelling', () => {
  it('rejects with PromptCancelled on Ctrl+C and restores the terminal', async () => {
    const term = terminal()
    const answer = prompter(term).select({ label: 'Starter', options: OPTIONS })
    const settled = answer.then(
      () => 'resolved',
      (error: unknown) => error,
    )
    await term.press(CTRL_C)
    expect(await settled).toBeInstanceOf(PromptCancelled)
    expect(term.setRawMode).toHaveBeenLastCalledWith(false)
  })
})

describe('spinner in a terminal', () => {
  it('ends with a tick when the task succeeds', async () => {
    const term = terminal()
    const value = await prompter(term).spinner('Installing', async () => 'ok')
    expect(value).toBe('ok')
    expect(term.written()).toContain('✔ Installing')
  })

  it('ends with a cross and rethrows when the task fails', async () => {
    const term = terminal()
    await expect(
      prompter(term).spinner('Installing', () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom')
    expect(term.written()).toContain('✖ Installing')
  })
})

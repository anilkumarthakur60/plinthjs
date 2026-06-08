import { describe, expect, it } from 'vitest'

import { Command } from './command'
import { ArrayInput, Input } from './input'
import { BufferedOutput } from './output'

import type { InputSource } from './input'

/** A bare command used purely to exercise the interactive prompt surface. */
class PromptCommand extends Command {
  static override signature = 'prompt'
  static override description = ''

  override handle(): void {
    // Prompts are invoked directly by the tests; handle() is never run here.
  }
}

/** Bind a fresh {@link PromptCommand} to the given output and interactive input. */
const bound = (out: BufferedOutput, input: Input): PromptCommand =>
  new PromptCommand().bind({ arguments: {}, options: {} }, out, input)

/** An {@link Input} whose answers come from a scripted {@link InputSource} closure. */
const scripted = (...answers: string[]): Input => {
  const queue = [...answers]
  const source: InputSource = () => queue.shift()
  return new Input({ source })
}

describe('prompts — ask()', () => {
  it('writes the prompt and returns the scripted answer', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, scripted('Taylor'))
    expect(cmd.ask('Your name?')).toBe('Taylor')
    expect(out.lines).toEqual(['Your name?'])
  })

  it('falls back to the default on a blank answer and shows the hint', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput(['']))
    expect(cmd.ask('Your name?', 'Anonymous')).toBe('Anonymous')
    expect(out.lines).toEqual(['Your name? [Anonymous]'])
  })
})

describe('prompts — secret()', () => {
  it('reads a value through the input seam without echoing a hint', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, scripted('hunter2'))
    expect(cmd.secret('Password?')).toBe('hunter2')
    expect(out.lines).toEqual(['Password?'])
  })

  it('returns undefined when the source is exhausted', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput([]))
    expect(cmd.secret('Password?')).toBeUndefined()
    expect(out.lines).toEqual(['Password?'])
  })
})

describe('prompts — confirm()', () => {
  it('parses yes-like answers as true', () => {
    const cmd = bound(new BufferedOutput(), scripted('yes'))
    expect(cmd.confirm('Proceed?')).toBe(true)
    expect(bound(new BufferedOutput(), scripted('y')).confirm('Proceed?')).toBe(true)
  })

  it('returns the default for a blank or unrecognised answer', () => {
    expect(bound(new BufferedOutput(), new ArrayInput([''])).confirm('?', true)).toBe(true)
    expect(bound(new BufferedOutput(), scripted('maybe')).confirm('?', false)).toBe(false)
  })
})

describe('prompts — choice()', () => {
  it('lists numbered options and returns the chosen value', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, scripted('green'))
    expect(cmd.choice('Pick a colour', ['red', 'green', 'blue'])).toBe('green')
    expect(out.lines).toEqual(['Pick a colour', '  [0] red', '  [1] green', '  [2] blue'])
  })

  it('accepts a numeric index and re-uses the default on blank', () => {
    expect(bound(new BufferedOutput(), scripted('2')).choice('Pick', ['a', 'b', 'c'])).toBe('c')
    expect(bound(new BufferedOutput(), new ArrayInput([''])).choice('Pick', ['a', 'b'], 'b')).toBe(
      'b',
    )
  })
})

describe('prompts — anticipate()', () => {
  it('shows the question with non-binding suggestions and returns a matching answer', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, scripted('Dawn'))
    expect(cmd.anticipate('Your name?', ['Dawn', 'Dwight'])).toBe('Dawn')
    expect(out.lines).toEqual(['Your name?', '  (suggestions: Dawn, Dwight)'])
  })

  it('accepts an answer outside the suggestion list (no enforcement)', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, scripted('Zelda'))
    expect(cmd.anticipate('Your name?', ['Dawn', 'Dwight'])).toBe('Zelda')
  })

  it('falls back to the default on a blank answer and shows the hint', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput(['']))
    expect(cmd.anticipate('Your name?', ['Dawn'], 'Anonymous')).toBe('Anonymous')
    expect(out.lines).toEqual(['Your name? [Anonymous]', '  (suggestions: Dawn)'])
  })

  it('returns undefined with no default when exhausted, omitting an empty suggestion line', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput([]))
    expect(cmd.anticipate('Your name?', [])).toBeUndefined()
    expect(out.lines).toEqual(['Your name?'])
  })
})

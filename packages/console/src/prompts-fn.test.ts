import { describe, expect, it } from 'vitest'

import { Input } from './input'
import { BufferedOutput } from './output'
import {
  alert,
  confirm,
  error,
  info,
  intro,
  multiselect,
  note,
  noteWith,
  outro,
  password,
  pause,
  progress,
  search,
  select,
  spin,
  spinWith,
  suggest,
  text,
  textarea,
  warning,
} from './prompts'

import type { InputSource } from './input'

/** An {@link Input} whose answers come from a scripted queue of lines, then EOF. */
const scripted = (...answers: string[]): Input => {
  const queue = [...answers]
  const source: InputSource = () => queue.shift()
  return new Input({ source })
}

/** A validator that rejects values shorter than three characters. */
const minLength3 = (value: string): string | undefined =>
  value.length < 3 ? 'Too short.' : undefined

/** A validator that rejects values shorter than four characters. */
const minLength4 = (value: string): string | undefined => (value.length < 4 ? 'Weak.' : undefined)

describe('prompts - text()', () => {
  it('writes the label and returns the typed value', () => {
    const output = new BufferedOutput()
    const value = text({ label: 'Your name?', input: scripted('Taylor'), output })
    expect(value).toBe('Taylor')
    expect(output.lines).toEqual(['Your name?'])
  })

  it('applies the default on a blank answer and shows a default hint', () => {
    const output = new BufferedOutput()
    const value = text({ label: 'Name?', default: 'Anon', input: scripted(''), output })
    expect(value).toBe('Anon')
    expect(output.lines).toEqual(['Name? [Anon]'])
  })

  it('shows a placeholder hint when no default is given', () => {
    const output = new BufferedOutput()
    const value = text({
      label: 'Name?',
      placeholder: 'e.g. Taylor',
      input: scripted('Jess'),
      output,
    })
    expect(value).toBe('Jess')
    expect(output.lines).toEqual(['Name? (e.g. Taylor)'])
  })

  it('re-prompts a required blank then accepts the next value', () => {
    const output = new BufferedOutput()
    const value = text({ label: 'Name?', required: true, input: scripted('', 'Sam'), output })
    expect(value).toBe('Sam')
    expect(output.lines).toEqual(['Name?', 'A value is required.', 'Name?'])
  })

  it('re-prompts on validation failure then accepts a valid value', () => {
    const output = new BufferedOutput()
    const value = text({
      label: 'Code?',
      validate: minLength3,
      input: scripted('ab', 'abcd'),
      output,
    })
    expect(value).toBe('abcd')
    expect(output.lines).toEqual(['Code?', 'Too short.', 'Code?'])
  })

  it('throws when a required prompt is exhausted with no value', () => {
    const output = new BufferedOutput()
    expect(() => text({ label: 'Name?', required: true, input: scripted(), output })).toThrow(
      /input exhausted/,
    )
  })
})

describe('prompts - password()', () => {
  it('reads a value through the input seam', () => {
    const output = new BufferedOutput()
    const value = password({ label: 'Password?', input: scripted('hunter2'), output })
    expect(value).toBe('hunter2')
    expect(output.lines).toEqual(['Password?'])
  })

  it('re-prompts on validation failure then accepts', () => {
    const output = new BufferedOutput()
    const value = password({
      label: 'Password?',
      validate: minLength4,
      input: scripted('abc', 'abcd'),
      output,
    })
    expect(value).toBe('abcd')
    expect(output.lines).toEqual(['Password?', 'Weak.', 'Password?'])
  })
})

describe('prompts - confirm()', () => {
  it('parses yes-like answers as true and renders the hint', () => {
    const output = new BufferedOutput()
    expect(confirm({ label: 'Proceed?', input: scripted('yes'), output })).toBe(true)
    expect(output.lines).toEqual(['Proceed? (Yes/No) [No]'])
    expect(confirm({ label: 'Proceed?', input: scripted('y') })).toBe(true)
  })

  it('returns the default for a blank or unrecognised answer', () => {
    expect(confirm({ label: '?', default: true, input: scripted('') })).toBe(true)
    expect(confirm({ label: '?', default: false, input: scripted('maybe') })).toBe(false)
  })

  it('honours custom yes/no labels in the hint', () => {
    const output = new BufferedOutput()
    confirm({
      label: 'Delete?',
      yes: 'Sure',
      no: 'Nope',
      default: true,
      input: scripted('n'),
      output,
    })
    expect(output.lines).toEqual(['Delete? (Sure/Nope) [Sure]'])
  })
})

describe('prompts - select()', () => {
  it('lists numbered options and returns the chosen value by value', () => {
    const output = new BufferedOutput()
    const value = select({
      label: 'Colour?',
      options: ['red', 'green', 'blue'],
      input: scripted('green'),
      output,
    })
    expect(value).toBe('green')
    expect(output.lines).toEqual(['Colour?', '  [0] red', '  [1] green', '  [2] blue'])
  })

  it('selects by zero-based index', () => {
    const value = select({ label: 'Pick', options: ['a', 'b', 'c'], input: scripted('2') })
    expect(value).toBe('c')
  })

  it('uses a value → label map and returns the value (not the label)', () => {
    const output = new BufferedOutput()
    const value = select({
      label: 'Env?',
      options: { prod: 'Production', dev: 'Development' },
      input: scripted('1'),
      output,
    })
    expect(value).toBe('dev')
    expect(output.lines).toEqual(['Env?', '  [0] Production', '  [1] Development'])
  })

  it('falls back to the default (or first option) on a blank answer', () => {
    expect(select({ label: 'Pick', options: ['a', 'b'], default: 'b', input: scripted('') })).toBe(
      'b',
    )
    expect(select({ label: 'Pick', options: ['a', 'b'], input: scripted('') })).toBe('a')
  })

  it('throws when there are no options', () => {
    expect(() => select({ label: 'Pick', options: [], input: scripted('0') })).toThrow(
      /at least one option/,
    )
  })
})

describe('prompts - multiselect()', () => {
  it('returns values chosen by comma/space-separated indices, in option order', () => {
    const output = new BufferedOutput()
    const value = multiselect({
      label: 'Pick some',
      options: ['a', 'b', 'c', 'd'],
      input: scripted('2, 0'),
      output,
    })
    expect(value).toEqual(['a', 'c'])
    expect(output.lines).toEqual(['Pick some', '  [0] a', '  [1] b', '  [2] c', '  [3] d'])
  })

  it('returns values chosen by value and de-duplicates', () => {
    const value = multiselect({ label: 'Pick', options: ['a', 'b', 'c'], input: scripted('b b c') })
    expect(value).toEqual(['b', 'c'])
  })

  it('applies the default selection on a blank answer', () => {
    const value = multiselect({
      label: 'Pick',
      options: ['a', 'b'],
      default: ['b'],
      input: scripted(''),
    })
    expect(value).toEqual(['b'])
  })

  it('re-prompts a required empty selection then accepts', () => {
    const output = new BufferedOutput()
    const value = multiselect({
      label: 'Pick',
      options: ['a', 'b'],
      required: true,
      input: scripted('', '1'),
      output,
    })
    expect(value).toEqual(['b'])
    expect(output.lines).toContain('At least one option is required.')
  })
})

describe('prompts - suggest()', () => {
  it('shows non-binding suggestions and returns the typed value', () => {
    const output = new BufferedOutput()
    const value = suggest({
      label: 'Name?',
      options: ['Dawn', 'Dwight'],
      input: scripted('Dawn'),
      output,
    })
    expect(value).toBe('Dawn')
    expect(output.lines).toEqual(['  (suggestions: Dawn, Dwight)', 'Name?'])
  })

  it('accepts a value outside the suggestion list (no enforcement)', () => {
    const value = suggest({ label: 'Name?', options: ['Dawn'], input: scripted('Zelda') })
    expect(value).toBe('Zelda')
  })
})

describe('prompts - search()', () => {
  it('queries, lists filtered matches, and returns the picked value', () => {
    const output = new BufferedOutput()
    const fruits = ['apple', 'apricot', 'banana']
    const value = search({
      label: 'Fruit?',
      options: (query) => fruits.filter((fruit) => fruit.startsWith(query)),
      input: scripted('ap', '1'),
      output,
    })
    expect(value).toBe('apricot')
    expect(output.lines).toEqual(['Fruit? (type to search)', '  [0] apple', '  [1] apricot'])
  })

  it('returns an empty string and notes no matches when the filter is empty', () => {
    const output = new BufferedOutput()
    const value = search({ label: 'Fruit?', options: () => [], input: scripted('zzz'), output })
    expect(value).toBe('')
    expect(output.lines).toContain('  (no matches)')
  })
})

describe('prompts - spin()', () => {
  it('runs the callback and returns its result while emitting start/done lines', async () => {
    const output = new BufferedOutput()
    const result = await spinWith(output, () => 42, 'Crunching')
    expect(result).toBe(42)
    expect(output.lines).toEqual(['⠋ Crunching', '✔ Crunching'])
  })

  it('awaits an async callback result', async () => {
    const output = new BufferedOutput()
    const result = await spinWith(output, async () => 'done', 'Async')
    expect(result).toBe('done')
    expect(output.lines).toContain('✔ Async')
  })

  it('default spin() returns the callback result without an explicit output', async () => {
    await expect(spin(() => 'ok')).resolves.toBe('ok')
  })
})

describe('prompts - progress()', () => {
  it('iterates steps with a callback, returning mapped results', () => {
    const output = new BufferedOutput()
    const results = progress({
      label: 'Importing',
      steps: [1, 2, 3],
      callback: (n) => n * 2,
      output,
    })
    expect(results).toEqual([2, 4, 6])
    expect(output.lines[0]).toBe('Importing')
    // A ProgressBar line is emitted for start + each advance + finish.
    expect(output.lines.length).toBeGreaterThan(3)
  })

  it('renders a track and returns an empty array when no callback is given', () => {
    const output = new BufferedOutput()
    const results = progress({ label: 'Working', steps: ['a', 'b'], output })
    expect(results).toEqual([])
    expect(output.lines[0]).toBe('Working')
  })
})

describe('prompts - note family', () => {
  it('note() writes a plain line by default and a banner when typed', () => {
    const output = new BufferedOutput()
    noteWith(output, 'Plain')
    noteWith(output, 'Welcome', 'intro')
    expect(output.lines).toEqual(['Plain', '┌ Welcome'])
  })

  it('info/warning/error write their message through the matching channel', () => {
    const output = new BufferedOutput()
    info('An info', output)
    warning('A warning', output)
    error('An error', output)
    expect(output.lines).toEqual(['An info', 'A warning', 'An error'])
  })

  it('alert/intro/outro decorate the message', () => {
    const output = new BufferedOutput()
    alert('Heads up', output)
    intro('Start', output)
    outro('End', output)
    expect(output.lines).toEqual(['*** Heads up ***', '┌ Start', '└ End'])
  })

  it('default note() helpers run without an explicit output', () => {
    expect(() => {
      note('quiet')
    }).not.toThrow()
  })
})

describe('prompts - textarea()', () => {
  it('collects lines until a lone "." sentinel and joins them with newlines', () => {
    const output = new BufferedOutput()
    const value = textarea('Bio?', { input: scripted('line one', 'line two', '.'), output })
    expect(value).toBe('line one\nline two')
    expect(output.lines).toEqual([
      'Bio?',
      '  (finish with a line containing only "." or end of input)',
    ])
  })

  it('also finishes at end of input (the Ctrl-D convention) without a sentinel', () => {
    const value = textarea('Notes?', { input: scripted('a', 'b'), output: new BufferedOutput() })
    expect(value).toBe('a\nb')
  })

  it('applies the default on a blank block and shows the default hint', () => {
    const output = new BufferedOutput()
    const value = textarea('Bio?', { default: 'N/A', input: scripted('.'), output })
    expect(value).toBe('N/A')
    expect(output.lines[0]).toBe('Bio? [N/A]')
  })

  it('returns an empty string for a blank optional block', () => {
    const value = textarea('Bio?', { input: scripted('.'), output: new BufferedOutput() })
    expect(value).toBe('')
  })

  it('re-prompts a required blank block then accepts the next one', () => {
    const output = new BufferedOutput()
    const value = textarea('Bio?', { required: true, input: scripted('.', 'text', '.'), output })
    expect(value).toBe('text')
    expect(output.lines).toContain('A value is required.')
  })

  it('throws when a required block never arrives and input is exhausted', () => {
    expect(() =>
      textarea('Bio?', { required: true, input: scripted(), output: new BufferedOutput() }),
    ).toThrow(/received no value/)
  })

  it('re-prompts on validation failure against the joined value, then accepts', () => {
    const output = new BufferedOutput()
    const value = textarea('Code?', {
      validate: minLength3,
      input: scripted('x', '.', 'long enough', '.'),
      output,
    })
    expect(value).toBe('long enough')
    expect(output.lines).toContain('Too short.')
  })

  it('throws when validation keeps failing and input is exhausted', () => {
    expect(() =>
      textarea('Code?', {
        validate: minLength4,
        input: scripted('x'),
        output: new BufferedOutput(),
      }),
    ).toThrow(/failed validation/)
  })
})

describe('prompts - pause()', () => {
  it('writes the default message and returns true once enter is pressed', () => {
    const output = new BufferedOutput()
    expect(pause(undefined, { input: scripted(''), output })).toBe(true)
    expect(output.lines).toEqual(['Press enter to continue...'])
  })

  it('writes a custom message', () => {
    const output = new BufferedOutput()
    expect(pause('Hit enter when ready', { input: scripted(''), output })).toBe(true)
    expect(output.lines).toEqual(['Hit enter when ready'])
  })

  it('returns false when the input is already exhausted', () => {
    expect(pause(undefined, { input: scripted(), output: new BufferedOutput() })).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'

import { Command } from './command'
import { ArrayInput } from './input'
import { BufferedOutput } from './output'

/** A sample command exercising the full input + output surface. */
class GreetCommand extends Command {
  static override signature = 'greet {name} {--shout}'
  static override description = 'Greet someone'

  override handle(): number {
    const name = this.argument('name')
    const greeting = `Hello, ${String(name)}`
    this.line(this.option('shout') ? `${greeting}!`.toUpperCase() : greeting)
    return 0
  }
}

/** A command that returns no exit code, so it should default to 0 via the Kernel contract. */
class VoidCommand extends Command {
  static override signature = 'noop'
  static override description = ''

  override handle(): void {
    this.info('done')
  }
}

/** Bind a bare {@link VoidCommand} to the given output and interactive input - the prompt-test rig. */
const bound = (out: BufferedOutput, input: ArrayInput): VoidCommand =>
  new VoidCommand().bind({ arguments: {}, options: {} }, out, input)

describe('Command - input accessors', () => {
  it('argument() reads a single bound argument', () => {
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'taylor' }, options: {} },
      new BufferedOutput(),
    )
    expect(cmd.argument('name')).toBe('taylor')
  })

  it('argument() returns undefined for an unbound argument', () => {
    const cmd = new GreetCommand().bind({ arguments: {}, options: {} }, new BufferedOutput())
    expect(cmd.argument('missing')).toBeUndefined()
  })

  it('arguments() returns the whole bound argument map', () => {
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'a', extra: ['b', 'c'] }, options: {} },
      new BufferedOutput(),
    )
    expect(cmd.arguments()).toEqual({ name: 'a', extra: ['b', 'c'] })
  })

  it('option() reads a single bound option', () => {
    const cmd = new GreetCommand().bind(
      { arguments: {}, options: { shout: true } },
      new BufferedOutput(),
    )
    expect(cmd.option('shout')).toBe(true)
  })

  it('options() returns the whole bound option map', () => {
    const cmd = new GreetCommand().bind(
      { arguments: {}, options: { shout: false, times: '3' } },
      new BufferedOutput(),
    )
    expect(cmd.options()).toEqual({ shout: false, times: '3' })
  })
})

describe('Command - output delegation', () => {
  it('delegates line/info/comment/warn/error to the injected Output', () => {
    const out = new BufferedOutput()
    const cmd = new VoidCommand().bind({ arguments: {}, options: {} }, out)
    cmd.line('l')
    cmd.info('i')
    cmd.comment('c')
    cmd.warn('w')
    cmd.error('e')
    expect(out.lines).toEqual(['l', 'i', 'c', 'w', 'e'])
  })
})

describe('Command - table()', () => {
  it('delegates table rendering to the injected Output', () => {
    const out = new BufferedOutput()
    const cmd = new VoidCommand().bind({ arguments: {}, options: {} }, out)
    cmd.table(['A'], [['1']])
    expect(out.lines).toEqual(['+---+', '| A |', '+---+', '| 1 |', '+---+'])
  })
})

describe('Command - ask()', () => {
  it('writes the prompt and returns the answer read from input', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput(['Taylor']))
    expect(cmd.ask('Your name?')).toBe('Taylor')
    expect(out.lines).toEqual(['Your name?'])
  })

  it('appends the default hint to the prompt and falls back when answered blank', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput(['']))
    expect(cmd.ask('Your name?', 'Anonymous')).toBe('Anonymous')
    expect(out.lines).toEqual(['Your name? [Anonymous]'])
  })

  it('falls back to the default when input is exhausted', () => {
    const cmd = bound(new BufferedOutput(), new ArrayInput([]))
    expect(cmd.ask('Your name?', 'Anonymous')).toBe('Anonymous')
  })

  it('returns undefined with no default when answered blank', () => {
    const cmd = bound(new BufferedOutput(), new ArrayInput(['']))
    expect(cmd.ask('Your name?')).toBeUndefined()
  })
})

describe('Command - secret()', () => {
  it('reads a value without echoing a default hint', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput(['hunter2']))
    expect(cmd.secret('Password?')).toBe('hunter2')
    expect(out.lines).toEqual(['Password?'])
  })

  it('returns undefined when answered blank or exhausted', () => {
    expect(bound(new BufferedOutput(), new ArrayInput([''])).secret('Password?')).toBeUndefined()
    expect(bound(new BufferedOutput(), new ArrayInput([])).secret('Password?')).toBeUndefined()
  })
})

describe('Command - confirm()', () => {
  it('writes a yes/no prompt with the default shown', () => {
    const out = new BufferedOutput()
    bound(out, new ArrayInput(['yes'])).confirm('Proceed?')
    expect(out.lines).toEqual(['Proceed? (yes/no) [no]'])
  })

  it('treats y/yes/1/true (any case) as true', () => {
    for (const answer of ['y', 'yes', 'YES', '1', 'true', 'True']) {
      const cmd = bound(new BufferedOutput(), new ArrayInput([answer]))
      expect(cmd.confirm('Proceed?')).toBe(true)
    }
  })

  it('treats n/no/0/false as false', () => {
    for (const answer of ['n', 'no', '0', 'false']) {
      const cmd = bound(new BufferedOutput(), new ArrayInput([answer]))
      expect(cmd.confirm('Proceed?', true)).toBe(false)
    }
  })

  it('returns the default for a blank, unrecognised, or exhausted answer', () => {
    expect(bound(new BufferedOutput(), new ArrayInput([''])).confirm('?', true)).toBe(true)
    expect(bound(new BufferedOutput(), new ArrayInput(['maybe'])).confirm('?', true)).toBe(true)
    expect(bound(new BufferedOutput(), new ArrayInput([])).confirm('?')).toBe(false)
  })

  it('shows [yes] in the prompt when the default is true', () => {
    const out = new BufferedOutput()
    bound(out, new ArrayInput(['no'])).confirm('Proceed?', true)
    expect(out.lines).toEqual(['Proceed? (yes/no) [yes]'])
  })
})

describe('Command - choice()', () => {
  it('lists the indexed options and returns the chosen text', () => {
    const out = new BufferedOutput()
    const cmd = bound(out, new ArrayInput(['green']))
    expect(cmd.choice('Pick a colour', ['red', 'green', 'blue'])).toBe('green')
    expect(out.lines).toEqual(['Pick a colour', '  [0] red', '  [1] green', '  [2] blue'])
  })

  it('accepts a zero-based index as the answer', () => {
    const cmd = bound(new BufferedOutput(), new ArrayInput(['2']))
    expect(cmd.choice('Pick', ['red', 'green', 'blue'])).toBe('blue')
  })

  it('falls back to the explicit default for a blank answer', () => {
    const cmd = bound(new BufferedOutput(), new ArrayInput(['']))
    expect(cmd.choice('Pick', ['red', 'green'], 'green')).toBe('green')
  })

  it('falls back to the first option when no default is given', () => {
    const cmd = bound(new BufferedOutput(), new ArrayInput([]))
    expect(cmd.choice('Pick', ['red', 'green'])).toBe('red')
  })

  it('falls back when the answer matches no option or index', () => {
    const cmd = bound(new BufferedOutput(), new ArrayInput(['purple']))
    expect(cmd.choice('Pick', ['red', 'green'], 'green')).toBe('green')
    const byBadIndex = bound(new BufferedOutput(), new ArrayInput(['9']))
    expect(byBadIndex.choice('Pick', ['red', 'green'])).toBe('red')
  })
})

describe('Command - handle()', () => {
  it('writes its greeting and returns an exit code', () => {
    const out = new BufferedOutput()
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'taylor' }, options: { shout: false } },
      out,
    )
    const code = cmd.handle()
    expect(code).toBe(0)
    expect(out.lines).toEqual(['Hello, taylor'])
  })

  it('observes its bound options', () => {
    const out = new BufferedOutput()
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'taylor' }, options: { shout: true } },
      out,
    )
    cmd.handle()
    expect(out.lines).toEqual(['HELLO, TAYLOR!'])
  })

  it('exposes the static signature and description', () => {
    expect(GreetCommand.signature).toBe('greet {name} {--shout}')
    expect(GreetCommand.description).toBe('Greet someone')
  })
})

describe('Command - hasArgument()', () => {
  it('is true for a bound argument and false for an unbound one', () => {
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'taylor' }, options: {} },
      new BufferedOutput(),
    )
    expect(cmd.hasArgument('name')).toBe(true)
    expect(cmd.hasArgument('missing')).toBe(false)
  })

  it('is true even when the bound value is an empty string', () => {
    const cmd = new GreetCommand().bind(
      { arguments: { name: '' }, options: {} },
      new BufferedOutput(),
    )
    expect(cmd.hasArgument('name')).toBe(true)
  })
})

describe('Command - question()', () => {
  it('writes the message through the output as a styled line', () => {
    const out = new BufferedOutput()
    const cmd = new VoidCommand().bind({ arguments: {}, options: {} }, out)
    cmd.question('Continue?')
    expect(out.lines).toEqual(['Continue?'])
  })
})

describe('Command - alert()', () => {
  it('renders the prompt-suite alert banner through the command output', () => {
    const out = new BufferedOutput()
    const cmd = new VoidCommand().bind({ arguments: {}, options: {} }, out)
    cmd.alert('Heads up')
    expect(out.lines).toEqual(['*** Heads up ***'])
  })
})

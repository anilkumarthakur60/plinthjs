import { describe, expect, it } from 'vitest'
import { Command } from './command'
import { BufferedOutput } from './output'

/** A sample command exercising the full input + output surface. */
class GreetCommand extends Command {
  static override signature = 'greet {name} {--shout}'
  static override description = 'Greet someone'

  override handle(): number {
    const name = this.argument('name')
    const greeting = `Hello, ${name}`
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

describe('Command — input accessors', () => {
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

describe('Command — output delegation', () => {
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

describe('Command — handle()', () => {
  it('writes its greeting and returns an exit code', async () => {
    const out = new BufferedOutput()
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'taylor' }, options: { shout: false } },
      out,
    )
    const code = await cmd.handle()
    expect(code).toBe(0)
    expect(out.lines).toEqual(['Hello, taylor'])
  })

  it('observes its bound options', async () => {
    const out = new BufferedOutput()
    const cmd = new GreetCommand().bind(
      { arguments: { name: 'taylor' }, options: { shout: true } },
      out,
    )
    await cmd.handle()
    expect(out.lines).toEqual(['HELLO, TAYLOR!'])
  })

  it('exposes the static signature and description', () => {
    expect(GreetCommand.signature).toBe('greet {name} {--shout}')
    expect(GreetCommand.description).toBe('Greet someone')
  })
})

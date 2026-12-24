import { describe, expect, it } from 'vitest'

import { Command } from './command'
import { ArrayInput } from './input'
import { createKernel, Kernel } from './kernel'
import { BufferedOutput } from './output'

/** A sample command used across the kernel tests. */
class MailSendCommand extends Command {
  static override signature = 'mail:send {user} {--queue} {--times=1}'
  static override description = 'Send a mail to the given user'

  override handle(): number {
    const user = this.argument('user')
    const times = Number(this.option('times'))
    const suffix = this.option('queue') ? ' (queued)' : ''
    for (let i = 0; i < times; i++) {
      this.info(`Sending mail to ${String(user)}${suffix}`)
    }
    return 0
  }
}

/** A command that fails by returning a non-zero exit code. */
class FailCommand extends Command {
  static override signature = 'fail'
  static override description = 'Always fails'

  override handle(): number {
    this.error('boom')
    return 2
  }
}

/** A command whose handler resolves asynchronously. */
class AsyncCommand extends Command {
  static override signature = 'async:work'
  static override description = 'Does async work'

  override async handle(): Promise<number> {
    await Promise.resolve()
    this.line('worked')
    return 0
  }
}

/** A command that returns void, exercising the default-0 exit code path. */
class VoidCommand extends Command {
  static override signature = 'void'
  static override description = ''

  override handle(): void {
    this.line('ran')
  }
}

/** An interactive command that asks a question, used to exercise input threading. */
class InteractiveCommand extends Command {
  static override signature = 'interactive'
  static override description = 'Prompts for input'

  override handle(): number {
    const name = this.ask('Your name?', 'Anonymous')
    this.line(`Hello, ${String(name)}`)
    return 0
  }
}

describe('Kernel - registration', () => {
  it('registers a command and reports it as known', () => {
    const kernel = new Kernel()
    kernel.register(MailSendCommand)
    expect(kernel.has('mail:send')).toBe(true)
  })

  it('ships with the built-in list command pre-registered', () => {
    expect(new Kernel().has('list')).toBe(true)
  })

  it('createKernel pre-registers a batch of commands', () => {
    const kernel = createKernel([MailSendCommand, FailCommand])
    expect(kernel.has('mail:send')).toBe(true)
    expect(kernel.has('fail')).toBe(true)
  })

  it('names() lists registered command names', () => {
    const kernel = createKernel([MailSendCommand])
    expect(kernel.names()).toContain('mail:send')
    expect(kernel.names()).toContain('list')
  })
})

describe('Kernel - call()', () => {
  it('parses argv, runs the command, and captures its output', async () => {
    const kernel = createKernel([MailSendCommand])
    const out = new BufferedOutput()
    const code = await kernel.call('mail:send', ['taylor', '--queue', '--times=2'], out)
    expect(code).toBe(0)
    expect(out.lines).toEqual([
      'Sending mail to taylor (queued)',
      'Sending mail to taylor (queued)',
    ])
  })

  it('applies option defaults when not supplied', async () => {
    const kernel = createKernel([MailSendCommand])
    const out = new BufferedOutput()
    await kernel.call('mail:send', ['taylor'], out)
    expect(out.lines).toEqual(['Sending mail to taylor'])
  })

  it('returns a non-zero exit code from a failing command', async () => {
    const kernel = createKernel([FailCommand])
    const out = new BufferedOutput()
    expect(await kernel.call('fail', [], out)).toBe(2)
    expect(out.lines).toEqual(['boom'])
  })

  it('awaits an async handler', async () => {
    const kernel = createKernel([AsyncCommand])
    const out = new BufferedOutput()
    expect(await kernel.call('async:work', [], out)).toBe(0)
    expect(out.lines).toEqual(['worked'])
  })

  it('treats a void return as exit code 0', async () => {
    const kernel = createKernel([VoidCommand])
    const out = new BufferedOutput()
    expect(await kernel.call('void', [], out)).toBe(0)
    expect(out.lines).toEqual(['ran'])
  })

  it('defaults argv to an empty list', async () => {
    const kernel = createKernel([VoidCommand])
    const out = new BufferedOutput()
    expect(await kernel.call('void', undefined, out)).toBe(0)
    expect(out.lines).toEqual(['ran'])
  })

  it('throws a clear error for an unknown command', async () => {
    const kernel = new Kernel()
    await expect(kernel.call('nope', [], new BufferedOutput())).rejects.toThrow(
      /Command "nope" is not defined/,
    )
  })

  it('propagates a binding error for a missing required argument', async () => {
    const kernel = createKernel([MailSendCommand])
    await expect(kernel.call('mail:send', [], new BufferedOutput())).rejects.toThrow(
      /missing: "user"/,
    )
  })

  it('gives each call a fresh command instance', async () => {
    const kernel = createKernel([MailSendCommand])
    const a = new BufferedOutput()
    const b = new BufferedOutput()
    await kernel.call('mail:send', ['alice'], a)
    await kernel.call('mail:send', ['bob'], b)
    expect(a.lines).toEqual(['Sending mail to alice'])
    expect(b.lines).toEqual(['Sending mail to bob'])
  })
})

describe('Kernel - run()', () => {
  it('uses the first token as the command name and the rest as argv', async () => {
    const kernel = createKernel([MailSendCommand])
    const out = new BufferedOutput()
    const code = await kernel.run(['mail:send', 'taylor'], out)
    expect(code).toBe(0)
    expect(out.lines).toEqual(['Sending mail to taylor'])
  })

  it('runs the built-in list command when given no tokens', async () => {
    const kernel = createKernel([MailSendCommand])
    const out = new BufferedOutput()
    await kernel.run([], out)
    expect(out.lines[0]).toBe('Available commands:')
    expect(out.toString()).toContain('mail:send')
  })

  it('prints a hint for an unknown command name', async () => {
    const out = new BufferedOutput()
    expect(await new Kernel().run(['lst'], out)).toBe(1)
    expect(out.lines.join('\n')).toContain('There is no command named "lst".')
    expect(out.lines.join('\n')).toContain('Did you mean list?')
  })
})

describe('Kernel - interactive input', () => {
  it('threads an injected input through call() to the command prompts', async () => {
    const kernel = createKernel([InteractiveCommand])
    const out = new BufferedOutput()
    const code = await kernel.call('interactive', [], out, new ArrayInput(['Taylor']))
    expect(code).toBe(0)
    expect(out.lines).toEqual(['Your name? [Anonymous]', 'Hello, Taylor'])
  })

  it('threads an injected input through run() to the command prompts', async () => {
    const kernel = createKernel([InteractiveCommand])
    const out = new BufferedOutput()
    await kernel.run(['interactive'], out, new ArrayInput(['Bob']))
    expect(out.lines).toEqual(['Your name? [Anonymous]', 'Hello, Bob'])
  })

  it('falls back to prompt defaults when no input is wired', async () => {
    const kernel = createKernel([InteractiveCommand])
    const out = new BufferedOutput()
    await kernel.call('interactive', [], out)
    expect(out.lines).toEqual(['Your name? [Anonymous]', 'Hello, Anonymous'])
  })
})

describe('Kernel - list command', () => {
  it('lists every registered command with its description', async () => {
    const kernel = createKernel([MailSendCommand, FailCommand])
    const out = new BufferedOutput()
    await kernel.call('list', [], out)
    const text = out.toString()
    expect(text).toContain('Available commands:')
    expect(text).toContain('mail:send')
    expect(text).toContain('Send a mail to the given user')
    expect(text).toContain('fail')
    expect(text).toContain('Always fails')
  })

  it('includes itself in the listing', async () => {
    const kernel = new Kernel()
    const out = new BufferedOutput()
    await kernel.call('list', [], out)
    expect(out.toString()).toContain('list')
    expect(out.toString()).toContain('List the registered commands')
  })

  it('omits the trailing description gap for a command without a description', async () => {
    const kernel = createKernel([VoidCommand])
    const out = new BufferedOutput()
    await kernel.call('list', [], out)
    expect(out.lines.some((l) => l.trim() === 'void')).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'

import { Command } from './command'
import { ArrayInput } from './input'
import { createKernel } from './kernel'
import { BufferedOutput } from './output'

/** A leaf command that prints a fixed line and returns a distinctive exit code. */
class ChildCommand extends Command {
  static override signature = 'child {name}'
  static override description = ''

  override handle(): number {
    this.info(`child: ${String(this.argument('name'))}`)
    return 7
  }
}

/** A parent command that calls {@link ChildCommand} and reports the returned code. */
class ParentCommand extends Command {
  static override signature = 'parent'
  static override description = ''

  override async handle(): Promise<number> {
    this.line('parent: before')
    const code = await this.call('child', ['alice'])
    this.line(`parent: child returned ${String(code)}`)
    return 0
  }
}

/** A parent that calls the child silently, swallowing its output. */
class SilentParentCommand extends Command {
  static override signature = 'silent-parent'
  static override description = ''

  override async handle(): Promise<number> {
    this.line('silent: before')
    const code = await this.callSilently('child', ['bob'])
    this.line(`silent: child returned ${String(code)}`)
    return 0
  }
}

/** A child that prompts, used to prove call() shares the parent's interactive input. */
class AskingChildCommand extends Command {
  static override signature = 'asking-child'
  static override description = ''

  override handle(): number {
    this.info(`hello ${String(this.ask('Name?', 'nobody'))}`)
    return 0
  }
}

/** A parent that delegates to the prompting child without supplying any input itself. */
class AskingParentCommand extends Command {
  static override signature = 'asking-parent'
  static override description = ''

  override handle(): Promise<number> {
    return this.call('asking-child')
  }
}

describe('Command.call()', () => {
  it('runs another registered command inline through the kernel', async () => {
    const kernel = createKernel([ParentCommand, ChildCommand])
    const out = new BufferedOutput()
    const code = await kernel.call('parent', [], out)
    expect(code).toBe(0)
    expect(out.lines).toEqual(['parent: before', 'child: alice', 'parent: child returned 7'])
  })

  it('shares the parent command interactive input with the callee', async () => {
    const kernel = createKernel([AskingParentCommand, AskingChildCommand])
    const out = new BufferedOutput()
    await kernel.call('asking-parent', [], out, new ArrayInput(['Carol']))
    expect(out.lines).toContain('hello Carol')
  })

  it('throws when the command was never dispatched through a kernel', async () => {
    const orphan = new ParentCommand().bind({ arguments: {}, options: {} }, new BufferedOutput())
    await expect(orphan.call('child', ['x'])).rejects.toThrow(/not attached to a Kernel/)
  })
})

describe('Command.callSilently()', () => {
  it('runs the callee but discards its output', async () => {
    const kernel = createKernel([SilentParentCommand, ChildCommand])
    const out = new BufferedOutput()
    const code = await kernel.call('silent-parent', [], out)
    expect(code).toBe(0)
    expect(out.lines).toEqual(['silent: before', 'silent: child returned 7'])
    expect(out.toString()).not.toContain('child: bob')
  })

  it('still returns the callee exit code', async () => {
    const kernel = createKernel([SilentParentCommand, ChildCommand])
    const out = new BufferedOutput()
    await kernel.call('silent-parent', [], out)
    expect(out.lines.at(-1)).toBe('silent: child returned 7')
  })
})

import { describe, expect, it } from 'vitest'

import {
  ArrayInput,
  BufferedOutput,
  Command,
  consoleKernel,
  GeneratorCommand,
  InMemoryFilesystem,
  Input,
  Kernel,
  MakeClassCommand,
  NodeFilesystem,
  parseInput,
  parseSignature,
  renderStub,
  VERSION,
} from '.'

/** A command defined against the public barrel surface. */
class PingCommand extends Command {
  static override signature = 'ping {host}'
  static override description = 'Ping a host'

  override handle(): number {
    this.info(`pong ${String(this.argument('host'))}`)
    return 0
  }
}

describe('@plinthjs/console barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
  })

  it('re-exports parseSignature/parseInput', () => {
    const parsed = parseSignature('ping {host}')
    const input = parseInput(['example.com'], parsed)
    expect(input.arguments).toEqual({ host: 'example.com' })
  })

  it('consoleKernel returns a Kernel with the list command', () => {
    const kernel = consoleKernel()
    expect(kernel).toBeInstanceOf(Kernel)
    expect(kernel.has('list')).toBe(true)
  })

  it('runs a command registered through the public API', async () => {
    const kernel = consoleKernel()
    kernel.register(PingCommand)
    const out = new BufferedOutput()
    const code = await kernel.call('ping', ['example.com'], out)
    expect(code).toBe(0)
    expect(out.lines).toEqual(['pong example.com'])
  })

  it('re-exports the Input seam and ArrayInput', () => {
    expect(new Input().readLine()).toBeUndefined()
    expect(new ArrayInput(['x']).readLine()).toBe('x')
  })

  it('re-exports the filesystem seam and its implementations', () => {
    expect(new NodeFilesystem()).toBeInstanceOf(NodeFilesystem)
    const fs = new InMemoryFilesystem()
    fs.write('a', 'b')
    expect(fs.get('a')).toBe('b')
  })

  it('re-exports renderStub', () => {
    expect(renderStub('{{ a }}', { a: '1' })).toBe('1')
  })

  it('re-exports GeneratorCommand and the MakeClassCommand example', () => {
    expect(MakeClassCommand.prototype).toBeInstanceOf(GeneratorCommand)
    const fs = new InMemoryFilesystem()
    void new MakeClassCommand()
      .usingFilesystem(fs)
      .bind({ arguments: { name: 'thing' }, options: { force: false } }, new BufferedOutput())
      .handle()
    expect(fs.get('src/Thing.ts')).toBe('export class Thing {\n  //\n}\n')
  })
})

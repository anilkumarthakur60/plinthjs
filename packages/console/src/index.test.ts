import { describe, expect, it } from 'vitest'

import {
  BufferedOutput,
  Command,
  consoleKernel,
  Kernel,
  parseInput,
  parseSignature,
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

describe('@mason/console barrel', () => {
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
})

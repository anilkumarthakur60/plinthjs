import { describe, expect, it } from 'vitest'
import { Bus, bus, VERSION } from './index'

class Greet {
  constructor(public readonly who: string) {}
}

describe('@mason/bus barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toBe('0.1.0')
  })

  it('bus() returns a usable Bus instance', async () => {
    const dispatcher = bus()
    expect(dispatcher).toBeInstanceOf(Bus)
    dispatcher.register(Greet, (command) => `hi ${command.who}`)
    expect(await dispatcher.dispatch(new Greet('ada'))).toBe('hi ada')
  })

  it('re-exports the Bus class', () => {
    expect(new Bus()).toBeInstanceOf(Bus)
  })
})

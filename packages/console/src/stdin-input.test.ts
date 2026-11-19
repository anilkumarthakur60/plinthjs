import { describe, expect, it } from 'vitest'

import { StdinInput } from './stdin-input'

function fakeRead(text: string, chunk = 4): (buffer: Uint8Array) => number {
  const bytes = new TextEncoder().encode(text)
  let offset = 0
  return (buffer) => {
    const n = Math.min(chunk, bytes.length - offset, buffer.length)
    buffer.set(bytes.subarray(offset, offset + n))
    offset += n
    return n
  }
}

describe('StdinInput', () => {
  it('reads lines across chunk boundaries and strips CRLF', () => {
    const input = new StdinInput({ isTTY: true, read: fakeRead('alpha\r\nbeta\ngamma') })
    expect(input.readLine()).toBe('alpha')
    expect(input.readLine()).toBe('beta')
    expect(input.readLine()).toBe('gamma')
    expect(input.readLine()).toBeUndefined()
  })

  it('never reads when stdin is not a TTY, so prompts use defaults', () => {
    let reads = 0
    const input = new StdinInput({
      isTTY: false,
      read: () => {
        reads++
        return 0
      },
    })
    expect(input.readLine()).toBeUndefined()
    expect(reads).toBe(0)
  })

  it('reads piped input only when asked', () => {
    const input = new StdinInput({ isTTY: false, readPiped: true, read: fakeRead('yes\n') })
    expect(input.readLine()).toBe('yes')
  })

  it('hides secret input in raw mode and handles backspace', () => {
    const modes: boolean[] = []
    const out: string[] = []
    const input = new StdinInput({
      isTTY: true,
      read: fakeRead('abx\u007Fc\n'),
      setRawMode: (raw) => modes.push(raw),
      write: (t) => out.push(t),
    })
    expect(input.readSecret()).toBe('abc')
    expect(modes).toEqual([true, false])
    expect(out).toEqual(['\n'])
  })
})

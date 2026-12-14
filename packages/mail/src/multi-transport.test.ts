/* eslint-disable unicorn/no-await-expression-member */
import { describe, expect, it } from 'vitest'

import { AllTransportsFailedError, FailoverTransport, RoundRobinTransport } from './multi-transport'

import type { EmailMessage } from './mailable'
import type { SentMessage, Transport } from './transport'

const msg: EmailMessage = {
  from: { email: 'a@b.c' },
  to: [{ email: 'd@e.f' }],
  cc: [],
  bcc: [],
  replyTo: [],
  subject: 's',
  text: 't',
  html: null,
  attachments: [],
}
const ok = (id: string): Transport & { calls: number } => {
  const t = {
    calls: 0,
    send: async (m: EmailMessage): Promise<SentMessage> => {
      t.calls += 1
      return { id, message: m }
    },
  }
  return t
}
const failing = (message = 'down'): Transport & { calls: number } => {
  const t = {
    calls: 0,
    send: async (): Promise<SentMessage> => {
      t.calls += 1
      throw new Error(message)
    },
  }
  return t
}

describe('FailoverTransport', () => {
  it('uses the first transport that works and skips a failed one for retryAfter seconds', async () => {
    let now = 0
    const a = failing()
    const b = ok('b')
    const failures: number[] = []
    const t = new FailoverTransport([a, b], {
      retryAfter: 60,
      now: () => now,
      onFailure: (_e, i) => failures.push(i),
    })
    expect((await t.send(msg)).id).toBe('b')
    expect((await t.send(msg)).id).toBe('b')
    expect(a.calls).toBe(1) // skipped the second time
    expect(failures).toEqual([0])
    now = 61_000
    await t.send(msg)
    expect(a.calls).toBe(2) // tried again once the pause is over
  })

  it('throws AllTransportsFailedError listing what each threw, and still tries when all are paused', async () => {
    const a = failing('one')
    const b = failing('two')
    const t = new FailoverTransport([a, b], { now: () => 0 })
    const error = await t.send(msg).catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(AllTransportsFailedError)
    expect((error as AllTransportsFailedError).causes.map((c) => (c as Error).message)).toEqual([
      'one',
      'two',
    ])
    await t.send(msg).catch(() => {})
    expect(a.calls).toBe(2) // all paused: tried anyway rather than failing blind
  })

  it('throws a message that is invalid before any service straight away', async () => {
    const a = failing('A message needs at least one recipient.')
    const b = ok('b')
    await expect(new FailoverTransport([a, b]).send(msg)).rejects.toThrow(/recipient/)
    expect(b.calls).toBe(0)
  })

  it('needs at least one transport', () => {
    expect(() => new FailoverTransport([])).toThrow(/At least one/)
  })
})

describe('RoundRobinTransport', () => {
  it('rotates through the transports from the starting one', async () => {
    const [a, b, c] = [ok('a'), ok('b'), ok('c')]
    const t = new RoundRobinTransport([a, b, c], { start: 1 })
    expect(await Promise.all([1, 2, 3, 4].map(async () => (await t.send(msg)).id))).toEqual([
      'b',
      'c',
      'a',
      'b',
    ])
  })

  it('moves on from a failed transport and pauses it', async () => {
    const a = failing()
    const b = ok('b')
    const t = new RoundRobinTransport([a, b], { start: 0, now: () => 0 })
    expect((await t.send(msg)).id).toBe('b')
    expect((await t.send(msg)).id).toBe('b')
    expect((await t.send(msg)).id).toBe('b')
    expect(a.calls).toBe(1)
  })
})

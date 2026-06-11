import { describe, expect, it } from 'vitest'

import { EncryptedSessionStore } from './encrypted-store'
import { SessionManager } from './manager'
import { ArraySessionStore } from './store'

import type { SessionEncrypter } from './encrypted-store'

/** A controllable fake clock so garbage collection is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/**
 * A reversible fake encrypter: ciphertext is `enc:<base64(plaintext)>`. `decryptString` throws on
 * anything without the prefix, modelling the tamper detection a real AEAD encrypter provides.
 */
function fakeEncrypter(): SessionEncrypter {
  return {
    encryptString: (value) => `enc:${Buffer.from(value, 'utf8').toString('base64')}`,
    decryptString: (payload) => {
      if (!payload.startsWith('enc:')) throw new Error('The payload is invalid.')
      return Buffer.from(payload.slice(4), 'base64').toString('utf8')
    },
  }
}

describe('EncryptedSessionStore', () => {
  it('write then read round-trips the bag through encryption', async () => {
    const store = new EncryptedSessionStore(new ArraySessionStore(), fakeEncrypter())
    await store.write('id', { user: 7, name: 'ada' })
    expect(await store.read('id')).toEqual({ user: 7, name: 'ada' })
  })

  it('returns null for a missing id', async () => {
    const store = new EncryptedSessionStore(new ArraySessionStore(), fakeEncrypter())
    expect(await store.read('missing')).toBeNull()
  })

  it('the inner store only ever sees ciphertext, never the plaintext bag', async () => {
    const inner = new ArraySessionStore()
    const store = new EncryptedSessionStore(inner, fakeEncrypter())
    await store.write('id', { secret: 'hunter2' })

    const stored = await inner.read('id')
    expect(Object.keys(stored!)).toEqual(['payload'])
    const ciphertext = stored!['payload']
    expect(typeof ciphertext).toBe('string')
    expect(ciphertext as string).toMatch(/^enc:/)
    expect(ciphertext as string).not.toContain('hunter2')
    expect(JSON.stringify(stored)).not.toContain('secret')
  })

  it('a tampered payload reads as null (fresh session) instead of throwing', async () => {
    const inner = new ArraySessionStore()
    const store = new EncryptedSessionStore(inner, fakeEncrypter())
    await store.write('id', { user: 'ada' })

    const stored = await inner.read('id')
    await inner.write('id', { payload: `tampered${stored!['payload'] as string}` })

    await expect(store.read('id')).resolves.toBeNull()
  })

  it('decrypted-but-corrupt JSON and non-record payload shapes read as null', async () => {
    const inner = new ArraySessionStore()
    const encrypter = fakeEncrypter()
    const store = new EncryptedSessionStore(inner, encrypter)

    await inner.write('not-json', { payload: encrypter.encryptString('{ not json') })
    expect(await store.read('not-json')).toBeNull()

    await inner.write('not-record', { payload: encrypter.encryptString('[1,2,3]') })
    expect(await store.read('not-record')).toBeNull()

    await inner.write('no-payload', { something: 'else' })
    expect(await store.read('no-payload')).toBeNull()

    await inner.write('non-string', { payload: 42 })
    expect(await store.read('non-string')).toBeNull()
  })

  it('destroy delegates to the inner store', async () => {
    const inner = new ArraySessionStore()
    const store = new EncryptedSessionStore(inner, fakeEncrypter())
    await store.write('id', { v: 1 })
    await store.destroy('id')
    expect(await inner.read('id')).toBeNull()
    expect(await store.read('id')).toBeNull()
  })

  it('gc delegates to the inner store with the same lifetime', async () => {
    const clock = fakeClock()
    const inner = new ArraySessionStore({ now: clock.now })
    const store = new EncryptedSessionStore(inner, fakeEncrypter())
    await store.write('old', { v: 1 })
    clock.at += 60_000
    await store.write('fresh', { v: 2 })

    clock.at += 1 // lifetime 60s -> only 'old' has aged out
    await store.gc(60)

    expect(await store.read('old')).toBeNull()
    expect(await store.read('fresh')).toEqual({ v: 2 })
  })

  it('supports the full manager lifecycle: start -> mutate -> persist -> reload', async () => {
    const store = new EncryptedSessionStore(new ArraySessionStore(), fakeEncrypter())
    const manager = new SessionManager(store)

    const session = await manager.start()
    session.put('user', 'ada')
    session.flash('status', 'saved')
    await manager.save(session)

    const reloaded = await manager.start(session.getId())
    expect(reloaded.get('user')).toBe('ada')
    expect(reloaded.get('status')).toBe('saved') // flash survives exactly one reload
    await manager.save(reloaded)

    const third = await manager.start(session.getId())
    expect(third.get('user')).toBe('ada')
    expect(third.get('status')).toBeNull() // aged out on the second load
  })
})

import { describe, expect, it } from 'vitest'

import { SessionManager } from './manager'
import { ArraySessionStore } from './store'

function build(): { manager: SessionManager; store: ArraySessionStore } {
  const store = new ArraySessionStore()
  let counter = 0
  const manager = new SessionManager(store, { generateId: () => `minted-${++counter}` })
  return { manager, store }
}

describe('session fixation', () => {
  it('does not adopt a browser-supplied id the store has never seen', async () => {
    const { manager } = build()
    const session = await manager.start('attacker-chosen-id')
    expect(session.getId()).toBe('minted-1')
  })

  it('keeps the id when the store knows it', async () => {
    const { manager } = build()
    const first = await manager.start()
    first.put('k', 'v')
    await manager.save(first)
    const again = await manager.start(first.getId())
    expect(again.getId()).toBe(first.getId())
    expect(again.get('k')).toBe('v')
  })

  it('regenerate destroys the old store entry on save', async () => {
    const { manager, store } = build()
    const session = await manager.start()
    const oldId = session.getId()
    session.put('k', 'v')
    await manager.save(session)
    expect(await store.read(oldId)).not.toBeNull()

    session.regenerate()
    await manager.save(session)
    expect(await store.read(oldId)).toBeNull()
    const bag = await store.read(session.getId())
    expect(bag?.['k']).toBe('v')
  })

  it('invalidate destroys the old store entry on save', async () => {
    const { manager, store } = build()
    const session = await manager.start()
    const oldId = session.getId()
    await manager.save(session)
    session.invalidate()
    await manager.save(session)
    expect(await store.read(oldId)).toBeNull()
  })
})

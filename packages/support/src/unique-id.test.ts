import { describe, expect, it } from 'vitest'

import { isUlid, isUuid, orderedUuid, ulid, uuid, uuid7 } from './unique-id'

describe('uuid', () => {
  it('produces a canonical v4 UUID', () => {
    const id = uuid()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(isUuid(id)).toBe(true)
  })

  it('produces distinct values', () => {
    expect(uuid()).not.toBe(uuid())
  })
})

describe('uuid7 / orderedUuid', () => {
  it('marks the version (7) and variant nibbles', () => {
    const id = uuid7()
    expect(id[14]).toBe('7')
    expect('89ab').toContain(id[19])
    expect(isUuid(id)).toBe(true)
  })

  it('is monotonic and lexically sortable across a same-millisecond burst', () => {
    const ids = Array.from({ length: 500 }, () => uuid7())
    for (let i = 1; i < ids.length; i++) expect(ids[i - 1]! < ids[i]!).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('orderedUuid is the same generator as uuid7', () => {
    expect(isUuid(orderedUuid())).toBe(true)
    const a = orderedUuid()
    const b = orderedUuid()
    expect(a < b).toBe(true)
  })
})

describe('ulid', () => {
  it('is 26 Crockford-Base32 characters', () => {
    const id = ulid()
    expect(id).toHaveLength(26)
    expect(isUlid(id)).toBe(true)
  })

  it('is monotonic and lexically sortable across a same-millisecond burst', () => {
    const ids = Array.from({ length: 500 }, () => ulid())
    for (let i = 1; i < ids.length; i++) expect(ids[i - 1]! < ids[i]!).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('isUuid', () => {
  it('accepts canonical UUIDs and rejects junk', () => {
    expect(isUuid('00000000-0000-0000-0000-000000000000')).toBe(true)
    expect(isUuid('9f1b8c2a-3d4e-5f60-8a1b-2c3d4e5f6071')).toBe(true)
    expect(isUuid('not-a-uuid')).toBe(false)
    expect(isUuid('9f1b8c2a3d4e5f608a1b2c3d4e5f6071')).toBe(false)
    expect(isUuid(1234)).toBe(false)
    expect(isUuid(null)).toBe(false)
  })
})

describe('isUlid', () => {
  it('accepts canonical ULIDs and rejects junk', () => {
    expect(isUlid(ulid())).toBe(true)
    expect(isUlid('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(true)
    // contains I, L, O, U which are not in the Crockford alphabet
    expect(isUlid('01ARZ3NDEKTSV4RRFFQ69G5FIL')).toBe(false)
    // too short
    expect(isUlid('01ARZ3NDEK')).toBe(false)
    expect(isUlid(42)).toBe(false)
  })
})

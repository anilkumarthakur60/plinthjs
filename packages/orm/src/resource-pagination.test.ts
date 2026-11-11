import { CursorPaginator, LengthAwarePaginator, Paginator } from '@plinthjs/database'
import { describe, expect, it } from 'vitest'

import { JsonResource, PaginatedResourceCollection, ResourceCollection } from './resource'

interface UserData {
  id: number
  name: string
  email: string
  admin: boolean
}

class UserResource extends JsonResource<UserData> {
  toArray(): Record<string, unknown> {
    return {
      id: this.resource.id,
      name: this.resource.name,
      email: this.when(this.resource.admin, this.resource.email),
    }
  }
}

const ann: UserData = { id: 1, name: 'Ann', email: 'a@b.c', admin: true }
const bob: UserData = { id: 2, name: 'Bob', email: 'b@b.c', admin: false }

describe('JsonResource.collection over a paginator', () => {
  it('returns a PaginatedResourceCollection for a LengthAwarePaginator', () => {
    const paginator = new LengthAwarePaginator([ann, bob], 25, 10, 1)
    const collection = UserResource.collection(paginator)
    expect(collection).toBeInstanceOf(PaginatedResourceCollection)
    expect(collection).toBeInstanceOf(ResourceCollection)
  })

  it('emits { data, links, meta } with resolved items and the paginator meta', () => {
    const paginator = new LengthAwarePaginator([ann, bob], 25, 10, 1)
    const json = UserResource.collection(paginator).toJSON() as Record<string, unknown>

    // data = resolved resource items, with when() applied (Bob's email omitted).
    expect(json['data']).toEqual([
      { id: 1, name: 'Ann', email: 'a@b.c' },
      { id: 2, name: 'Bob' },
    ])

    // meta carries the paginator's own pagination keys; data is NOT inside meta.
    expect(json['meta']).toEqual({
      total: 25,
      per_page: 10,
      current_page: 1,
      last_page: 3,
      from: 1,
      to: 2,
    })
    expect(json['links']).toEqual({})
  })

  it('does not double-wrap the data envelope', () => {
    const paginator = new LengthAwarePaginator([ann], 1, 10, 1)
    const json = UserResource.collection(paginator).toJSON() as Record<string, unknown>
    // Top-level data is the array itself, not { data: { data: [...] } }.
    expect(Array.isArray(json['data'])).toBe(true)
    expect(json).not.toHaveProperty('data.data')
  })

  it('mirrors the simple Paginator shape (no total / last_page in meta)', () => {
    const paginator = new Paginator([ann, bob], 2, 1, true)
    const json = UserResource.collection(paginator).toJSON() as Record<string, unknown>
    expect(json['data']).toEqual([
      { id: 1, name: 'Ann', email: 'a@b.c' },
      { id: 2, name: 'Bob' },
    ])
    expect(json['meta']).toEqual({ per_page: 2, current_page: 1 })
    expect(json['meta']).not.toHaveProperty('total')
  })

  it('mirrors the cursor paginator shape (cursor keys carried in meta)', () => {
    const paginator = new CursorPaginator([ann], 1, null, null)
    const json = UserResource.collection(paginator).toJSON() as Record<string, unknown>
    expect(json['data']).toEqual([{ id: 1, name: 'Ann', email: 'a@b.c' }])
    const meta = json['meta'] as Record<string, unknown>
    expect(meta['per_page']).toBe(1)
    expect(meta).toHaveProperty('next_cursor', null)
    expect(meta).toHaveProperty('prev_cursor', null)
  })

  it('resolveItems still yields the bare resolved array (for nesting)', () => {
    const paginator = new LengthAwarePaginator([ann, bob], 25, 10, 1)
    const items = UserResource.collection(paginator).resolveItems()
    expect(items).toEqual([
      { id: 1, name: 'Ann', email: 'a@b.c' },
      { id: 2, name: 'Bob' },
    ])
    expect(items).toHaveLength(2)
  })
})

describe('JsonResource.collection over a plain array - unchanged', () => {
  it('still returns a (non-paginated) ResourceCollection wrapping the array', () => {
    const collection = UserResource.collection([ann, bob])
    expect(collection).toBeInstanceOf(ResourceCollection)
    expect(collection).not.toBeInstanceOf(PaginatedResourceCollection)
  })

  it('still wraps the resolved items in the data envelope only', () => {
    const json = UserResource.collection([ann, bob]).toJSON()
    expect(json).toEqual({
      data: [
        { id: 1, name: 'Ann', email: 'a@b.c' },
        { id: 2, name: 'Bob' },
      ],
    })
  })
})

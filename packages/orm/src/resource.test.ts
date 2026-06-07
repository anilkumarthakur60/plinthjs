import { describe, expect, it } from 'vitest'

import { Model } from './model'
import { JsonResource } from './resource'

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

class FlatUserResource extends UserResource {
  protected override wrapKey(): string | null {
    return null
  }
}

class Author extends Model {
  static override table = 'authors'
}

class AuthorResource extends JsonResource<Author> {
  toArray(): Record<string, unknown> {
    return {
      id: this.resource.getRawAttribute('id'),
      posts: this.whenLoaded(this.resource, 'posts', (posts) => posts),
    }
  }
}

describe('JsonResource', () => {
  it('resolves the defined shape', () => {
    const resource = UserResource.make({ id: 1, name: 'Ann', email: 'a@b.c', admin: true })
    expect(resource.resolve()).toEqual({ id: 1, name: 'Ann', email: 'a@b.c' })
  })

  it('when() omits a member when the condition is falsy', () => {
    const resource = UserResource.make({ id: 2, name: 'Bob', email: 'b@b.c', admin: false })
    expect(resource.resolve()).toEqual({ id: 2, name: 'Bob' })
  })

  it('toJSON wraps in a data envelope by default', () => {
    const resource = UserResource.make({ id: 1, name: 'Ann', email: 'a@b.c', admin: true })
    expect(resource.toJSON()).toEqual({ data: { id: 1, name: 'Ann', email: 'a@b.c' } })
  })

  it('a wrapKey override disables wrapping', () => {
    const resource = FlatUserResource.make({ id: 1, name: 'Ann', email: 'a@b.c', admin: false })
    expect(resource.toJSON()).toEqual({ id: 1, name: 'Ann' })
  })

  it('whenLoaded includes a loaded relation and omits an unloaded one', () => {
    const loaded = new Author()
    loaded.setRawAttributes({ id: 5 })
    loaded.setRelation('posts', [{ id: 1 }])
    expect(AuthorResource.make(loaded).resolve()).toEqual({ id: 5, posts: [{ id: 1 }] })

    const bare = new Author()
    bare.setRawAttributes({ id: 6 })
    expect(AuthorResource.make(bare).resolve()).toEqual({ id: 6 })
  })
})

describe('ResourceCollection', () => {
  it('collection() maps items and wraps the array', () => {
    const collection = UserResource.collection([
      { id: 1, name: 'Ann', email: 'a@b.c', admin: true },
      { id: 2, name: 'Bob', email: 'b@b.c', admin: false },
    ])
    expect(collection.toJSON()).toEqual({
      data: [
        { id: 1, name: 'Ann', email: 'a@b.c' },
        { id: 2, name: 'Bob' },
      ],
    })
    expect(collection.resolveItems()).toHaveLength(2)
  })

  it('resolves nested resources without re-wrapping them', () => {
    class TeamResource extends JsonResource<{ id: number; members: UserData[] }> {
      protected override wrapKey(): string | null {
        return null
      }
      toArray(): Record<string, unknown> {
        return { id: this.resource.id, members: UserResource.collection(this.resource.members) }
      }
    }
    const team = TeamResource.make({
      id: 1,
      members: [{ id: 9, name: 'Z', email: 'z@z.z', admin: false }],
    })
    expect(team.resolve()).toEqual({ id: 1, members: [{ id: 9, name: 'Z' }] })
  })
})

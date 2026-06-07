import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model } from './model'

import type { HasManyThrough } from './relations'

class Post extends Model {
  static override table = 'posts'
}

class User extends Model {
  static override table = 'users'
}

class Country extends Model {
  static override table = 'countries'
  static override relations = {
    posts: (m: Model) => m.hasManyThrough(Post, User, 'country_id', 'user_id', 'id', 'id'),
    firstPost: (m: Model) => m.hasOneThrough(Post, User, 'country_id', 'user_id', 'id', 'id'),
  }
}

const ids = (models: unknown): unknown[] => (models as Model[]).map((m) => m.getAttribute('id'))

describe('hasManyThrough / hasOneThrough', () => {
  let source: ArrayDataSource

  beforeEach(() => {
    source = new ArrayDataSource({
      countries: [
        { id: 1, name: 'US' },
        { id: 2, name: 'UK' },
      ],
      users: [
        { id: 10, country_id: 1 },
        { id: 11, country_id: 1 },
        { id: 12, country_id: 2 },
      ],
      posts: [
        { id: 100, user_id: 10 },
        { id: 101, user_id: 10 },
        { id: 102, user_id: 11 },
        { id: 103, user_id: 12 },
      ],
    })
    for (const m of [Post, User, Country]) m.dataSource = source
  })

  it('eager-loads many related through the intermediate with no N+1 (2 extra queries)', async () => {
    source.resetLog()
    const countries = await Country.query().with('posts').get()
    expect(source.queryCount).toBe(3) // countries + users + posts
    const us = countries.find((c) => c.getAttribute('id') === 1)
    const uk = countries.find((c) => c.getAttribute('id') === 2)
    expect(ids(us?.getRelation('posts'))).toEqual([100, 101, 102])
    expect(ids(uk?.getRelation('posts'))).toEqual([103])
  })

  it('lazy-eager loads through', async () => {
    const country = Country.hydrate({ id: 1 })
    await country.load('posts')
    expect(ids(country.getRelation('posts'))).toEqual([100, 101, 102])
  })

  it('getResults returns the related for a single parent', async () => {
    const country = Country.hydrate({ id: 2 })
    const result = await (country.relation('posts') as HasManyThrough).getResults()
    expect(ids(result)).toEqual([103])
  })

  it('hasOneThrough returns the first related', async () => {
    const countries = await Country.query().with('firstPost').get()
    const us = countries.find((c) => c.getAttribute('id') === 1)
    expect(us?.getRelation<Post>('firstPost').getAttribute('id')).toBe(100)
  })

  it('returns an empty result when there is no intermediate', async () => {
    const orphan = Country.hydrate({ id: 999 })
    await orphan.load('posts')
    expect(orphan.getRelation('posts')).toEqual([])
  })
})

import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Model } from './model'

import type { Connection } from '@plinthjs/database'

let clock = new Date('2026-06-07T00:00:00.000Z')

class Post extends Model {
  static override table = 'posts'
  static override connection: Connection | undefined
  static override fillable = ['title', 'views']
  static override casts = { views: 'int' as const }
  static override now = (): Date => clock
}

let connection: Connection

beforeEach(async () => {
  clock = new Date('2026-06-07T00:00:00.000Z')
  connection = sqliteConnection()
  const schema = new Schema(connection)
  await schema.create('posts', (t) => {
    t.id()
    t.string('title')
    t.integer('views').nullable()
    t.timestamps()
  })
  Post.connection = connection
})

afterEach(async () => {
  await connection.close()
})

describe('touch', () => {
  it('bumps updated_at and persists it', async () => {
    const post = await Post.create({ title: 'Hi' })
    clock = new Date('2026-06-08T12:00:00.000Z')

    expect(await post.touch()).toBe(true)
    expect(post.getRawAttribute('updated_at')).toBe('2026-06-08T12:00:00.000Z')

    const rows = await connection.table('posts').get()
    expect(rows[0]?.['updated_at']).toBe('2026-06-08T12:00:00.000Z')
  })

  it('is a no-op for a model that does not exist yet', async () => {
    expect(await new Post({ title: 'x' }).touch()).toBe(false)
  })
})

describe('replicate', () => {
  it('copies attributes except key and timestamps, as an unsaved model', () => {
    const post = Post.hydrate({ id: 5, title: 'Hi', views: 3, created_at: 'a', updated_at: 'b' })
    const copy = post.replicate()

    expect(copy.exists).toBe(false)
    expect(copy.getKey()).toBeUndefined()
    expect(copy.getAttribute('title')).toBe('Hi')
    expect(copy.getAttribute('views')).toBe(3)
    expect(copy.getRawAttribute('created_at')).toBeUndefined()
    expect(copy.getRawAttribute('updated_at')).toBeUndefined()
  })

  it('honours the except list', () => {
    const post = Post.hydrate({ id: 5, title: 'Hi', views: 3 })
    const copy = post.replicate(['views'])

    expect(copy.getRawAttribute('views')).toBeUndefined()
    expect(copy.getAttribute('title')).toBe('Hi')
  })
})

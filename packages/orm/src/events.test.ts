import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Model } from './model'

import type { ModelEvent } from './model'
import type { Connection } from '@plinthjs/database'

class Post extends Model {
  static override table = 'posts'
  static override connection: Connection | undefined
  static override fillable = ['title']
  static override timestamps = false
}

class SoftPost extends Model {
  static override table = 'soft_posts'
  static override connection: Connection | undefined
  static override fillable = ['title']
  static override softDeletes = true
  static override timestamps = false
}

let connection: Connection

beforeEach(async () => {
  connection = sqliteConnection()
  const schema = new Schema(connection)
  await schema.create('posts', (table) => {
    table.id()
    table.string('title')
  })
  await schema.create('soft_posts', (table) => {
    table.id()
    table.string('title')
    table.dateTime('deleted_at').nullable()
  })
  Post.connection = connection
  SoftPost.connection = connection
})

afterEach(async () => {
  Post.flushEventListeners()
  SoftPost.flushEventListeners()
  await connection.close()
})

describe('Model events - create', () => {
  it('fires saving, creating, created, saved in order', async () => {
    const order: string[] = []
    for (const event of ['saving', 'creating', 'created', 'saved'] as const) {
      Post.on(event, () => {
        order.push(event)
      })
    }
    await Post.create({ title: 'Hi' })
    expect(order).toEqual(['saving', 'creating', 'created', 'saved'])
  })

  it('a creating listener returning false cancels the insert', async () => {
    Post.on('creating', () => false)
    const post = new Post({ title: 'X' })
    await post.save()
    expect(post.exists).toBe(false)
    expect(await Post.all()).toHaveLength(0)
  })

  it('passes the model to listeners', async () => {
    let seen: unknown
    Post.on('created', (post) => {
      seen = post.getRawAttribute('title')
    })
    await Post.create({ title: 'Hello' })
    expect(seen).toBe('Hello')
  })
})

describe('Model events - update', () => {
  it('fires saving, updating, updated, saved on an existing model', async () => {
    const post = await Post.create({ title: 'A' })
    const order: string[] = []
    for (const event of ['saving', 'updating', 'updated', 'saved'] as const) {
      Post.on(event, () => {
        order.push(event)
      })
    }
    post.fill({ title: 'B' })
    await post.save()
    expect(order).toEqual(['saving', 'updating', 'updated', 'saved'])
  })

  it('an updating listener returning false cancels the update', async () => {
    const post = await Post.create({ title: 'A' })
    Post.on('updating', () => false)
    post.fill({ title: 'B' })
    await post.save()
    const fresh = await Post.find(post.getKey())
    expect(fresh?.getRawAttribute('title')).toBe('A')
  })
})

describe('Model events - delete & restore', () => {
  it('fires deleting then deleted', async () => {
    const post = await Post.create({ title: 'A' })
    const order: string[] = []
    Post.on('deleting', () => {
      order.push('deleting')
    })
    Post.on('deleted', () => {
      order.push('deleted')
    })
    await post.delete()
    expect(order).toEqual(['deleting', 'deleted'])
  })

  it('a deleting listener returning false cancels the delete', async () => {
    const post = await Post.create({ title: 'A' })
    Post.on('deleting', () => false)
    expect(await post.delete()).toBe(false)
    expect(await Post.all()).toHaveLength(1)
  })

  it('fires restoring then restored on a soft-deleted model', async () => {
    const post = await SoftPost.create({ title: 'A' })
    await post.delete()
    const order: string[] = []
    SoftPost.on('restoring', () => {
      order.push('restoring')
    })
    SoftPost.on('restored', () => {
      order.push('restored')
    })
    await post.restore()
    expect(order).toEqual(['restoring', 'restored'])
  })
})

describe('Model observers', () => {
  it('observe registers a set of event handlers', async () => {
    const calls: ModelEvent[] = []
    Post.observe({
      creating: () => {
        calls.push('creating')
      },
      created: () => {
        calls.push('created')
      },
      saved: () => {
        calls.push('saved')
      },
    })
    await Post.create({ title: 'A' })
    expect(calls).toEqual(['creating', 'created', 'saved'])
  })

  it('flushEventListeners removes all listeners', async () => {
    let count = 0
    Post.on('created', () => {
      count += 1
    })
    Post.flushEventListeners()
    await Post.create({ title: 'A' })
    expect(count).toBe(0)
  })
})

import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model, resolveRelation } from './model'

class Post extends Model {
  static override table = 'posts'
}

class Video extends Model {
  static override table = 'videos'
}

class Comment extends Model {
  static override table = 'comments'
  static override relations = {
    commentable: (m: Model) => m.morphTo('commentable', { Post, Video }),
  }
  get commentable(): Model | null {
    return this.getRelation('commentable')
  }
}

function seed(): ArrayDataSource {
  return new ArrayDataSource({
    posts: [{ id: 1, title: 'P1' }],
    videos: [{ id: 1, title: 'V1' }],
    comments: [
      { id: 10, commentable_id: 1, commentable_type: 'Post', body: 'on post' },
      { id: 11, commentable_id: 1, commentable_type: 'Video', body: 'on video' },
      { id: 12, commentable_id: 1, commentable_type: 'Unknown', body: 'orphan' },
      { id: 13, commentable_id: null, commentable_type: null, body: 'none' },
    ],
  })
}

beforeEach(() => {
  const dataSource = seed()
  for (const model of [Post, Video, Comment]) model.dataSource = dataSource
})

function ds(): ArrayDataSource {
  return Comment.dataSource as ArrayDataSource
}

describe('morphTo', () => {
  it('resolves each child to its typed parent, one query per distinct type', async () => {
    ds().resetLog()
    const comments = await Comment.query().with('commentable').get()
    expect((comments[0]!.commentable as Post).getAttribute('title')).toBe('P1')
    expect((comments[1]!.commentable as Video).getAttribute('title')).toBe('V1')
    expect(comments[2]!.commentable).toBeNull() // unknown type
    expect(comments[3]!.commentable).toBeNull() // null type
    // comments + posts + videos = 3; unknown/null types issue no query.
    expect(ds().queryCount).toBe(3)
  })

  it('related() resolves a single child to its parent', async () => {
    const comment = await Comment.query().where('id', 10).first()
    const parent = await comment!.related('commentable').first()
    expect(parent?.getAttribute('title')).toBe('P1')
  })

  it('getResults returns null for an unknown type', async () => {
    const comment = await Comment.query().where('id', 12).first()
    const parent = await resolveRelation(comment!, 'commentable').getResults()
    expect(parent).toBeNull()
  })
})

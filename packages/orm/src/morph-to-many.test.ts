import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model } from './model'

import type { MorphToMany } from './relations'

class Tag extends Model {
  static override table = 'tags'
  static override relations = {
    posts: (m: Model) => m.morphedByMany(Post, 'taggable', 'tag_id', 'taggables'),
  }
}

class Post extends Model {
  static override table = 'posts'
  static override relations = {
    tags: (m: Model) => m.morphToMany(Tag, 'taggable', 'tag_id', 'taggables'),
  }
}

class Video extends Model {
  static override table = 'videos'
  static override relations = {
    tags: (m: Model) => m.morphToMany(Tag, 'taggable', 'tag_id', 'taggables'),
  }
}

const tagsOf = (m: Model): MorphToMany => m.relation('tags') as MorphToMany
const ids = (models: unknown): unknown[] =>
  (models as Model[]).map((model) => model.getAttribute('id'))

describe('morphToMany / morphedByMany', () => {
  let source: ArrayDataSource

  beforeEach(() => {
    source = new ArrayDataSource({
      posts: [{ id: 1 }, { id: 2 }],
      videos: [{ id: 1 }],
      tags: [
        { id: 100, name: 'a' },
        { id: 101, name: 'b' },
        { id: 102, name: 'c' },
      ],
      taggables: [],
    })
    for (const m of [Tag, Post, Video]) m.dataSource = source
  })

  const pivot = (): Promise<Record<string, unknown>[]> =>
    source.select({ table: 'taggables', constraints: [] })

  it('attach writes morph-typed pivot rows', async () => {
    await tagsOf(Post.hydrate({ id: 1 })).attach([100, 101])
    expect(await pivot()).toEqual([
      { taggable_id: 1, tag_id: 100, taggable_type: 'Post' },
      { taggable_id: 1, tag_id: 101, taggable_type: 'Post' },
    ])
  })

  it('loads only the tags of this morph type (shared id, different type)', async () => {
    const post = Post.hydrate({ id: 1 })
    const video = Video.hydrate({ id: 1 })
    await tagsOf(post).attach([100, 101])
    await tagsOf(video).attach(102)

    await post.load('tags')
    await video.load('tags')

    expect(ids(post.getRelation('tags'))).toEqual([100, 101])
    expect(ids(video.getRelation('tags'))).toEqual([102])
  })

  it('detach is scoped to this morph type', async () => {
    await tagsOf(Post.hydrate({ id: 1 })).attach([100, 101])
    await tagsOf(Video.hydrate({ id: 1 })).attach(102)

    await tagsOf(Post.hydrate({ id: 1 })).detach()

    expect(await pivot()).toEqual([{ taggable_id: 1, tag_id: 102, taggable_type: 'Video' }])
  })

  it('sync is scoped to this morph type', async () => {
    const post = Post.hydrate({ id: 1 })
    await tagsOf(post).attach([100, 101])

    const result = await tagsOf(post).sync([101, 102])

    expect(result.attached).toEqual([102])
    expect(result.detached).toEqual([100])
  })

  it('morphedByMany resolves the inverse, scoped to the related morph class', async () => {
    await tagsOf(Post.hydrate({ id: 1 })).attach(100)
    await tagsOf(Video.hydrate({ id: 1 })).attach(100)

    const tag = Tag.hydrate({ id: 100 })
    await tag.load('posts')

    // Only the Post-typed pivot row resolves - the Video row sharing tag 100 is excluded.
    expect(ids(tag.getRelation('posts'))).toEqual([1])
  })
})

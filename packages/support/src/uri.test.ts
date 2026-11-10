import { describe, expect, it } from 'vitest'

import { Collection } from './collection'
import { Uri } from './uri'

describe('Uri', () => {
  it('parses a full URL into its components', () => {
    const uri = Uri.of('https://user:secret@example.com:8080/users/1?page=2&sort=name#top')

    expect(uri.scheme()).toBe('https')
    expect(uri.user()).toBe('user')
    expect(uri.user(true)).toBe('user:secret')
    expect(uri.password()).toBe('secret')
    expect(uri.host()).toBe('example.com')
    expect(uri.port()).toBe(8080)
    expect(uri.path()).toBe('users/1')
    expect(uri.fragment()).toBe('top')
    expect(uri.query().all()).toEqual({ page: '2', sort: 'name' })
  })

  it('round-trips through toString()', () => {
    const url = 'https://user:secret@example.com:8080/users/1?page=2#top'
    expect(Uri.of(url).toString()).toBe(url)
    expect(Uri.of(url).value()).toBe(url)
    // Uri#toJSON makes the instance serialize as its string form.
    expect(JSON.stringify({ url: Uri.of(url) })).toBe(JSON.stringify({ url }))
  })

  it('handles relative references', () => {
    const uri = Uri.of('foo/bar?x=1#frag')

    expect(uri.scheme()).toBeNull()
    expect(uri.host()).toBeNull()
    expect(uri.path()).toBe('foo/bar')
    expect(uri.query().get('x')).toBe('1')
    expect(uri.fragment()).toBe('frag')
    expect(uri.toString()).toBe('foo/bar?x=1#frag')
  })

  it('elides default ports', () => {
    expect(Uri.of('https://example.com:443/x').port()).toBeNull()
    expect(Uri.of('https://example.com:443/x').toString()).toBe('https://example.com/x')
    expect(Uri.of('http://example.com:80').port()).toBeNull()
    expect(Uri.of('http://example.com:8080').port()).toBe(8080)
  })

  it('normalizes empty paths to "/" and splits path segments', () => {
    expect(Uri.of('https://example.com').path()).toBe('/')
    expect(Uri.of('https://example.com').pathSegments().all()).toEqual([])

    const segments = Uri.of('https://example.com/users/1/edit').pathSegments()
    expect(segments).toBeInstanceOf(Collection)
    expect(segments.all()).toEqual(['users', '1', 'edit'])
  })

  it('is immutable: with* methods return new instances', () => {
    const original = Uri.of('http://example.com/a')
    const changed = original
      .withScheme('HTTPS')
      .withHost('plinth.dev')
      .withPort(9000)
      .withPath('b/c')
      .withFragment('#section')
      .withUser('anil', 'secret')

    expect(original.toString()).toBe('http://example.com/a')
    expect(changed.scheme()).toBe('https')
    expect(changed.host()).toBe('plinth.dev')
    expect(changed.port()).toBe(9000)
    expect(changed.path()).toBe('b/c')
    expect(changed.fragment()).toBe('section')
    expect(changed.user(true)).toBe('anil:secret')
    expect(changed.toString()).toBe('https://anil:secret@plinth.dev:9000/b/c#section')
  })

  it('clears components with withUser(null) and withoutFragment()', () => {
    const uri = Uri.of('https://anil:secret@example.com/a#top')

    expect(uri.withUser(null).toString()).toBe('https://example.com/a#top')
    expect(uri.withoutFragment().fragment()).toBeNull()
  })

  it('merges query parameters with withQuery()', () => {
    const uri = Uri.of('https://example.com?page=1&sort=name')

    const merged = uri.withQuery({ page: 2, filter: 'active' })
    expect(merged.query().all()).toEqual({ page: '2', sort: 'name', filter: 'active' })
    expect(uri.query().all()).toEqual({ page: '1', sort: 'name' })
  })

  it('serializes arrays, booleans and removes nullish values in queries', () => {
    const uri = Uri.of('https://example.com?old=1').withQuery({
      tags: ['a', 'b'],
      active: true,
      draft: false,
      old: null,
    })

    expect(uri.toString()).toBe('https://example.com?tags[]=a&tags[]=b&active=1&draft=0')
    expect(uri.query().all()).toEqual({ tags: ['a', 'b'], active: '1', draft: '0' })
  })

  it('replaces and removes query parameters', () => {
    const uri = Uri.of('https://example.com?a=1&b=2&c=3')

    expect(uri.replaceQuery({ only: 'this' }).toString()).toBe('https://example.com?only=this')
    expect(uri.withoutQuery(['a', 'c']).query().all()).toEqual({ b: '2' })
    expect(uri.withoutQuery('b').query().all()).toEqual({ a: '1', c: '3' })
  })

  it('encodes and decodes query values', () => {
    const uri = Uri.of('https://example.com').withQuery({ q: 'hello world & more' })

    expect(uri.toString()).toBe('https://example.com?q=hello%20world%20%26%20more')
    expect(uri.query().get('q')).toBe('hello world & more')
    expect(uri.decode()).toBe('https://example.com?q=hello world & more')
  })

  it('exposes a typed query helper', () => {
    const query = Uri.of('https://example.com?page=3&active=yes&off=0&tags[]=a&tags[]=b').query()

    expect(query.get('page')).toBe('3')
    expect(query.get('missing', 'fallback')).toBe('fallback')
    expect(query.has('page')).toBe(true)
    expect(query.missing('nope')).toBe(true)
    expect(query.integer('page')).toBe(3)
    expect(query.integer('active', -1)).toBe(-1)
    expect(query.boolean('active')).toBe(true)
    expect(query.boolean('off')).toBe(false)
    expect(query.boolean('missing', true)).toBe(true)
    expect(query.get('tags')).toEqual(['a', 'b'])
    expect(query.toString()).toBe('page=3&active=yes&off=0&tags[]=a&tags[]=b')
  })

  it('reports emptiness', () => {
    expect(Uri.of('').isEmpty()).toBe(true)
    expect(Uri.of('').isNotEmpty()).toBe(false)
    expect(Uri.of('https://example.com').isEmpty()).toBe(false)
  })

  it('ensures a leading slash on withPath()', () => {
    expect(Uri.of('https://example.com').withPath('users').toString()).toBe(
      'https://example.com/users',
    )
    expect(Uri.of('https://example.com').withPath('/users').toString()).toBe(
      'https://example.com/users',
    )
  })
})

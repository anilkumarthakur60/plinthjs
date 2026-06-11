import { describe, expect, it } from 'vitest'

import { Response } from './response'
import { Router } from './router'

describe('Route.where — parameter constraints', () => {
  it('matches when the parameter satisfies the pattern', () => {
    const router = new Router()
    router.get('/users/{id}', () => Response.make('ok')).where('id', String.raw`\d+`)
    expect(router.match('GET', '/users/42').type).toBe('matched')
  })

  it('does not match (404) when the parameter fails the pattern', () => {
    const router = new Router()
    router.get('/users/{id}', () => Response.make('ok')).where('id', String.raw`\d+`)
    expect(router.match('GET', '/users/abc').type).toBe('not-found')
  })

  it('accepts a RegExp pattern', () => {
    const router = new Router()
    router.get('/posts/{slug}', () => null).where('slug', /[a-z-]+/)
    expect(router.match('GET', '/posts/hello-world').type).toBe('matched')
    expect(router.match('GET', '/posts/Hello').type).toBe('not-found')
  })

  it('anchors the pattern to the whole value', () => {
    const router = new Router()
    router.get('/users/{id}', () => null).where('id', String.raw`\d+`)
    // A partial digit match must not satisfy the constraint.
    expect(router.match('GET', '/users/12abc').type).toBe('not-found')
  })

  it('accepts a record of patterns for several parameters', () => {
    const router = new Router()
    router
      .get('/files/{folder}/{name}', () => null)
      .where({ folder: '[a-z]+', name: String.raw`\d+` })
    expect(router.match('GET', '/files/docs/7').type).toBe('matched')
    expect(router.match('GET', '/files/docs/seven').type).toBe('not-found')
    expect(router.match('GET', '/files/DOCS/7').type).toBe('not-found')
  })

  it('skips the constraint for an absent optional parameter', () => {
    const router = new Router()
    router.get('/page/{num?}', () => null).whereNumber('num')
    expect(router.match('GET', '/page').type).toBe('matched')
    expect(router.match('GET', '/page/3').type).toBe('matched')
    expect(router.match('GET', '/page/three').type).toBe('not-found')
  })
})

/** Build a one-route router with `configure` and report the match outcome for `path`. */
const matchOf = (configure: (router: Router) => void, path: string): string => {
  const router = new Router()
  configure(router)
  return router.match('GET', path).type
}

const numberRoute = (r: Router): void => {
  r.get('/n/{v}', () => null).whereNumber('v')
}
const alphaRoute = (r: Router): void => {
  r.get('/a/{v}', () => null).whereAlpha('v')
}
const alphaNumericRoute = (r: Router): void => {
  r.get('/an/{v}', () => null).whereAlphaNumeric('v')
}
const uuidRoute = (r: Router): void => {
  r.get('/u/{v}', () => null).whereUuid('v')
}
const ulidRoute = (r: Router): void => {
  r.get('/l/{v}', () => null).whereUlid('v')
}
const whereInRoute = (r: Router): void => {
  r.get('/t/{v}', () => null).whereIn('v', ['movies', 'songs.top'])
}
const emptyWhereInRoute = (r: Router): void => {
  r.get('/t/{v}', () => null).whereIn('v', [])
}

describe('Route constraint shorthands', () => {
  it('whereNumber accepts digits only', () => {
    expect(matchOf(numberRoute, '/n/123')).toBe('matched')
    expect(matchOf(numberRoute, '/n/12a')).toBe('not-found')
  })

  it('whereAlpha accepts letters only', () => {
    expect(matchOf(alphaRoute, '/a/abcXYZ')).toBe('matched')
    expect(matchOf(alphaRoute, '/a/abc1')).toBe('not-found')
  })

  it('whereAlphaNumeric accepts letters and digits', () => {
    expect(matchOf(alphaNumericRoute, '/an/abc123')).toBe('matched')
    expect(matchOf(alphaNumericRoute, '/an/abc-123')).toBe('not-found')
  })

  it('whereUuid accepts a UUID shape', () => {
    expect(matchOf(uuidRoute, '/u/123e4567-e89b-12d3-a456-426614174000')).toBe('matched')
    expect(matchOf(uuidRoute, '/u/not-a-uuid')).toBe('not-found')
  })

  it('whereUlid accepts a ULID shape', () => {
    expect(matchOf(ulidRoute, '/l/01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe('matched')
    expect(matchOf(ulidRoute, '/l/01ARZ3NDEKTSV4RRFFQ69G5FA')).toBe('not-found')
    expect(matchOf(ulidRoute, '/l/81ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe('not-found')
  })

  it('whereIn accepts only listed values (matched literally)', () => {
    expect(matchOf(whereInRoute, '/t/movies')).toBe('matched')
    expect(matchOf(whereInRoute, '/t/songs.top')).toBe('matched')
    // The dot is escaped: it must not act as a regex wildcard.
    expect(matchOf(whereInRoute, '/t/songsxtop')).toBe('not-found')
    expect(matchOf(whereInRoute, '/t/books')).toBe('not-found')
  })

  it('whereIn with an empty list matches nothing', () => {
    expect(matchOf(emptyWhereInRoute, '/t/anything')).toBe('not-found')
  })
})

describe('Constraint matching precedence', () => {
  it('falls through to a later route when a constraint fails', () => {
    const router = new Router()
    router.get('/items/{id}', () => Response.make('numeric')).whereNumber('id')
    router.get('/items/{slug}', () => Response.make('slug'))
    const numeric = router.match('GET', '/items/42')
    expect(numeric.type).toBe('matched')
    if (numeric.type === 'matched') expect(numeric.params).toEqual({ id: '42' })
    const slug = router.match('GET', '/items/featured')
    expect(slug.type).toBe('matched')
    if (slug.type === 'matched') expect(slug.params).toEqual({ slug: 'featured' })
  })

  it('the first matching route wins when several satisfy their constraints', () => {
    const router = new Router()
    router
      .get('/v/{a}', () => null)
      .whereNumber('a')
      .name('first')
    router.get('/v/{b}', () => null).name('second')
    const match = router.match('GET', '/v/5')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') expect(match.route.getName()).toBe('first')
  })

  it('a failed constraint does not poison the 405 allowed-set', () => {
    const router = new Router()
    router.post('/things/{id}', () => null).whereNumber('id')
    // The POST route never matches `/things/abc`, so the result is a 404, not a 405.
    expect(router.match('GET', '/things/abc').type).toBe('not-found')
  })

  it('a route-level where overrides the group-level pattern', () => {
    const router = new Router()
    router.group({ where: { id: String.raw`\d+` } }, (r) => {
      r.get('/loose/{id}', () => null).where('id', '[a-z]+')
      r.get('/strict/{id}', () => null)
    })
    expect(router.match('GET', '/loose/abc').type).toBe('matched')
    expect(router.match('GET', '/loose/42').type).toBe('not-found')
    expect(router.match('GET', '/strict/42').type).toBe('matched')
    expect(router.match('GET', '/strict/abc').type).toBe('not-found')
  })

  it('group-level where applies to nested groups, innermost winning', () => {
    const router = new Router()
    router.group({ prefix: '/api', where: { id: String.raw`\d+` } }, (r) => {
      r.get('/users/{id}', () => null)
      r.group({ where: { id: '[a-z]+' } }, (inner) => {
        inner.get('/codes/{id}', () => null)
      })
    })
    expect(router.match('GET', '/api/users/9').type).toBe('matched')
    expect(router.match('GET', '/api/users/x').type).toBe('not-found')
    expect(router.match('GET', '/api/codes/x').type).toBe('matched')
    expect(router.match('GET', '/api/codes/9').type).toBe('not-found')
  })
})

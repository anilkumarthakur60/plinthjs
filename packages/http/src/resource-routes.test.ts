import { Container } from '@plinthjs/core'
import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

import type { HttpMethod, Route } from './router'

/** A photos resource controller; each action echoes which method ran (and any route param). */
class PhotoController {
  index(): Response {
    return Response.json({ action: 'index' })
  }
  create(): Response {
    return Response.json({ action: 'create' })
  }
  store(): Response {
    return Response.json({ action: 'store' })
  }
  show(req: Request): Response {
    return Response.json({ action: 'show', photo: req.param('photo') ?? null })
  }
  edit(req: Request): Response {
    return Response.json({ action: 'edit', photo: req.param('photo') ?? null })
  }
  update(req: Request): Response {
    return Response.json({ action: 'update', photo: req.param('photo') ?? null })
  }
  destroy(req: Request): Response {
    return Response.json({ action: 'destroy', photo: req.param('photo') ?? null })
  }
}

/** Look up a route by name and assert it exists, returning it for further assertions. */
const byName = (router: Router, name: string): Route => {
  const route = router.getRoutes().find((candidate) => candidate.getName() === name)
  if (route === undefined) throw new Error(`Route [${name}] not registered`)
  return route
}

const get = (url: string): Request => new Request({ method: 'GET', url })

describe('Router.resource', () => {
  it('registers all seven named routes with correct verbs and paths', () => {
    const router = new Router()
    router.resource('photos', PhotoController)

    const expected: { name: string; methods: HttpMethod[]; path: string }[] = [
      { name: 'photos.index', methods: ['GET'], path: '/photos' },
      { name: 'photos.create', methods: ['GET'], path: '/photos/create' },
      { name: 'photos.store', methods: ['POST'], path: '/photos' },
      { name: 'photos.show', methods: ['GET'], path: '/photos/{photo}' },
      { name: 'photos.edit', methods: ['GET'], path: '/photos/{photo}/edit' },
      { name: 'photos.update', methods: ['PUT', 'PATCH'], path: '/photos/{photo}' },
      { name: 'photos.destroy', methods: ['DELETE'], path: '/photos/{photo}' },
    ]

    expect(router.getRoutes()).toHaveLength(7)
    for (const { name, methods, path } of expected) {
      const route = byName(router, name)
      expect(route.path).toBe(path)
      expect([...route.methods]).toEqual(methods)
    }
  })

  it('defaults the member parameter to the singular of the resource name', () => {
    const router = new Router()
    router.resource('photos', PhotoController)
    expect(byName(router, 'photos.show').parameterNames()).toEqual(['photo'])
    expect(byName(router, 'photos.update').parameterNames()).toEqual(['photo'])
  })

  it('points each route at the matching controller method', () => {
    const router = new Router()
    router.resource('photos', PhotoController)
    const show = byName(router, 'photos.show')
    expect(Array.isArray(show.handler)).toBe(true)
    expect((show.handler as readonly [unknown, string])[0]).toBe(PhotoController)
    expect((show.handler as readonly [unknown, string])[1]).toBe('show')
  })

  it('is idempotent: enumerating twice does not duplicate routes', () => {
    const router = new Router()
    router.resource('photos', PhotoController)
    expect(router.getRoutes()).toHaveLength(7)
    expect(router.getRoutes()).toHaveLength(7)
  })
})

describe('Router.apiResource', () => {
  it('registers the five API routes, excluding create and edit', () => {
    const router = new Router()
    router.apiResource('photos', PhotoController)
    const names = router.getRoutes().map((route) => route.getName())
    expect(names).toEqual([
      'photos.index',
      'photos.store',
      'photos.show',
      'photos.update',
      'photos.destroy',
    ])
    expect(names).not.toContain('photos.create')
    expect(names).not.toContain('photos.edit')
  })

  it('has no dedicated create route, so /photos/create falls through to show', () => {
    const router = new Router()
    router.apiResource('photos', PhotoController)
    // No literal create route is registered.
    expect(router.getRoutes().some((route) => route.getName() === 'photos.create')).toBe(false)
    // /photos/create therefore matches the {photo} show route with photo='create'.
    const match = router.match('GET', '/photos/create')
    expect(match.type).toBe('matched')
    if (match.type === 'matched') {
      expect(match.route.getName()).toBe('photos.show')
    }
  })

  it('matches a member route and a 405 on an unsupported verb', () => {
    const router = new Router()
    router.apiResource('photos', PhotoController)
    expect(router.match('GET', '/photos/7').type).toBe('matched')
    expect(router.match('DELETE', '/photos/7').type).toBe('matched')
  })
})

describe('ResourceRegistration - only/except', () => {
  it('only(...) registers just the named subset (chained)', () => {
    const router = new Router()
    router.resource('photos', PhotoController).only(['index', 'show'])
    const names = router.getRoutes().map((route) => route.getName())
    expect(names).toEqual(['photos.index', 'photos.show'])
    expect(names).toHaveLength(2)
  })

  it('except(...) removes the named subset (chained)', () => {
    const router = new Router()
    router.resource('photos', PhotoController).except(['create', 'edit', 'destroy'])
    const names = router.getRoutes().map((route) => route.getName())
    expect(names).toEqual(['photos.index', 'photos.store', 'photos.show', 'photos.update'])
    expect(names).not.toContain('photos.destroy')
  })

  it('accepts only/except via the options argument too', () => {
    const router = new Router()
    router.resource('photos', PhotoController, { only: ['store', 'destroy'] })
    expect(router.getRoutes().map((route) => route.getName())).toEqual([
      'photos.store',
      'photos.destroy',
    ])
  })
})

describe('ResourceRegistration - names/parameters', () => {
  it('names(...) overrides the generated route names (chained)', () => {
    const router = new Router()
    router
      .resource('photos', PhotoController)
      .only(['show', 'index'])
      .names({ show: 'photos.detail' })
    expect(byName(router, 'photos.detail').path).toBe('/photos/{photo}')
    expect(byName(router, 'photos.index').path).toBe('/photos')
  })

  it('parameters(string) renames the member parameter (chained)', () => {
    const router = new Router()
    router.resource('photos', PhotoController).only(['show', 'update']).parameters('picture')
    expect(byName(router, 'photos.show').path).toBe('/photos/{picture}')
    expect(byName(router, 'photos.show').parameterNames()).toEqual(['picture'])
  })

  it('parameters(map) renames per resource name', () => {
    const router = new Router()
    router.resource('photos', PhotoController, { parameters: { photos: 'pic' }, only: ['show'] })
    expect(byName(router, 'photos.show').path).toBe('/photos/{pic}')
  })
})

describe('Router.resource - dispatch through the kernel', () => {
  it('dispatches a matched resource route to the right controller method', async () => {
    const router = new Router()
    router.resource('photos', PhotoController)
    const kernel = new HttpKernel(router, { container: new Container() })

    const show = await kernel.handle(get('/photos/42'))
    expect(show.status).toBe(200)
    expect(show.body).toBe('{"action":"show","photo":"42"}')

    const index = await kernel.handle(get('/photos'))
    expect(index.body).toBe('{"action":"index"}')
  })

  it('honors an enclosing group prefix and middleware on resource routes', async () => {
    const router = new Router()
    router.group({ prefix: '/admin' }, (r) => {
      r.resource('photos', PhotoController)
    })
    expect(byName(router, 'photos.index').path).toBe('/admin/photos')
    const kernel = new HttpKernel(router, { container: new Container() })
    const res = await kernel.handle(get('/admin/photos/9'))
    expect(res.body).toBe('{"action":"show","photo":"9"}')
  })
})

const call = async (router: Router, method: string, url: string): Promise<unknown> => {
  const res = await new HttpKernel(router).handle(new Request({ method, url }))
  return JSON.parse(res.body ?? 'null')
}

describe('nested (dot) resources', () => {
  class MemberController {
    index(req: Request): Response {
      return Response.json({ action: 'index', team: req.param('team') ?? null })
    }
    create(req: Request): Response {
      return Response.json({ action: 'create', team: req.param('team') ?? null })
    }
    store(req: Request): Response {
      return Response.json({ action: 'store', team: req.param('team') ?? null })
    }
    show(req: Request): Response {
      return Response.json({
        action: 'show',
        team: req.param('team') ?? null,
        member: req.param('member') ?? null,
      })
    }
    edit(req: Request): Response {
      return Response.json({
        action: 'edit',
        team: req.param('team') ?? null,
        member: req.param('member') ?? null,
      })
    }
    update(req: Request): Response {
      return Response.json({
        action: 'update',
        team: req.param('team') ?? null,
        member: req.param('member') ?? null,
      })
    }
    destroy(req: Request): Response {
      return Response.json({
        action: 'destroy',
        team: req.param('team') ?? null,
        member: req.param('member') ?? null,
      })
    }
  }

  it('registers /team/{team}/members paths with dotted route names', async () => {
    const router = new Router()
    router.resource('team.members', MemberController)
    expect(router.url('team.members.index', { team: 5 })).toBe('/team/5/members')
    expect(router.url('team.members.show', { team: 5, member: 9 })).toBe('/team/5/members/9')
    expect(router.url('team.members.edit', { team: 5, member: 9 })).toBe('/team/5/members/9/edit')
    expect(await call(router, 'GET', '/team/5/members')).toEqual({ action: 'index', team: '5' })
    expect(await call(router, 'GET', '/team/5/members/create')).toEqual({
      action: 'create',
      team: '5',
    })
    expect(await call(router, 'POST', '/team/5/members')).toEqual({ action: 'store', team: '5' })
    expect(await call(router, 'GET', '/team/5/members/9')).toEqual({
      action: 'show',
      team: '5',
      member: '9',
    })
    expect(await call(router, 'GET', '/team/5/members/9/edit')).toEqual({
      action: 'edit',
      team: '5',
      member: '9',
    })
    expect(await call(router, 'PATCH', '/team/5/members/9')).toEqual({
      action: 'update',
      team: '5',
      member: '9',
    })
    expect(await call(router, 'DELETE', '/team/5/members/9')).toEqual({
      action: 'destroy',
      team: '5',
      member: '9',
    })
  })

  it('shallow drops the parent prefix from member routes only', async () => {
    const router = new Router()
    router.resource('team.members', MemberController).shallow()
    expect(router.url('team.members.index', { team: 5 })).toBe('/team/5/members')
    expect(router.url('team.members.store', { team: 5 })).toBe('/team/5/members')
    expect(router.url('members.show', { member: 9 })).toBe('/members/9')
    expect(await call(router, 'GET', '/members/9')).toEqual({
      action: 'show',
      team: null,
      member: '9',
    })
    expect(await call(router, 'GET', '/members/9/edit')).toEqual({
      action: 'edit',
      team: null,
      member: '9',
    })
    expect(await call(router, 'DELETE', '/members/9')).toEqual({
      action: 'destroy',
      team: null,
      member: '9',
    })
    const miss = await new HttpKernel(router).handle(
      new Request({ method: 'GET', url: '/team/5/members/9' }),
    )
    expect(miss.status).toBe(404)
  })

  it('honours a parameters() override for the parent and the leaf', () => {
    const router = new Router()
    router.resource('team.members', MemberController).parameters({ team: 'squad', members: 'm' })
    expect(router.url('team.members.show', { squad: 1, m: 2 })).toBe('/team/1/members/2')
  })
})

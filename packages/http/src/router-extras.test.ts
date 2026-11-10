import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

const get = (url: string): Request => new Request({ method: 'GET', url })

/** The body of the kernel's response to `request`. */
const bodyOf = async (kernel: HttpKernel, request: Request): Promise<string | null> => {
  const response = await kernel.handle(request)
  return response.body
}

describe('Router.fallback', () => {
  it('dispatches the fallback when nothing matches', async () => {
    const router = new Router()
    router.get('/home', () => Response.make('home'))
    router.fallback(() => Response.make('fallback', 404))
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(get('/missing'))
    expect(res.status).toBe(404)
    expect(res.body).toBe('fallback')
  })

  it('preserves 405 semantics for a known path with the wrong verb', async () => {
    const router = new Router()
    router.post('/submit', () => Response.make('ok'))
    router.fallback(() => Response.make('fallback', 404))
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(get('/submit'))
    expect(res.status).toBe(405)
  })
})

describe('Router.view', () => {
  it('renders through the configured view renderer', async () => {
    const router = new Router()
    router.renderViewsUsing((view, data) => `<h1>${view}:${String(data['name'])}</h1>`)
    router.view('/welcome', 'welcome', { name: 'plinth' })
    const kernel = new HttpKernel(router)
    const res = await kernel.handle(get('/welcome'))
    expect(res.status).toBe(200)
    expect(res.headers['Content-Type']).toContain('text/html')
    expect(res.body).toBe('<h1>welcome:plinth</h1>')
  })

  it('accepts the renderer as a construction option and supports async renderers', async () => {
    const router = new Router({
      viewRenderer: (view) => Promise.resolve(`rendered:${view}`),
    })
    router.view('/about', 'about')
    const res = await new HttpKernel(router).handle(get('/about'))
    expect(res.body).toBe('rendered:about')
  })

  it('renders a clear 500 when no renderer is configured', async () => {
    const router = new Router()
    router.view('/welcome', 'welcome')
    const res = await new HttpKernel(router).handle(get('/welcome'))
    expect(res.status).toBe(500)
  })

  it('passes the request to the renderer', async () => {
    const router = new Router()
    router.renderViewsUsing((_view, _data, req) => `path:${req.path()}`)
    router.view('/pages/contact', 'contact')
    const res = await new HttpKernel(router).handle(get('/pages/contact'))
    expect(res.body).toBe('path:/pages/contact')
  })
})

describe('Router.redirect / permanentRedirect', () => {
  it('registers a 302 redirect answering any verb', () => {
    const router = new Router()
    router.redirect('/old', '/new')
    for (const method of ['GET', 'POST', 'DELETE']) {
      expect(router.match(method, '/old').type).toBe('matched')
    }
  })

  it('responds with the destination Location and status', async () => {
    const router = new Router()
    router.redirect('/old', '/new')
    router.redirect('/teapot', '/kettle', 307)
    router.permanentRedirect('/legacy', '/modern')
    const kernel = new HttpKernel(router)

    const res302 = await kernel.handle(get('/old'))
    expect(res302.status).toBe(302)
    expect(res302.headers['Location']).toBe('/new')

    const res307 = await kernel.handle(get('/teapot'))
    expect(res307.status).toBe(307)

    const res301 = await kernel.handle(get('/legacy'))
    expect(res301.status).toBe(301)
    expect(res301.headers['Location']).toBe('/modern')
  })
})

class ProfileController {
  show(): Response {
    return Response.make('show')
  }

  edit(): Response {
    return Response.make('edit')
  }

  update(): Response {
    return Response.make('update')
  }

  destroy(): Response {
    return Response.make('destroy')
  }
}

describe('Router.singleton', () => {
  it('registers show, edit, and update (no index/store, no {param})', () => {
    const router = new Router()
    router.singleton('profile', ProfileController)
    const routes = router.getRoutes()
    expect(routes.map((route) => [route.methods.join('|'), route.path, route.getName()])).toEqual([
      ['GET', '/profile', 'profile.show'],
      ['GET', '/profile/edit', 'profile.edit'],
      ['PUT|PATCH', '/profile', 'profile.update'],
    ])
  })

  it('adds destroy only after chaining destroyable()', () => {
    const router = new Router()
    router.singleton('profile', ProfileController).destroyable()
    expect(router.match('DELETE', '/profile').type).toBe('matched')
    const names = router.getRoutes().map((route) => route.getName())
    expect(names).toContain('profile.destroy')
  })

  it('does not answer DELETE without destroyable()', () => {
    const router = new Router()
    router.singleton('profile', ProfileController)
    expect(router.match('DELETE', '/profile').type).toBe('method-not-allowed')
  })

  it('dispatches to the mapped controller methods', async () => {
    const router = new Router()
    router.singleton('profile', ProfileController).destroyable()
    const kernel = new HttpKernel(router)
    expect(await bodyOf(kernel, get('/profile'))).toBe('show')
    expect(await bodyOf(kernel, get('/profile/edit'))).toBe('edit')
    expect(await bodyOf(kernel, new Request({ method: 'PATCH', url: '/profile' }))).toBe('update')
    expect(await bodyOf(kernel, new Request({ method: 'DELETE', url: '/profile' }))).toBe('destroy')
  })

  it('honors the enclosing group prefix', () => {
    const router = new Router()
    router.group({ prefix: '/admin' }, (r) => {
      r.singleton('settings', ProfileController)
    })
    expect(router.match('GET', '/admin/settings').type).toBe('matched')
  })
})

describe('Router.apiSingleton', () => {
  it('registers only show and update', () => {
    const router = new Router()
    router.apiSingleton('avatar', ProfileController)
    const names = router.getRoutes().map((route) => route.getName())
    expect(names).toEqual(['avatar.show', 'avatar.update'])
  })

  it('supports destroyable() like the full singleton', () => {
    const router = new Router()
    router.apiSingleton('avatar', ProfileController).destroyable()
    const names = router.getRoutes().map((route) => route.getName())
    expect(names).toEqual(['avatar.show', 'avatar.update', 'avatar.destroy'])
  })
})

import { describe, expect, it } from 'vitest'

import { VERSION } from '.'

import type {
  Arrayable,
  Authenticatable,
  CacheRepository,
  CacheStore,
  Cast,
  CastEncrypter,
  Container,
  Disk,
  Encrypter,
  Guard,
  HasErrorBag,
  HasHttpStatus,
  Hasher,
  Identifier,
  JobMiddleware,
  Jsonable,
  MailableContract,
  Mailer,
  Newable,
  Objectable,
  Queueable,
  QueueJob,
  Rememberable,
  Renderable,
  Renderable as RenderableAlias,
  ShouldQueue,
  StatefulGuard,
  UserProvider,
} from '.'

describe('@plinthjs/contracts barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
  })
})

describe('support contracts are usable', () => {
  it('Arrayable yields a typed array', () => {
    const arrayable: Arrayable<number> = { toArray: () => [1, 2, 3] }
    expect(arrayable.toArray()).toEqual([1, 2, 3])
  })

  it('Objectable yields a typed record', () => {
    const objectable: Objectable<string> = { toObject: () => ({ a: 'x' }) }
    expect(objectable.toObject()).toEqual({ a: 'x' })
  })

  it('Jsonable returns a JSON-safe value', () => {
    const jsonable: Jsonable = { toJSON: () => ({ ok: true }) }
    expect(jsonable.toJSON()).toEqual({ ok: true })
  })

  it('Renderable renders to a string', () => {
    const renderable: RenderableAlias = { render: () => '<p>hi</p>' }
    const alsoRenderable: Renderable = renderable
    expect(alsoRenderable.render()).toBe('<p>hi</p>')
  })
})

describe('http error contracts are usable', () => {
  it('HasHttpStatus carries a status', () => {
    const error: HasHttpStatus = { status: 422 }
    expect(error.status).toBe(422)
  })

  it('HasErrorBag carries a field bag', () => {
    const error: HasErrorBag = { errors: { email: ['required'] } }
    expect(error.errors['email']).toEqual(['required'])
  })

  it('an error may implement both', () => {
    const error: HasHttpStatus & HasErrorBag = { status: 422, errors: { name: ['taken'] } }
    expect(error.status).toBe(422)
    expect(error.errors['name']).toEqual(['taken'])
  })
})

describe('hashing and encryption contracts are usable', () => {
  it('Hasher hashes, checks, and reports rehash', () => {
    const hasher: Hasher = {
      make: (value) => `hash:${value}`,
      check: (value, hash) => hash === `hash:${value}`,
      needsRehash: () => false,
    }
    const hash = hasher.make('secret')
    expect(hasher.check('secret', hash)).toBe(true)
    expect(hasher.needsRehash(hash)).toBe(false)
  })

  it('Encrypter round-trips a value through strings', () => {
    const encrypter: Encrypter = {
      encrypt: (value) => JSON.stringify(value),
      decrypt: (payload) => JSON.parse(payload),
    }
    const payload = encrypter.encrypt({ id: 1 })
    expect(encrypter.decrypt(payload)).toEqual({ id: 1 })
  })
})

describe('auth contracts are usable', () => {
  const user: Authenticatable & Rememberable = {
    getAuthIdentifier: () => 1,
    getAuthIdentifierName: () => 'id',
    getAuthPassword: () => 'hashed',
    getRememberToken: () => null,
    setRememberToken: () => {},
  }

  it('Authenticatable exposes its identity', () => {
    expect(user.getAuthIdentifier()).toBe(1)
    expect(user.getAuthIdentifierName()).toBe('id')
    expect(user.getAuthPassword()).toBe('hashed')
  })

  it('Rememberable exposes its token', () => {
    expect(user.getRememberToken()).toBeNull()
  })

  it('UserProvider retrieves and validates users', async () => {
    const provider: UserProvider = {
      retrieveById: async () => user,
      retrieveByToken: async () => null,
      updateRememberToken: async () => {},
      retrieveByCredentials: async () => user,
      validateCredentials: async () => true,
    }
    expect(await provider.retrieveById(1)).toBe(user)
    expect(await provider.validateCredentials(user, { password: 'x' })).toBe(true)
  })

  it('Guard and StatefulGuard expose the auth lifecycle', async () => {
    const guard: StatefulGuard = {
      check: async () => true,
      guest: async () => false,
      user: async () => user,
      id: async () => 1,
      validate: async () => true,
      setUser: () => {},
      attempt: async () => true,
      once: async () => true,
      login: () => {},
      loginUsingId: async () => user,
      logout: () => {},
    }
    const readOnly: Guard = guard
    expect(await readOnly.check()).toBe(true)
    expect(await guard.attempt({ email: 'a@b.com', password: 'x' })).toBe(true)
  })
})

describe('cache contracts are usable', () => {
  it('CacheStore is the minimal surface', async () => {
    const backing = new Map<string, unknown>()
    const store: CacheStore = {
      get: async <T>(key: string) => (backing.get(key) ?? null) as T | null,
      put: async (key, value) => {
        backing.set(key, value)
        return true
      },
      forever: async (key, value) => {
        backing.set(key, value)
        return true
      },
      forget: async (key) => backing.delete(key),
      flush: async () => {
        backing.clear()
        return true
      },
    }
    await store.put('k', 1)
    expect(await store.get<number>('k')).toBe(1)
    const repo: CacheStore = store
    expect(await repo.forget('k')).toBe(true)
  })

  it('CacheRepository adds remember on top', async () => {
    let computed = 0
    const repo: CacheRepository = {
      get: async () => null,
      put: async () => true,
      forever: async () => true,
      forget: async () => true,
      flush: async () => true,
      has: async () => false,
      add: async () => true,
      increment: async (_key, by = 1) => by,
      decrement: async (_key, by = 1) => -by,
      pull: async () => null,
      remember: async (_key, _ttl, callback) => {
        computed += 1
        return callback()
      },
      rememberForever: async (_key, callback) => callback(),
    }
    expect(await repo.remember('k', 60, () => 42)).toBe(42)
    expect(computed).toBe(1)
  })
})

describe('queue contracts are usable', () => {
  it('QueueJob runs and may carry middleware', async () => {
    const calls: string[] = []
    const logging: JobMiddleware = async (_job, next) => {
      calls.push('before')
      await next()
      calls.push('after')
    }
    const job: QueueJob & ShouldQueue = {
      tries: 3,
      handle: () => {
        calls.push('handle')
      },
      middleware: () => [logging],
    }
    const queueable: Queueable = job
    const [first] = queueable.middleware?.() ?? []
    await first?.(job, async () => {
      await Promise.resolve(job.handle())
    })
    expect(calls).toEqual(['before', 'handle', 'after'])
    expect(job.tries).toBe(3)
  })
})

describe('mail contracts are usable', () => {
  it('Mailer sends a MailableContract', async () => {
    const sent: MailableContract[] = []
    const mailable: MailableContract = {
      build: () => {},
      render: () => '<p>mail</p>',
    }
    const mailer: Mailer = {
      send: async (m) => {
        m.build()
        sent.push(m)
      },
    }
    await mailer.send(mailable)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.render()).toBe('<p>mail</p>')
  })
})

describe('filesystem contract is usable', () => {
  it('Disk reads, writes, and lists', async () => {
    const files = new Map<string, string>()
    const disk: Disk = {
      get: async (path) => files.get(path) ?? '',
      put: async (path, contents) => {
        files.set(path, contents)
        return true
      },
      exists: async (path) => files.has(path),
      delete: async (path) => files.delete(path),
      files: async () => [...files.keys()],
    }
    await disk.put('a.txt', 'x')
    expect(await disk.get('a.txt')).toBe('x')
    expect(await disk.exists('a.txt')).toBe(true)
    expect(await disk.files()).toEqual(['a.txt'])
  })
})

describe('container contract is usable', () => {
  it('Container binds, resolves, and reports bindings', () => {
    const token: Identifier<{ name: string }> = 'service'
    const bindings = new Map<Identifier, unknown>()
    const container: Container = {
      bind: (id) => bindings.set(id, { name: 'svc' }),
      singleton: (id) => bindings.set(id, { name: 'svc' }),
      make: <T>(id: Identifier<T>) => bindings.get(id) as T,
      bound: (id) => bindings.has(id),
    }
    container.bind(token)
    expect(container.bound(token)).toBe(true)
    expect(container.make<{ name: string }>(token).name).toBe('svc')
  })

  it('Newable describes a constructable class', () => {
    class Widget {
      readonly kind = 'widget'
    }
    const ctor: Newable<Widget> = Widget
    expect(new ctor().kind).toBe('widget')
  })
})

describe('cast contracts are usable', () => {
  it('Cast transforms values on get/set', () => {
    const upper: Cast = {
      get: (value) => String(value).toUpperCase(),
      set: (value) => String(value).toLowerCase(),
    }
    expect(upper.get('hi', {})).toBe('HI')
    expect(upper.set('HI', {})).toBe('hi')
  })

  it('CastEncrypter is the minimal encrypt/decrypt surface', () => {
    const encrypter: CastEncrypter = {
      encrypt: (value) => `enc:${JSON.stringify(value)}`,
      decrypt: (payload) => JSON.parse(payload.replace('enc:', '')),
    }
    expect(encrypter.decrypt(encrypter.encrypt({ a: 1 }))).toEqual({ a: 1 })
  })
})

import { describe, expect, it } from 'vitest'

import { AuthorizationError, Gate } from './gate'
import { Response } from './response'

import type { Policy } from './gate'

interface User {
  id: number
  isAdmin: boolean
}

const admin: User = { id: 1, isAdmin: true }
const member: User = { id: 2, isAdmin: false }

/** A simple owned resource used to exercise ability arguments and policies. */
class Post {
  constructor(public readonly authorId: number) {}
}

describe('Gate', () => {
  describe('define + allows/denies/check', () => {
    it('allows when the boolean callback returns true', () => {
      const gate = new Gate<User>()
      gate.define('view-dashboard', () => true)
      expect(gate.allows('view-dashboard', member)).toBe(true)
    })

    it('denies when the boolean callback returns false', () => {
      const gate = new Gate<User>()
      gate.define('view-dashboard', () => false)
      expect(gate.denies('view-dashboard', member)).toBe(true)
      expect(gate.allows('view-dashboard', member)).toBe(false)
    })

    it('check is an alias of allows', () => {
      const gate = new Gate<User>()
      gate.define('view-dashboard', () => true)
      expect(gate.check('view-dashboard', member)).toBe(true)
    })

    it('passes extra arguments to the callback', () => {
      const gate = new Gate<User>()
      gate.define('edit-post', (user, post: Post) => user.id === post.authorId)
      expect(gate.allows('edit-post', member, new Post(2))).toBe(true)
      expect(gate.allows('edit-post', member, new Post(99))).toBe(false)
    })

    it('passes the user into the callback', () => {
      const gate = new Gate<User>()
      gate.define('be-admin', (user) => user.isAdmin)
      expect(gate.allows('be-admin', admin)).toBe(true)
      expect(gate.allows('be-admin', member)).toBe(false)
    })

    it('denies an undefined ability', () => {
      const gate = new Gate<User>()
      expect(gate.denies('does-not-exist', member)).toBe(true)
    })

    it('redefining an ability replaces the callback', () => {
      const gate = new Gate<User>()
      gate.define('toggle', () => false)
      gate.define('toggle', () => true)
      expect(gate.allows('toggle', member)).toBe(true)
    })

    it('returns the gate for chaining', () => {
      const gate = new Gate<User>()
      expect(gate.define('a', () => true)).toBe(gate)
    })
  })

  describe('Response from callbacks', () => {
    it('honors an allowing Response', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => Response.allow('ok'))
      expect(gate.allows('edit', member)).toBe(true)
    })

    it('honors a denying Response', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => Response.deny('nope'))
      expect(gate.denies('edit', member)).toBe(true)
    })

    it('inspect returns the raw allowing Response with its message', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => Response.allow('welcome'))
      const response = gate.inspect('edit', member)
      expect(response.allowed()).toBe(true)
      expect(response.message()).toBe('welcome')
    })

    it('inspect returns the raw denying Response with message and code', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => Response.deny('not yours', 'NOT_OWNER'))
      const response = gate.inspect('edit', member)
      expect(response.denied()).toBe(true)
      expect(response.message()).toBe('not yours')
      expect(response.code()).toBe('NOT_OWNER')
    })

    it('inspect normalizes a boolean true into an allowing Response', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      expect(gate.inspect('edit', member).allowed()).toBe(true)
    })

    it('inspect normalizes a boolean false into a denying Response', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      expect(gate.inspect('edit', member).denied()).toBe(true)
    })

    it('inspect denies an undefined ability', () => {
      const gate = new Gate<User>()
      expect(gate.inspect('missing', member).denied()).toBe(true)
    })
  })

  describe('before hooks', () => {
    it('short-circuits with an allowing boolean before the ability runs', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      gate.before((user) => (user?.isAdmin ? true : undefined))
      expect(gate.allows('edit', admin)).toBe(true)
    })

    it('short-circuits with a denying boolean', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      gate.before(() => false)
      expect(gate.denies('edit', member)).toBe(true)
    })

    it('short-circuits with a Response', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      gate.before(() => Response.deny('banned', 'BANNED'))
      const response = gate.inspect('edit', member)
      expect(response.denied()).toBe(true)
      expect(response.code()).toBe('BANNED')
    })

    it('defers to the ability when returning undefined', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      gate.before((): undefined => {})
      expect(gate.allows('edit', member)).toBe(true)
    })

    it('runs in registration order and the first decision wins', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      const order: number[] = []
      gate.before((): undefined => {
        order.push(1)
      })
      gate.before(() => {
        order.push(2)
        return false
      })
      gate.before(() => {
        order.push(3)
        return true
      })
      expect(gate.denies('edit', member)).toBe(true)
      expect(order).toEqual([1, 2])
    })

    it('receives the ability name and args', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      let seen: { ability: string; args: unknown[] } | null = null
      gate.before((_user, ability, args): undefined => {
        seen = { ability, args }
      })
      gate.allows('edit', member, 'extra', 42)
      expect(seen).toEqual({ ability: 'edit', args: ['extra', 42] })
    })
  })

  describe('after hooks', () => {
    it('supplies a verdict when no ability is defined', () => {
      const gate = new Gate<User>()
      gate.after(() => true)
      expect(gate.allows('anything', member)).toBe(true)
    })

    it('does not run when an ability already decided', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      let ran = false
      gate.after(() => {
        ran = true
        return true
      })
      expect(gate.denies('edit', member)).toBe(true)
      expect(ran).toBe(false)
    })

    it('does not run when a before hook decided', () => {
      const gate = new Gate<User>()
      let ran = false
      gate.before(() => true)
      gate.after(() => {
        ran = true
        return false
      })
      expect(gate.allows('edit', member)).toBe(true)
      expect(ran).toBe(false)
    })

    it('falls through to a denial when every after hook abstains', () => {
      const gate = new Gate<User>()
      gate.after((): undefined => {})
      expect(gate.denies('anything', member)).toBe(true)
    })

    it('can supply a denying Response with a code', () => {
      const gate = new Gate<User>()
      gate.after(() => Response.deny('default deny', 418))
      const response = gate.inspect('anything', member)
      expect(response.denied()).toBe(true)
      expect(response.code()).toBe(418)
    })
  })

  describe('guests', () => {
    it('denies a null user at a defined ability', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      expect(gate.denies('edit', null)).toBe(true)
    })

    it('denies an undefined user at a defined ability', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      expect(gate.denies('edit')).toBe(true)
    })

    it('allows a guest when a before hook grants access', () => {
      const gate = new Gate<User>()
      gate.define('view-public', () => false)
      gate.before((user) => (user === null ? true : undefined))
      expect(gate.allows('view-public', null)).toBe(true)
    })

    it('lets a before hook inspect the guest user', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      let sawGuest = false
      gate.before((user): undefined => {
        if (user === undefined) sawGuest = true
      })
      gate.denies('edit')
      expect(sawGuest).toBe(true)
    })
  })

  describe('any / none', () => {
    it('any is true when at least one ability is allowed', () => {
      const gate = new Gate<User>()
      gate.define('a', () => false)
      gate.define('b', () => true)
      expect(gate.any(['a', 'b'], member)).toBe(true)
    })

    it('any is false when every ability is denied', () => {
      const gate = new Gate<User>()
      gate.define('a', () => false)
      gate.define('b', () => false)
      expect(gate.any(['a', 'b'], member)).toBe(false)
    })

    it('none is true when every ability is denied', () => {
      const gate = new Gate<User>()
      gate.define('a', () => false)
      gate.define('b', () => false)
      expect(gate.none(['a', 'b'], member)).toBe(true)
    })

    it('none is false when at least one ability is allowed', () => {
      const gate = new Gate<User>()
      gate.define('a', () => true)
      gate.define('b', () => false)
      expect(gate.none(['a', 'b'], member)).toBe(false)
    })

    it('any forwards extra arguments', () => {
      const gate = new Gate<User>()
      gate.define('edit', (user, post: Post) => user.id === post.authorId)
      expect(gate.any(['edit'], member, new Post(2))).toBe(true)
      expect(gate.any(['edit'], member, new Post(99))).toBe(false)
    })
  })

  describe('authorize', () => {
    it('returns the allowing Response when permitted', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => Response.allow('ok'))
      const response = gate.authorize('edit', member)
      expect(response.allowed()).toBe(true)
      expect(response.message()).toBe('ok')
    })

    it('throws AuthorizationError when denied', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      expect(() => gate.authorize('edit', member)).toThrow(AuthorizationError)
    })

    it('carries the denying message and code on the error', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => Response.deny('not yours', 'NOT_OWNER'))
      try {
        gate.authorize('edit', member)
        expect.unreachable('authorize should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorizationError)
        const authError = error as AuthorizationError
        expect(authError.message).toBe('not yours')
        expect(authError.code).toBe('NOT_OWNER')
        expect(authError.response.denied()).toBe(true)
      }
    })

    it('uses a default message when the denial has none', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      try {
        gate.authorize('edit', member)
        expect.unreachable('authorize should have thrown')
      } catch (error) {
        expect((error as AuthorizationError).message).toBe('This action is unauthorized.')
      }
    })

    it('throws for a guest user', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      expect(() => gate.authorize('edit', null)).toThrow(AuthorizationError)
    })

    it('carries a 403 status so @plinthjs/http renders a Forbidden', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      try {
        gate.authorize('edit', member)
        expect.unreachable('authorize should have thrown')
      } catch (error) {
        expect((error as AuthorizationError).status).toBe(403)
      }
    })
  })

  describe('policies', () => {
    it('resolves an ability via a policy keyed by constructor', () => {
      const gate = new Gate<User>()
      gate.policy(Post, {
        update: (user, post: Post) => user.id === post.authorId,
      })
      expect(gate.allows('update', member, new Post(2))).toBe(true)
      expect(gate.allows('update', member, new Post(99))).toBe(false)
    })

    it('resolves an ability via a policy keyed by string tag', () => {
      const gate = new Gate<User>()
      gate.policy('post', {
        publish: (user) => user.isAdmin,
      })
      expect(gate.allows('publish', admin, 'post')).toBe(true)
      expect(gate.allows('publish', member, 'post')).toBe(false)
    })

    it('prefers a directly defined ability over a policy', () => {
      const gate = new Gate<User>()
      gate.define('update', () => true)
      gate.policy(Post, { update: () => false })
      expect(gate.allows('update', member, new Post(1))).toBe(true)
    })

    it('forwards extra args after the resource to the policy method', () => {
      const gate = new Gate<User>()
      gate.policy(Post, {
        moveTo: (_user, post: Post, targetId: unknown) => post.authorId === targetId,
      })
      expect(gate.allows('moveTo', member, new Post(5), 5)).toBe(true)
      expect(gate.allows('moveTo', member, new Post(5), 6)).toBe(false)
    })

    it('honors a Response returned by a policy method', () => {
      const gate = new Gate<User>()
      gate.policy(Post, {
        delete: () => Response.deny('cannot delete', 'LOCKED'),
      })
      const response = gate.inspect('delete', admin, new Post(1))
      expect(response.denied()).toBe(true)
      expect(response.code()).toBe('LOCKED')
    })

    it('denies when the policy lacks the ability method', () => {
      const gate = new Gate<User>()
      gate.policy(Post, { update: () => true })
      expect(gate.denies('archive', member, new Post(1))).toBe(true)
    })

    it('denies when no policy matches the resource', () => {
      const gate = new Gate<User>()
      gate.policy(Post, { update: () => true })
      expect(gate.denies('update', member, 'unregistered-tag')).toBe(true)
    })

    it('denies a guest at a policy ability', () => {
      const gate = new Gate<User>()
      gate.policy(Post, { update: () => true })
      expect(gate.denies('update', null, new Post(1))).toBe(true)
    })

    it('keeps `this` bound inside a class-based policy instance', () => {
      class PostPolicy {
        private readonly tag: string = 'post-policy'
        update(_user: User, post: Post): boolean {
          return this.tag === 'post-policy' && post.authorId > 0
        }
      }
      const gate = new Gate<User>()
      gate.policy(Post, new PostPolicy() as unknown as Policy<User>)
      expect(gate.allows('update', member, new Post(1))).toBe(true)
    })
  })

  describe('forUser', () => {
    it('binds a default user so it can be omitted', () => {
      const gate = new Gate<User>()
      gate.define('edit', (user) => user.id === member.id)
      const bound = gate.forUser(member)
      expect(bound.allows('edit')).toBe(true)
    })

    it('mirrors abilities registered before binding', () => {
      const gate = new Gate<User>()
      gate.define('a', () => true)
      const bound = gate.forUser(member)
      expect(bound.allows('a')).toBe(true)
    })

    it('mirrors abilities registered after binding', () => {
      const gate = new Gate<User>()
      const bound = gate.forUser(member)
      gate.define('later', () => true)
      expect(bound.allows('later')).toBe(true)
    })

    it('binds a guest which is denied at defined abilities', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => true)
      const bound = gate.forUser(null)
      expect(bound.denies('edit')).toBe(true)
    })

    it('an explicit user overrides the bound default', () => {
      const gate = new Gate<User>()
      gate.define('be-admin', (user) => user.isAdmin)
      const bound = gate.forUser(member)
      expect(bound.allows('be-admin', admin)).toBe(true)
      expect(bound.allows('be-admin')).toBe(false)
    })

    it('authorize on a bound gate throws for a denial', () => {
      const gate = new Gate<User>()
      gate.define('edit', () => false)
      const bound = gate.forUser(member)
      expect(() => bound.authorize('edit')).toThrow(AuthorizationError)
    })
  })

  describe('resource', () => {
    it('registers the standard CRUD abilities under the name', () => {
      const gate = new Gate<User>()
      gate.resource('posts', {
        viewAny: () => true,
        view: (user, post: Post) => user.id === post.authorId,
        create: (user) => user.isAdmin,
        update: (user, post: Post) => user.id === post.authorId,
        delete: (user) => user.isAdmin,
      })
      expect(gate.allows('posts.viewAny', member)).toBe(true)
      expect(gate.allows('posts.view', member, new Post(2))).toBe(true)
      expect(gate.allows('posts.view', member, new Post(99))).toBe(false)
      expect(gate.allows('posts.create', admin)).toBe(true)
      expect(gate.allows('posts.create', member)).toBe(false)
      expect(gate.allows('posts.update', member, new Post(2))).toBe(true)
      expect(gate.allows('posts.delete', admin)).toBe(true)
    })

    it('skips abilities the policy does not implement', () => {
      const gate = new Gate<User>()
      gate.resource('posts', { view: () => true })
      expect(gate.allows('posts.view', member)).toBe(true)
      // `update` was not on the policy, so no ability was defined and it denies.
      expect(gate.denies('posts.update', member, new Post(1))).toBe(true)
    })

    it('honors a custom ability list', () => {
      const gate = new Gate<User>()
      gate.resource('posts', { publish: (user) => user.isAdmin }, ['publish'])
      expect(gate.allows('posts.publish', admin)).toBe(true)
      expect(gate.allows('posts.publish', member)).toBe(false)
      // The default CRUD abilities are not registered when a custom list is given.
      expect(gate.denies('posts.viewAny', admin)).toBe(true)
    })

    it('keeps `this` bound on a class-based policy', () => {
      class PostPolicy {
        private readonly floor: number = 0
        view(_user: User, post: Post): boolean {
          return post.authorId > this.floor
        }
      }
      const gate = new Gate<User>()
      gate.resource('posts', new PostPolicy() as unknown as Policy<User>)
      expect(gate.allows('posts.view', member, new Post(1))).toBe(true)
      expect(gate.allows('posts.view', member, new Post(0))).toBe(false)
    })

    it('denies a guest at a resource ability', () => {
      const gate = new Gate<User>()
      gate.resource('posts', { viewAny: () => true })
      expect(gate.denies('posts.viewAny', null)).toBe(true)
    })

    it('returns the gate for chaining', () => {
      const gate = new Gate<User>()
      expect(gate.resource('posts', { view: () => true })).toBe(gate)
    })
  })

  describe('getPolicyFor', () => {
    it('finds a policy registered by constructor via an instance', () => {
      const gate = new Gate<User>()
      const policy: Policy<User> = { update: () => true }
      gate.policy(Post, policy)
      expect(gate.getPolicyFor(new Post(1))).toBe(policy)
    })

    it('finds a policy registered by constructor via the class', () => {
      const gate = new Gate<User>()
      const policy: Policy<User> = { update: () => true }
      gate.policy(Post, policy)
      expect(gate.getPolicyFor(Post)).toBe(policy)
    })

    it('finds a policy registered by string tag', () => {
      const gate = new Gate<User>()
      const policy: Policy<User> = { publish: () => true }
      gate.policy('post', policy)
      expect(gate.getPolicyFor('post')).toBe(policy)
    })

    it('returns undefined when no policy is registered', () => {
      const gate = new Gate<User>()
      expect(gate.getPolicyFor(new Post(1))).toBeUndefined()
      expect(gate.getPolicyFor('missing')).toBeUndefined()
      expect(gate.getPolicyFor(null)).toBeUndefined()
    })
  })
})

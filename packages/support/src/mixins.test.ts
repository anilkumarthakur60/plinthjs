import { describe, expect, it } from 'vitest'

import { Conditionable, Macroable, Tappable } from './mixins'

describe('mixins', () => {
  describe('Tappable', () => {
    class Box extends Tappable() {
      constructor(public value = 0) {
        super()
      }
    }
    it('runs the callback and returns this', () => {
      const box = new Box(1)
      const seen: Box[] = []
      const returned = box.tap((b) => seen.push(b))
      expect(returned).toBe(box)
      expect(seen[0]).toBe(box)
    })
  })

  describe('Conditionable', () => {
    class Builder extends Conditionable() {
      clauses: string[] = []
      add(c: string): this {
        this.clauses.push(c)
        return this
      }
    }
    it('applies when truthy, skips when falsy', () => {
      const b = new Builder()
      b.when(true, (self) => self.add('a'))
      b.when(false, (self) => self.add('b'))
      b.unless(false, (self) => self.add('c'))
      expect(b.clauses).toEqual(['a', 'c'])
    })
    it('passes the resolved condition value', () => {
      const b = new Builder()
      b.when(
        () => 'x',
        (self, value) => self.add(String(value)),
      )
      expect(b.clauses).toEqual(['x'])
    })
  })

  describe('Macroable', () => {
    it('installs methods at runtime', () => {
      class Repo extends Macroable() {}
      Repo.macro('shout', function (this: Repo, msg: string) {
        return msg.toUpperCase()
      })
      expect(Repo.hasMacro('shout')).toBe(true)
      // biome-ignore lint/suspicious/noExplicitAny: dynamic macro access in a test.
      expect((new Repo() as any).shout('hi')).toBe('HI')
    })

    it('mixin installs many at once', () => {
      class Repo extends Macroable() {}
      Repo.mixin({
        a() {
          return 'a'
        },
        b() {
          return 'b'
        },
      })
      // biome-ignore lint/suspicious/noExplicitAny: dynamic macro access in a test.
      const r = new Repo() as any
      expect([r.a(), r.b()]).toEqual(['a', 'b'])
    })
  })

  it('composes: Conditionable(Tappable())', () => {
    class Combo extends Conditionable(Tappable()) {
      log: string[] = []
    }
    const c = new Combo()
    c.tap((self) => self.log.push('tap'))
    c.when(true, (self) => {
      self.log.push('when')
      return self
    })
    expect(c.log).toEqual(['tap', 'when'])
  })
})

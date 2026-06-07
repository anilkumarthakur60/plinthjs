import { describe, expect, it } from 'vitest'

import { compile } from './compiler'
import { ViewEngine } from './engine'

const render = (template: string, data: Record<string, unknown> = {}): string =>
  compile(template)(data)

describe('@isset / @endisset', () => {
  it('renders when the value is set (even when falsy)', () => {
    expect(render('@isset(x)Y@endisset', { x: 0 })).toBe('Y')
    expect(render('@isset(x)Y@endisset', { x: '' })).toBe('Y')
    expect(render('@isset(x)Y@endisset', { x: false })).toBe('Y')
  })

  it('skips when the value is undefined or null', () => {
    expect(render('@isset(x)Y@endisset', {})).toBe('')
    expect(render('@isset(x)Y@endisset', { x: null })).toBe('')
  })

  it('works on nested paths', () => {
    expect(render('@isset(user.name)hi@endisset', { user: { name: 'A' } })).toBe('hi')
    expect(render('@isset(user.name)hi@endisset', { user: {} })).toBe('')
  })
})

describe('@empty / @endempty', () => {
  it('renders for empty-ish values', () => {
    for (const value of [undefined, null, false, 0, '', [], {}]) {
      expect(render('@empty(x)E@endempty', { x: value })).toBe('E')
    }
  })

  it('skips for non-empty values', () => {
    for (const value of ['a', 1, true, [1], { a: 1 }]) {
      expect(render('@empty(x)E@endempty', { x: value })).toBe('')
    }
  })

  it('pairs with @isset as the Blade idiom', () => {
    const template = '@isset(x)set@endisset@empty(x)empty@endempty'
    expect(render(template, { x: 'v' })).toBe('set')
    expect(render(template, {})).toBe('empty')
  })
})

describe('@switch / @case / @break / @default / @endswitch', () => {
  const template = '@switch(n)@case(1)one@break@case(2)two@break@default other@endswitch'

  it('matches a case', () => {
    expect(render(template, { n: 1 })).toBe('one')
    expect(render(template, { n: 2 })).toBe('two')
  })

  it('falls through to @default', () => {
    expect(render(template, { n: 9 })).toBe(' other')
  })

  it('ignores whitespace between @switch and the first @case', () => {
    expect(render('@switch(n)\n  @case(1)one@break@endswitch', { n: 1 })).toBe('one')
  })

  it('matches string cases and interpolates inside a case', () => {
    const t = '@switch(role)@case("admin")<b>{{ name }}</b>@break@default guest@endswitch'
    expect(render(t, { role: 'admin', name: '<x>' })).toBe('<b>&lt;x&gt;</b>')
    expect(render(t, { role: 'user' })).toBe(' guest')
  })
})

describe('@once / @endonce', () => {
  it('renders a block at most once per render pass', () => {
    const views = new ViewEngine()
      .register('child', '@once<style>x</style>@endonce')
      .register('page', '@include("child")@include("child")@include("child")')
    expect(views.render('page')).toBe('<style>x</style>')
  })

  it('renders again on a fresh render pass', () => {
    const views = new ViewEngine()
      .register('child', '@once<i>ONE</i>@endonce')
      .register('page', '@include("child")@include("child")')
    expect(views.render('page')).toBe('<i>ONE</i>')
    expect(views.render('page')).toBe('<i>ONE</i>')
  })

  it('tracks distinct @once blocks independently', () => {
    expect(render('@once<a>@endonce@once<b>@endonce')).toBe('<a><b>')
  })

  it('renders a lone @once block once', () => {
    expect(render('@once <x> @endonce')).toBe(' <x> ')
  })
})

describe('@error / @enderror', () => {
  it('renders and exposes $message from a plain errors map', () => {
    expect(
      render('@error("email")<span>{{ $message }}</span>@enderror', {
        errors: { email: 'Required' },
      }),
    ).toBe('<span>Required</span>')
  })

  it('uses the first message when the field holds an array', () => {
    expect(
      render('@error("email"){{ $message }}@enderror', {
        errors: { email: ['First', 'Second'] },
      }),
    ).toBe('First')
  })

  it('skips when there is no error for the field', () => {
    expect(render('@error("email")x@enderror', { errors: {} })).toBe('')
    expect(render('@error("email")x@enderror', {})).toBe('')
  })

  it('supports a MessageBag-like errors object (has/first)', () => {
    const errors = {
      has: (field: string): boolean => field === 'email',
      first: (field: string): string | undefined => (field === 'email' ? 'Bad' : undefined),
    }
    expect(render('@error("email"){{ $message }}@enderror', { errors })).toBe('Bad')
    expect(render('@error("name"){{ $message }}@enderror', { errors })).toBe('')
  })

  it('escapes the exposed $message', () => {
    expect(render('@error("x"){{ $message }}@enderror', { errors: { x: '<i>oops</i>' } })).toBe(
      '&lt;i&gt;oops&lt;/i&gt;',
    )
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'

import { compile } from './compiler'
import { ViewEngine } from './engine'

const render = (template: string, data: Record<string, unknown> = {}): string =>
  compile(template)(data)

describe('@csrf', () => {
  it('emits a hidden _token input from the csrf view variable', () => {
    expect(render('@csrf', { csrf: 'tok-123' })).toBe(
      '<input type="hidden" name="_token" value="tok-123">',
    )
  })

  it('escapes the token', () => {
    expect(render('@csrf', { csrf: '"><script>' })).toBe(
      '<input type="hidden" name="_token" value="&quot;&gt;&lt;script&gt;">',
    )
  })

  it('renders an empty value when no csrf variable is set', () => {
    expect(render('@csrf')).toBe('<input type="hidden" name="_token" value="">')
  })
})

describe('@method', () => {
  it('emits a hidden _method input for form method spoofing', () => {
    expect(render("@method('PUT')")).toBe('<input type="hidden" name="_method" value="PUT">')
    expect(render('@method(verb)', { verb: 'DELETE' })).toBe(
      '<input type="hidden" name="_method" value="DELETE">',
    )
  })
})

describe('@auth / @elseauth / @endauth and @guest / @elseguest / @endguest', () => {
  it('gates on the truthiness of the user view variable', () => {
    const template = '@auth in@else out@endauth'
    expect(render(template, { user: { id: 1 } })).toBe(' in')
    expect(render(template, {})).toBe(' out')
    expect(render(template, { user: null })).toBe(' out')
  })

  it('@guest is the inverse of @auth', () => {
    const template = '@guest anon@else known@endguest'
    expect(render(template, {})).toBe(' anon')
    expect(render(template, { user: 'ada' })).toBe(' known')
  })

  it('@elseguest re-checks the guest state, as Blade does for another guard', () => {
    const template = '@guest anon@elseguest known@endguest'
    expect(render(template, {})).toBe(' anon')
    expect(render(template, { user: 'ada' })).toBe('')
  })

  it('@elseauth opens an authenticated branch', () => {
    const template = '@guest g@elseauth a@endguest'
    expect(render(template, { user: 1 })).toBe(' a')
    expect(render(template, {})).toBe(' g')
  })
})

const can = (ability: unknown, arg?: unknown): boolean =>
  ability === 'edit' && (arg === undefined || arg === 'post-1')

describe('@can / @elsecan / @cannot / @canany', () => {
  it('calls the can(ability, ...args) view function', () => {
    expect(render("@can('edit')yes@endcan", { can })).toBe('yes')
    expect(render("@can('delete')yes@endcan", { can })).toBe('')
    expect(render("@can('edit', post)yes@endcan", { can, post: 'post-1' })).toBe('yes')
    expect(render("@can('edit', post)yes@endcan", { can, post: 'post-2' })).toBe('')
  })

  it('denies everything when no can function is provided', () => {
    expect(render("@can('edit')yes@elsecan('view')maybe@else no@endcan", {})).toBe(' no')
  })

  it('supports @elsecan and @else branches', () => {
    const template = "@can('delete')d@elsecan('edit')e@else n@endcan"
    expect(render(template, { can })).toBe('e')
    expect(render(template, { can: () => false })).toBe(' n')
  })

  it('@cannot and @elsecannot invert the check', () => {
    expect(render("@cannot('delete')blocked@endcannot", { can })).toBe('blocked')
    expect(render("@cannot('edit')blocked@endcannot", { can })).toBe('')
    expect(render("@can('edit')e@elsecannot('edit')x@endcan", { can: () => false })).toBe('x')
  })

  it('@canany passes when any of the abilities is granted', () => {
    expect(render("@canany(['delete', 'edit'])any@endcanany", { can })).toBe('any')
    expect(render("@canany(['delete', 'view'])any@else none@endcanany", { can })).toBe(' none')
    expect(render("@canany(['delete', 'edit'], post)any@endcanany", { can, post: 'post-1' })).toBe(
      'any',
    )
  })
})

describe('@json', () => {
  it('encodes a value as JSON', () => {
    expect(render('@json(v)', { v: { a: 1, b: [true, null] } })).toBe('{"a":1,"b":[true,null]}')
  })

  it('escapes HTML-significant characters into unicode sequences', () => {
    expect(render('@json(v)', { v: '</script>' })).toBe(
      String.raw`"\u003C\u002Fscript\u003E"`.replaceAll(String.raw`\u002F`, '/'),
    )
    expect(render('@json(v)', { v: 'a&b' })).toBe(String.raw`"a\u0026b"`)
    expect(render('@json(v)', { v: "it's" })).toBe(String.raw`"it\u0027s"`)
    expect(render('@json(v)', { v: 'say "hi"' })).toBe(String.raw`"say \u0022hi\u0022"`)
  })

  it('keeps backslash escapes intact while hex-escaping quotes', () => {
    expect(render('@json(v)', { v: 'a\\' })).toBe(String.raw`"a\\"`)
  })

  it('supports a pretty-print space argument', () => {
    expect(render('@json(v, 2)', { v: { a: 1 } })).toBe('{\n  "a": 1\n}')
  })
})

describe('@js', () => {
  it('renders scalars as literals', () => {
    expect(render('@js(v)', { v: 42 })).toBe('42')
    expect(render('@js(v)', { v: true })).toBe('true')
    expect(render('@js(v)', { v: null })).toBe('null')
  })

  it('renders strings as single-quoted, attribute-safe literals', () => {
    expect(render('@js(v)', { v: 'hello' })).toBe("'hello'")
    expect(render('@js(v)', { v: '<b>' })).toBe(String.raw`'\u003Cb\u003E'`)
  })

  it('renders objects as JSON.parse expressions with no raw quotes', () => {
    const out = render('@js(v)', { v: { name: "O'Hara <b>" } })
    expect(out.startsWith("JSON.parse('")).toBe(true)
    expect(out.slice(11)).not.toContain('"')
    expect(out).not.toContain('<')

    expect(out).toContain('u0022')
  })

  it('shortcuts empty containers', () => {
    expect(render('@js(v)', { v: [] })).toBe('[]')
    expect(render('@js(v)', { v: {} })).toBe('{}')
  })
})

describe('@env / @endenv / @production', () => {
  it('matches a single environment name', () => {
    const views = new ViewEngine({ env: 'local' }).register('t', "@env('local')[dev]@endenv")
    expect(views.render('t')).toBe('[dev]')
    const prod = new ViewEngine({ env: 'production' }).register('t', "@env('local')[dev]@endenv")
    expect(prod.render('t')).toBe('')
  })

  it('matches an array of environment names', () => {
    const source = "@env(['local', 'staging'])[pre]@endenv"
    expect(new ViewEngine({ env: 'staging' }).register('t', source).render('t')).toBe('[pre]')
    expect(new ViewEngine({ env: 'production' }).register('t', source).render('t')).toBe('')
  })

  it('@production gates on the production environment', () => {
    const source = '@production[live]@endproduction'
    expect(new ViewEngine({ env: 'production' }).register('t', source).render('t')).toBe('[live]')
    expect(new ViewEngine({ env: 'local' }).register('t', source).render('t')).toBe('')
  })

  describe('default environment', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('falls back to APP_ENV, then to production', () => {
      vi.stubEnv('APP_ENV', 'staging')
      const views = new ViewEngine().register('t', "@env('staging')s@endenv")
      expect(views.render('t')).toBe('s')
    })
  })
})

const sessionAccessor = (key: string): unknown => (key === 'status' ? 'Saved!' : undefined)

describe('@session / @endsession', () => {
  it('reads from a session(key) accessor function and exposes $value', () => {
    const session = sessionAccessor
    expect(render("@session('status')<p>{{ $value }}</p>@endsession", { session })).toBe(
      '<p>Saved!</p>',
    )
    expect(render("@session('missing')x@endsession", { session })).toBe('')
  })

  it('reads from a Map', () => {
    const session = new Map([['status', 'Done']])
    expect(render("@session('status'){{ $value }}@endsession", { session })).toBe('Done')
  })

  it('reads from a plain object of flashed data', () => {
    expect(render("@session('status'){{ $value }}@endsession", { session: { status: 'OK' } })).toBe(
      'OK',
    )
  })

  it('renders nothing when there is no session or no value', () => {
    expect(render("@session('status')x@endsession", {})).toBe('')
    expect(render("@session('status')x@endsession", { session: {} })).toBe('')
  })

  it('escapes the exposed $value', () => {
    expect(
      render("@session('status'){{ $value }}@endsession", { session: { status: '<i>' } }),
    ).toBe('&lt;i&gt;')
  })
})

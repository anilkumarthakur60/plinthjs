import { describe, expect, it } from 'vitest'

import { compile } from './compiler'

const render = (template: string, data: Record<string, unknown> = {}): string =>
  compile(template)(data)

describe('@verbatim / @endverbatim', () => {
  it('emits the inner block literally, ignoring {{ }} and directives', () => {
    expect(render('@verbatim{{ x }} @if(y)z@endif@endverbatim', { x: 'NO', y: true })).toBe(
      '{{ x }} @if(y)z@endif',
    )
  })

  it('still compiles surrounding source as normal', () => {
    expect(render('a{{ x }}@verbatim{{ x }}@endverbatimb', { x: 'V' })).toBe('aV{{ x }}b')
  })

  it('handles multiple verbatim blocks', () => {
    expect(
      render('@verbatim{{ a }}@endverbatim-{{ a }}-@verbatim{{ b }}@endverbatim', { a: 'A' }),
    ).toBe('{{ a }}-A-{{ b }}')
  })

  it('preserves raw {!! !!} and comment syntax inside', () => {
    expect(render('@verbatim{!! raw !!}{{-- c --}}@endverbatim')).toBe('{!! raw !!}{{-- c --}}')
  })

  it('renders nothing for an empty verbatim block', () => {
    expect(render('x@verbatim@endverbatimy')).toBe('xy')
  })
})

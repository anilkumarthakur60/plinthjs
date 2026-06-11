import { describe, expect, it } from 'vitest'

import { compile } from './compiler'

const render = (template: string, data: Record<string, unknown> = {}): string =>
  compile(template)(data)

describe('the $loop variable (loop)', () => {
  it('exposes index (0-based) and iteration (1-based)', () => {
    expect(
      render('@foreach (items as i){{ loop.index }}/{{ loop.iteration }};@endforeach', {
        items: ['a', 'b', 'c'],
      }),
    ).toBe('0/1;1/2;2/3;')
  })

  it('exposes first and last', () => {
    expect(
      render('@foreach (items as i){{ loop.first }}-{{ loop.last }};@endforeach', {
        items: [1, 2, 3],
      }),
    ).toBe('true-false;false-false;false-true;')
  })

  it('marks a single-item loop as both first and last', () => {
    expect(
      render('@foreach (items as i){{ loop.first }}{{ loop.last }}@endforeach', {
        items: [1],
      }),
    ).toBe('truetrue')
  })

  it('exposes even and odd (odd on the 1st, 3rd, … iterations, like Laravel)', () => {
    expect(
      render('@foreach (items as i){{ loop.odd }}/{{ loop.even }};@endforeach', {
        items: [1, 2, 3],
      }),
    ).toBe('true/false;false/true;true/false;')
  })

  it('exposes count and remaining', () => {
    expect(
      render('@foreach (items as i){{ loop.count }}:{{ loop.remaining }};@endforeach', {
        items: ['x', 'y', 'z'],
      }),
    ).toBe('3:2;3:1;3:0;')
  })

  it('exposes depth and parent in nested loops', () => {
    const template =
      '@foreach (rows as row)[{{ loop.depth }}@foreach (row as cell)({{ loop.depth }}:{{ loop.parent.iteration }}:{{ cell }})@endforeach]@endforeach'
    expect(render(template, { rows: [['a', 'b'], ['c']] })).toBe('[1(2:1:a)(2:1:b)][1(2:2:c)]')
  })

  it('restores the outer loop after an inner loop ends', () => {
    const template =
      '@foreach (rows as row)@foreach (row as cell)@endforeach{{ loop.iteration }}@endforeach'
    expect(render(template, { rows: [[1], [2]] })).toBe('12')
  })

  it('is available in key => value loops', () => {
    expect(
      render('@foreach (obj as k => v){{ loop.iteration }}{{ k }}{{ v }};@endforeach', {
        obj: { a: 1, b: 2 },
      }),
    ).toBe('1a1;2b2;')
  })

  it('has no parent at the top level', () => {
    expect(render('@foreach (items as i){{ loop.parent }}@endforeach', { items: [1] })).toBe('')
  })

  it('iterates the values of a plain object in the value form', () => {
    expect(render('@foreach (obj as v){{ v }}@endforeach', { obj: { a: 1, b: 2 } })).toBe('12')
  })
})

describe('@forelse / @empty / @endforelse', () => {
  const template = '@forelse (items as i)<li>{{ i }}</li>@empty<p>None</p>@endforelse'

  it('renders the loop body when there are items', () => {
    expect(render(template, { items: ['a', 'b'] })).toBe('<li>a</li><li>b</li>')
  })

  it('renders the @empty branch for an empty collection', () => {
    expect(render(template, { items: [] })).toBe('<p>None</p>')
  })

  it('renders the @empty branch for a nullish collection', () => {
    expect(render(template, {})).toBe('<p>None</p>')
  })

  it('exposes the loop variable inside the body', () => {
    expect(
      render('@forelse (items as i){{ loop.iteration }}:{{ i }};@empty-@endforelse', {
        items: ['x', 'y'],
      }),
    ).toBe('1:x;2:y;')
  })

  it('nests forelse loops, pairing each @empty with its own @forelse', () => {
    const template =
      '@forelse (rows as row)[@forelse (row as cell){{ cell }}@empty inner@endforelse]@empty outer@endforelse'
    expect(render(template, { rows: [['a'], []] })).toBe('[a][ inner]')
    expect(render(template, { rows: [] })).toBe(' outer')
  })

  it('still treats @empty(expression) as the emptiness conditional inside @forelse', () => {
    const template = '@forelse (items as i)@empty(i)E@endempty{{ i }};@empty-@endforelse'
    expect(render(template, { items: [0, 1] })).toBe('E0;1;')
  })

  it('throws when a bare @empty appears outside @forelse', () => {
    expect(() => compile('@foreach (items as i)@empty x@endforeach')).toThrow(/inside @forelse/)
    expect(() => compile('@empty x')).toThrow(/inside @forelse/)
  })
})

describe('@continue / @break', () => {
  it('supports the bare forms', () => {
    expect(
      render('@foreach (items as i)@if (i === 2)@continue@endif{{ i }}@endforeach', {
        items: [1, 2, 3],
      }),
    ).toBe('13')
    expect(
      render('@foreach (items as i)@if (i === 2)@break@endif{{ i }}@endforeach', {
        items: [1, 2, 3],
      }),
    ).toBe('1')
  })

  it('supports the conditional forms', () => {
    expect(
      render('@foreach (items as i)@continue(i % 2 === 0){{ i }}@endforeach', {
        items: [1, 2, 3, 4],
      }),
    ).toBe('13')
    expect(
      render('@foreach (items as i)@break(i > 2){{ i }}@endforeach', { items: [1, 2, 3, 4] }),
    ).toBe('12')
  })

  it('@break(n) breaks out of n nested loops', () => {
    const template =
      '@foreach (rows as row)@foreach (row as cell)@if (cell === 3)@break(2)@endif{{ cell }};@endforeach@endforeach'
    expect(render(template, { rows: [[1, 2], [3, 4], [5]] })).toBe('1;2;')
  })

  it('@continue(n) continues the nth enclosing loop', () => {
    const template =
      '@foreach (rows as row)@foreach (row as cell)@if (cell % 2 === 0)@continue(2)@endif{{ cell }};@endforeach!@endforeach'
    expect(render(template, { rows: [[1, 2], [3]] })).toBe('1;3;!')
  })

  it('clamps a too-large level to the outermost loop (like Blade max())', () => {
    const template =
      '@foreach (rows as row)@foreach (row as cell)@break(9){{ cell }}@endforeach@endforeach'
    expect(render(template, { rows: [[1], [2]] })).toBe('')
  })

  it('works inside @for and @while loops', () => {
    expect(render('@for (let i = 0; i < 5; i = i + 1)@break(i === 3){{ i }}@endfor')).toBe('012')
    expect(
      render(
        '@while (true)@break@endwhile@for (let i = 0; i < 2; i = i + 1)@continue(i === 0){{ i }}@endfor',
      ),
    ).toBe('1')
  })
})

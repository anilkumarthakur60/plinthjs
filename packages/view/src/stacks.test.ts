import { describe, expect, it } from 'vitest'

import { render, ViewEngine } from './engine'

describe('stacks (@push / @prepend / @stack)', () => {
  it('renders an empty stack as nothing', () => {
    expect(render('[@stack("scripts")]')).toBe('[]')
  })

  it('accumulates @push content in order', () => {
    expect(render('@push("s")A@endpush@push("s")B@endpush[@stack("s")]')).toBe('[AB]')
  })

  it('@prepend puts content before earlier pushes', () => {
    expect(render('@push("s")A@endpush@prepend("s")B@endprepend[@stack("s")]')).toBe('[BA]')
  })

  it('pushes from a child view feed a @stack in its parent layout', () => {
    const views = new ViewEngine()
      .register('layout', '<head>@stack("scripts")</head><body>@yield("content")</body>')
      .register(
        'page',
        '@extends("layout")@push("scripts")<script>x</script>@endpush@section("content")hi@endsection',
      )
    expect(views.render('page')).toBe('<head><script>x</script></head><body>hi</body>')
  })

  it('pushes from an @include also reach the stack', () => {
    const views = new ViewEngine()
      .register('partial', '@push("s")from-partial@endpush')
      .register('page', '@include("partial")[@stack("s")]')
    expect(views.render('page')).toBe('[from-partial]')
  })

  it('stack content is rendered raw (not escaped)', () => {
    expect(render('@push("s")<b>x</b>@endpush[@stack("s")]')).toBe('[<b>x</b>]')
  })
})

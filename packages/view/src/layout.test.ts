import { describe, expect, it } from 'vitest'

import { ViewEngine } from './engine'

describe('layouts (@extends / @section / @yield)', () => {
  it('renders a child into a parent layout', () => {
    const views = new ViewEngine()
      .register(
        'layout',
        '<html><head><title>@yield("title", "Default")</title></head><body>@yield("content")</body></html>',
      )
      .register(
        'page',
        '@extends("layout")@section("title")Home@endsection@section("content")<p>Hi</p>@endsection',
      )
    expect(views.render('page')).toBe(
      '<html><head><title>Home</title></head><body><p>Hi</p></body></html>',
    )
  })

  it('uses the @yield default when a section is undefined', () => {
    const views = new ViewEngine()
      .register('layout', '[@yield("title", "Default")]')
      .register('page', '@extends("layout")@section("content")x@endsection')
    expect(views.render('page')).toBe('[Default]')
  })

  it('passes view data through to the layout', () => {
    const views = new ViewEngine()
      .register('layout', '<h1>{{ heading }}</h1>@yield("content")')
      .register('page', '@extends("layout")@section("content"){{ body }}@endsection')
    expect(views.render('page', { heading: 'Title', body: 'Text' })).toBe('<h1>Title</h1>Text')
  })

  it('escapes section content built from data', () => {
    const views = new ViewEngine()
      .register('layout', '@yield("content")')
      .register('page', '@extends("layout")@section("content"){{ html }}@endsection')
    expect(views.render('page', { html: '<b>x</b>' })).toBe('&lt;b&gt;x&lt;/b&gt;')
  })

  it('supports nested layouts', () => {
    const views = new ViewEngine()
      .register('base', '<base>@yield("body")</base>')
      .register('mid', '@extends("base")@section("body")<mid>@yield("inner")</mid>@endsection')
      .register('page', '@extends("mid")@section("inner")deep@endsection')
    expect(views.render('page')).toBe('<base><mid>deep</mid></base>')
  })
})

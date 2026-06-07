import { describe, expect, it } from 'vitest'

import { render, ViewEngine } from './engine'

describe('components (@component / @slot)', () => {
  it('renders a component with its default slot', () => {
    const views = new ViewEngine()
      .register('alert', '<div class="alert">{{ slot }}</div>')
      .register('page', '@component("alert")Hello@endcomponent')
    expect(views.render('page')).toBe('<div class="alert">Hello</div>')
  })

  it('passes props to the component', () => {
    const views = new ViewEngine()
      .register('greet', 'Hi {{ who }}')
      .register('page', '@component("greet", { who: "World" })@endcomponent')
    expect(views.render('page')).toBe('Hi World')
  })

  it('fills named slots, keeping the rest as the default slot', () => {
    const views = new ViewEngine()
      .register('card', '<h1>{{ title }}</h1><p>{{ slot }}</p>')
      .register('page', '@component("card")Body@slot("title")T@endslot@endcomponent')
    expect(views.render('page')).toBe('<h1>T</h1><p>Body</p>')
  })

  it('renders slot content as raw HTML', () => {
    const views = new ViewEngine()
      .register('wrap', '{{ slot }}')
      .register('page', '@component("wrap")<b>x</b>@endcomponent')
    expect(views.render('page')).toBe('<b>x</b>')
  })

  it('isolates the component scope from the parent view data', () => {
    const views = new ViewEngine()
      .register('iso', '[{{ secret }}]')
      .register('page', '@component("iso")x@endcomponent')
    expect(views.render('page', { secret: 'S' })).toBe('[]')
  })

  it('nests components', () => {
    const views = new ViewEngine()
      .register('box', '<box>{{ slot }}</box>')
      .register('page', '@component("box")@component("box")deep@endcomponent@endcomponent')
    expect(views.render('page')).toBe('<box><box>deep</box></box>')
  })

  it('throws when rendered without a ViewEngine', () => {
    expect(() => render('@component("x")a@endcomponent')).toThrow(/requires a ViewEngine/)
  })
})

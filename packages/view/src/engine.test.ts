import { describe, expect, it } from 'vitest'

import { render, ViewEngine } from './engine'

describe('render (one-off)', () => {
  it('compiles and renders in one call', () => {
    expect(render('Hi {{ name }}', { name: 'Ada' })).toBe('Hi Ada')
  })
})

describe('ViewEngine', () => {
  it('registers and renders named templates', () => {
    const views = new ViewEngine().register('hello', 'Hi {{ name }}')
    expect(views.render('hello', { name: 'Ada' })).toBe('Hi Ada')
    expect(views.has('hello')).toBe(true)
  })

  it('throws for an unregistered view', () => {
    expect(() => new ViewEngine().render('nope')).toThrow(/not registered/)
  })

  it('shares data across views, overridable per render', () => {
    const views = new ViewEngine().share({ app: 'Plinth' }).register('t', '{{ app }}')
    expect(views.render('t')).toBe('Plinth')
    expect(views.render('t', { app: 'Other' })).toBe('Other')
  })

  it('@include renders a partial with parent + extra data', () => {
    const views = new ViewEngine()
      .register('page', '<main>@include("badge", { label: title })</main>')
      .register('badge', '<span>{{ label }}</span>')
    expect(views.render('page', { title: 'X' })).toBe('<main><span>X</span></main>')
  })
})

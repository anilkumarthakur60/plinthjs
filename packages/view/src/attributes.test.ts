import { describe, expect, it } from 'vitest'

import { AttributeBag } from './attributes'
import { ViewEngine } from './engine'

describe('AttributeBag — rendering', () => {
  it('renders key="value" pairs with a leading space', () => {
    expect(new AttributeBag({ id: 'x', name: 'y' }).toString()).toBe(' id="x" name="y"')
  })

  it('renders an empty bag as the empty string (no leading space)', () => {
    expect(new AttributeBag().toString()).toBe('')
    expect(new AttributeBag({}).toString()).toBe('')
  })

  it('renders boolean true as a bare attribute and omits false/nullish', () => {
    expect(new AttributeBag({ hidden: true, open: false, x: null, y: undefined }).toString()).toBe(
      ' hidden',
    )
  })

  it('HTML-escapes keys and values', () => {
    expect(new AttributeBag({ 'data-x': '<a>"b"' }).toString()).toBe(
      ' data-x="&lt;a&gt;&quot;b&quot;"',
    )
  })

  it('coerces numeric values', () => {
    expect(new AttributeBag({ tabindex: 0 }).toString()).toBe(' tabindex="0"')
  })
})

describe('AttributeBag — merge', () => {
  it('lets the bag override scalar defaults', () => {
    expect(new AttributeBag({ type: 'submit' }).merge({ type: 'button' }).get('type')).toBe(
      'submit',
    )
  })

  it('keeps a default the bag does not provide', () => {
    expect(new AttributeBag({ id: 'x' }).merge({ type: 'button' }).get('type')).toBe('button')
  })

  it('appends class onto the default class', () => {
    expect(new AttributeBag({ class: 'extra' }).merge({ class: 'base' }).get('class')).toBe(
      'base extra',
    )
  })

  it('appends style onto the default style with a separator', () => {
    expect(
      new AttributeBag({ style: 'color: red' }).merge({ style: 'margin: 0' }).get('style'),
    ).toBe('margin: 0; color: red')
  })

  it('does not mutate the original bag', () => {
    const bag = new AttributeBag({ id: 'x' })
    bag.merge({ class: 'a' })
    expect(bag.has('class')).toBe(false)
  })
})

describe('AttributeBag — class/only/except/get/has', () => {
  it('class() folds a conditional class set into the bag class', () => {
    expect(
      new AttributeBag({ class: 'base' }).class(['a', { b: true, c: false }]).get('class'),
    ).toBe('a b base')
  })

  it('only() keeps the named keys', () => {
    expect(new AttributeBag({ a: '1', b: '2', c: '3' }).only('a', 'c').all()).toEqual({
      a: '1',
      c: '3',
    })
  })

  it('except() drops the named keys', () => {
    expect(new AttributeBag({ a: '1', b: '2' }).except('a').all()).toEqual({ b: '2' })
  })

  it('get() returns a fallback for an absent key', () => {
    expect(new AttributeBag({}).get('x', 'fallback')).toBe('fallback')
    expect(new AttributeBag({ x: 'v' }).has('x')).toBe(true)
  })
})

describe('component $attributes wiring', () => {
  it('exposes passed props as an attribute bag rendered raw via {{ }}', () => {
    const views = new ViewEngine()
      .register('btn', '<button{{ attributes }}>{{ slot }}</button>')
      .register('page', '@component("btn", { id: "go", type: "submit" })Hi@endcomponent')
    expect(views.render('page')).toBe('<button id="go" type="submit">Hi</button>')
  })

  it('merges component attributes over defaults, appending class', () => {
    const views = new ViewEngine()
      .register(
        'btn',
        '<button{{ attributes.merge({ class: "base", type: "button" }) }}>x</button>',
      )
      .register('page', '@component("btn", { class: "extra", id: "go" })@endcomponent')
    expect(views.render('page')).toBe('<button class="base extra" type="button" id="go">x</button>')
  })

  it('still exposes individual props as scope variables alongside the bag', () => {
    const views = new ViewEngine()
      .register('card', '<h1>{{ title }}</h1>{{ attributes.except("title") }}')
      .register('page', '@component("card", { title: "T", id: "c" })@endcomponent')
    expect(views.render('page')).toBe('<h1>T</h1> id="c"')
  })

  it('gives a component with no props an empty bag', () => {
    const views = new ViewEngine()
      .register('plain', '<div{{ attributes }}>{{ slot }}</div>')
      .register('page', '@component("plain")body@endcomponent')
    expect(views.render('page')).toBe('<div>body</div>')
  })
})

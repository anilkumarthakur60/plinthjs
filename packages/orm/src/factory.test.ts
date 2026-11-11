import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { defineFactory, Factory, factoryFor } from './factory'
import { Model } from './model'

import type { Connection } from '@plinthjs/database'

class Widget extends Model {
  static override table = 'widgets'
  static override connection: Connection | undefined
  static override fillable = ['name', 'price', 'active']
  static override timestamps = false
}

const widgetFactory = (): Factory<Widget> =>
  defineFactory(Widget, (index) => ({ name: `Widget ${index}`, price: 10, active: true }))

describe('Factory - build (no persistence)', () => {
  it('rawOne returns the definition merged with overrides', () => {
    expect(widgetFactory().rawOne({ price: 99 })).toEqual({
      name: 'Widget 0',
      price: 99,
      active: true,
    })
  })

  it('makeOne builds an unsaved model', () => {
    const widget = widgetFactory().makeOne({ name: 'Custom' })
    expect(widget).toBeInstanceOf(Widget)
    expect(widget.getRawAttribute('name')).toBe('Custom')
    expect(widget.exists).toBe(false)
  })

  it('count + make builds many with per-index definitions', () => {
    const widgets = widgetFactory().count(3).make()
    expect(widgets).toHaveLength(3)
    expect(widgets.map((widget) => widget.getRawAttribute('name'))).toEqual([
      'Widget 0',
      'Widget 1',
      'Widget 2',
    ])
  })

  it('state layers attributes over the definition', () => {
    const factory = widgetFactory().state(() => ({ active: false }))
    expect(factory.rawOne()['active']).toBe(false)
  })

  it('sequence cycles attribute sets across index', () => {
    const rows = widgetFactory().count(4).sequence({ price: 1 }, { price: 2 }).raw()
    expect(rows.map((row) => row['price'])).toEqual([1, 2, 1, 2])
  })

  it('overrides win over states', () => {
    const widget = widgetFactory()
      .state(() => ({ name: 'state' }))
      .makeOne({ name: 'override' })
    expect(widget.getRawAttribute('name')).toBe('override')
  })

  it('is immutable - builders return new factories', () => {
    const base = widgetFactory()
    const counted = base.count(5)
    expect(base.make()).toHaveLength(1)
    expect(counted.make()).toHaveLength(5)
  })
})

describe('Factory registry', () => {
  it('factoryFor returns a registered factory', () => {
    widgetFactory()
    expect(factoryFor(Widget)).toBeInstanceOf(Factory)
  })

  it('factoryFor throws for an unregistered model', () => {
    class Unregistered extends Model {
      static override table = 'unregistered'
    }
    expect(() => factoryFor(Unregistered)).toThrow(/No factory/)
  })
})

describe('Factory - persistence', () => {
  let connection: Connection

  beforeEach(async () => {
    connection = sqliteConnection()
    const schema = new Schema(connection)
    await schema.create('widgets', (table) => {
      table.id()
      table.string('name')
      table.integer('price').nullable()
      table.boolean('active').nullable()
    })
    Widget.connection = connection
  })

  afterEach(async () => {
    await connection.close()
  })

  it('createOne persists a model with a key', async () => {
    const widget = await widgetFactory().createOne({ name: 'Saved' })
    expect(widget.exists).toBe(true)
    expect(widget.getKey()).toBeDefined()
    const found = await Widget.find(widget.getKey())
    expect(found?.getRawAttribute('name')).toBe('Saved')
  })

  it('create persists count() models', async () => {
    const widgets = await widgetFactory().count(3).create()
    expect(widgets).toHaveLength(3)
    expect(await Widget.all()).toHaveLength(3)
  })
})

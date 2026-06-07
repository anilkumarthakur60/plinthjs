import { describe, expect, it } from 'vitest'

import { AnonymousNotifiable, onDemand } from './notifiable'

describe('AnonymousNotifiable', () => {
  it('resolves a route present in the map', () => {
    const recipient = new AnonymousNotifiable({ mail: 'a@b.c' })
    expect(recipient.routeNotificationFor('mail')).toBe('a@b.c')
  })

  it('returns undefined for a channel absent from the map', () => {
    const recipient = new AnonymousNotifiable({ mail: 'a@b.c' })
    expect(recipient.routeNotificationFor('sms')).toBeUndefined()
  })

  it('exposes a fixed synthetic key', () => {
    const recipient = new AnonymousNotifiable({ mail: 'a@b.c' })
    expect(recipient.getKey()).toBe(AnonymousNotifiable.KEY)
  })

  it('does not resolve inherited prototype properties as routes', () => {
    const recipient = new AnonymousNotifiable({ mail: 'a@b.c' })
    expect(recipient.routeNotificationFor('toString')).toBeUndefined()
    expect(recipient.routeNotificationFor('constructor')).toBeUndefined()
  })

  it('carries multiple channel routes', () => {
    const recipient = new AnonymousNotifiable({ mail: 'a@b.c', sms: '+15551234567' })
    expect(recipient.routeNotificationFor('mail')).toBe('a@b.c')
    expect(recipient.routeNotificationFor('sms')).toBe('+15551234567')
  })
})

describe('onDemand', () => {
  it('builds an AnonymousNotifiable from a route map', () => {
    const recipient = onDemand({ mail: 'x@y.z' })
    expect(recipient).toBeInstanceOf(AnonymousNotifiable)
    expect(recipient.routeNotificationFor('mail')).toBe('x@y.z')
  })
})

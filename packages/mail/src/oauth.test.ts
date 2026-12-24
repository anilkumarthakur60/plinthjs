import { expect, it } from 'vitest'

import { oauthToken } from './oauth'

it('reuses a token until it is about to end, and keeps a replaced refresh token', async () => {
  const asked: string[] = []
  let time = 0
  const token = oauthToken({
    provider: 'google',
    clientId: 'id',
    clientSecret: 'secret',
    refreshToken: 'refresh-1',
    now: () => time,
    fetch: async (_url, init) => {
      const body = init?.body as URLSearchParams
      asked.push(body.get('refresh_token') ?? '')
      const count = String(asked.length)
      return Response.json({
        access_token: `access-${count}`,
        expires_in: 3600,
        refresh_token: `refresh-${String(asked.length + 1)}`,
      })
    },
  })
  expect(await Promise.all([token(), token()])).toEqual(['access-1', 'access-1'])
  time = 3500 * 1000
  expect(await token()).toBe('access-1')
  time = 3541 * 1000
  expect(await token()).toBe('access-2')
  expect(asked).toEqual(['refresh-1', 'refresh-2'])
})

it('says why a token was refused, and tries again next time', async () => {
  let calls = 0
  const token = oauthToken({
    provider: 'microsoft',
    clientId: 'id',
    refreshToken: 'gone',
    fetch: async () => {
      calls += 1
      return Response.json(
        { error: 'invalid_grant', error_description: 'Token has been revoked.' },
        { status: 400 },
      )
    },
  })
  await expect(token()).rejects.toThrow('Token has been revoked.')
  await expect(token()).rejects.toThrow('(400)')
  expect(calls).toBe(2)
})

it('refuses an unknown provider', () => {
  expect(() => oauthToken({ provider: 'nope', clientId: 'id', refreshToken: 'r' })).toThrow(
    /Unknown OAuth provider/,
  )
})

import { describe, expect, it } from 'vitest'

import {
  AccessToken,
  ArrayAuthCodeStore,
  ArrayClientStore,
  ArrayRefreshTokenStore,
  ArrayTokenStore,
  AuthCode,
  AuthorizationServer,
  Client,
  deriveCodeChallenge,
  handleTokenRequest,
  hashClientSecret,
  OAUTH_ERROR_STATUS,
  OAuthError,
  RefreshToken,
  ResourceServer,
  ScopeRegistry,
} from '.'

import type { AuthCodeStore, ClientStore, OAuthErrorCode, RefreshTokenStore, TokenStore } from '.'

/** Defer to a later microtask so a missed `await` shows up as a failure. */
async function tick(): Promise<void> {
  await Promise.resolve()
}

/** The method shape every store shares, loosely typed so one wrapper serves all four stores. */
interface AnyStore {
  find: (id: string) => unknown
  save: (value: unknown) => unknown
  delete: (id: string) => unknown
  all: () => unknown
}

/** A store wrapper whose every method is async, delegating to an in-memory store. */
function asyncify<T extends ClientStore | TokenStore | RefreshTokenStore | AuthCodeStore>(
  inner: T,
): T {
  const store = inner as unknown as AnyStore
  const wrapped = {
    find: async (id: string) => {
      await tick()
      // eslint-disable-next-line unicorn/no-array-callback-reference -- store lookup, not Array#find
      return store.find(id)
    },
    save: async (value: unknown) => {
      await tick()
      return store.save(value)
    },
    delete: async (id: string) => {
      await tick()
      return store.delete(id)
    },
    all: async () => {
      await tick()
      return store.all()
    },
  }
  return wrapped as unknown as T
}

function client(): Client {
  return Client.from({
    id: 'app',
    name: 'App',
    secretHash: hashClientSecret('s3cret'),
    redirectUris: ['https://app.test/cb'],
    grantTypes: ['authorization_code', 'client_credentials', 'refresh_token', 'password'],
    scopes: ['users:read'],
    confidential: true,
  })
}

function publicApp(): Client {
  return Client.from({
    id: 'spa',
    name: 'SPA',
    redirectUris: ['https://spa.test/cb'],
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['users:read'],
    confidential: false,
  })
}

function build(wrap: typeof asyncify = (s) => s): {
  server: AuthorizationServer
  tokens: TokenStore
} {
  const tokens = wrap<TokenStore>(new ArrayTokenStore())
  const server = new AuthorizationServer({
    clients: wrap<ClientStore>(new ArrayClientStore([client(), publicApp()])),
    tokens,
    refreshTokens: wrap<RefreshTokenStore>(new ArrayRefreshTokenStore()),
    authCodes: wrap<AuthCodeStore>(new ArrayAuthCodeStore()),
    scopes: new ScopeRegistry().define('users:read'),
    verifyCredentials: async (user, password) => (await tick(), password === 'pw' ? user : null),
    seams: { now: () => 1_000_000 },
  })
  return { server, tokens }
}

const basic = (id: string, secret: string): string =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`

describe('OAuthError status', () => {
  const expected: Record<OAuthErrorCode, number> = {
    invalid_request: 400,
    invalid_client: 401,
    invalid_grant: 400,
    unauthorized_client: 400,
    unsupported_grant_type: 400,
    unsupported_response_type: 400,
    invalid_scope: 400,
    access_denied: 403,
    server_error: 500,
  }

  it.each(Object.entries(expected))('%s maps to %i', (code, status) => {
    expect(new OAuthError(code as OAuthErrorCode, 'x').status).toBe(status)
    expect(OAUTH_ERROR_STATUS[code as OAuthErrorCode]).toBe(status)
  })

  it('the static factories carry the status', () => {
    expect(OAuthError.invalidClient('x').status).toBe(401)
    expect(OAuthError.invalidScope('x').status).toBe(400)
    expect(OAuthError.accessDenied('x').status).toBe(403)
  })
})

describe('handleTokenRequest', () => {
  it('returns the token JSON with no-store on success', async () => {
    const { server } = build()
    const res = await handleTokenRequest(server, {
      body: { grant_type: 'client_credentials', client_id: 'app', client_secret: 's3cret' },
    })
    expect(res.status).toBe(200)
    expect(res.headers['Cache-Control']).toBe('no-store')
    expect(res.body['token_type']).toBe('Bearer')
    expect(typeof res.body['access_token']).toBe('string')
  })

  it.each([
    [{ grant_type: 'client_credentials' }, 400, 'invalid_request'],
    [{}, 400, 'invalid_request'],
    [{ grant_type: 'telepathy', client_id: 'app' }, 400, 'unsupported_grant_type'],
    [
      { grant_type: 'client_credentials', client_id: 'app', client_secret: 'bad' },
      401,
      'invalid_client',
    ],
    [
      {
        grant_type: 'client_credentials',
        client_id: 'app',
        client_secret: 's3cret',
        scope: 'nope',
      },
      400,
      'invalid_scope',
    ],
    [
      {
        grant_type: 'refresh_token',
        client_id: 'app',
        client_secret: 's3cret',
        refresh_token: 'x.y',
      },
      400,
      'invalid_grant',
    ],
  ])('maps %j to %i %s with the RFC body and no-store', async (body, status, code) => {
    const { server } = build()
    const res = await handleTokenRequest(server, { body: body })
    expect(res.status).toBe(status)
    expect(res.body['error']).toBe(code)
    expect(typeof res.body['error_description']).toBe('string')
    expect(res.headers['Cache-Control']).toBe('no-store')
  })

  it('answers 401 with a WWW-Authenticate challenge when Basic auth fails', async () => {
    const { server } = build()
    const res = await handleTokenRequest(server, {
      headers: { Authorization: basic('app', 'wrong') },
      body: { grant_type: 'client_credentials' },
    })
    expect(res.status).toBe(401)
    expect(res.headers['WWW-Authenticate']).toContain('Basic')
  })

  it('rethrows errors that are not OAuthErrors', async () => {
    const { server } = build()
    server.issueToken = () => Promise.reject(new Error('boom'))
    await expect(
      handleTokenRequest(server, { body: { grant_type: 'client_credentials' } }),
    ).rejects.toThrow('boom')
  })
})

describe('HTTP Basic client authentication', () => {
  it('authenticates with the Authorization header alone', async () => {
    const { server } = build()
    const res = await handleTokenRequest(server, {
      headers: { authorization: basic('app', 's3cret') },
      body: { grant_type: 'client_credentials' },
    })
    expect(res.status).toBe(200)
  })

  it('url-decodes the credentials per RFC 6749 section 2.3.1', async () => {
    const { server } = build()
    const res = await handleTokenRequest(server, {
      headers: { authorization: basic('app', encodeURIComponent('s3cret')) },
      body: { grant_type: 'client_credentials' },
    })
    expect(res.status).toBe(200)
  })

  it('rejects a wrong secret in the header', async () => {
    const { server } = build()
    await expect(
      server.issueToken('client_credentials', {}, basic('app', 'nope')),
    ).rejects.toMatchObject({ code: 'invalid_client' })
  })

  it('accepts the header and body when they agree', async () => {
    const { server } = build()
    const issued = await server.issueToken(
      'client_credentials',
      { client_id: 'app', client_secret: 's3cret' },
      basic('app', 's3cret'),
    )
    expect(issued.tokenType).toBe('Bearer')
  })

  it('rejects the header and body when they disagree', async () => {
    const { server } = build()
    await expect(
      server.issueToken('client_credentials', { client_id: 'other' }, basic('app', 's3cret')),
    ).rejects.toMatchObject({ code: 'invalid_request' })
    await expect(
      server.issueToken(
        'client_credentials',
        { client_id: 'app', client_secret: 'different' },
        basic('app', 's3cret'),
      ),
    ).rejects.toMatchObject({ code: 'invalid_request' })
  })

  it('rejects malformed Basic credentials as invalid_client', async () => {
    const { server } = build()
    const noColon = `Basic ${Buffer.from('justid').toString('base64')}`
    await expect(server.issueToken('client_credentials', {}, noColon)).rejects.toMatchObject({
      code: 'invalid_client',
    })
  })

  it('ignores a non-Basic scheme and keeps body parameters working', async () => {
    const { server } = build()
    const issued = await server.issueToken(
      'client_credentials',
      { client_id: 'app', client_secret: 's3cret' },
      'Bearer abc',
    )
    expect(issued.accessToken.length).toBeGreaterThan(0)
  })
})

describe('async stores', () => {
  it('runs the whole grant flow against async stores', async () => {
    const { server, tokens } = build(asyncify)
    const verifier = 'v'.repeat(50)

    const validated = await server.validateAuthorizationRequest({
      response_type: 'code',
      client_id: 'spa',
      redirect_uri: 'https://spa.test/cb',
      code_challenge: deriveCodeChallenge(verifier),
      code_challenge_method: 'S256',
    })
    const { redirectTo } = await server.completeAuthorizationRequest({
      request: validated,
      userId: 'u1',
      approved: true,
    })
    const code = new URL(redirectTo).searchParams.get('code') ?? ''

    const first = await server.issueToken('authorization_code', {
      code,
      client_id: 'spa',
      redirect_uri: 'https://spa.test/cb',
      code_verifier: verifier,
    })
    expect(first.accessTokenRecord.userId).toBe('u1')

    const resource = new ResourceServer({ tokens, now: () => 1_000_000 })
    expect(await resource.validate(first.accessToken)).toBeInstanceOf(AccessToken)
    expect(await resource.validateForScope(first.accessToken, 'users:read')).toBe(true)

    // Replaying the code fails: the consume was awaited before tokens were issued.
    await expect(
      server.issueToken('authorization_code', {
        code,
        client_id: 'spa',
        redirect_uri: 'https://spa.test/cb',
        code_verifier: verifier,
      }),
    ).rejects.toMatchObject({ code: 'invalid_grant' })

    // Refresh rotation revokes the old pair through the async stores.
    const rotated = await server.issueToken('refresh_token', {
      refresh_token: first.refreshToken ?? '',
      client_id: 'spa',
    })
    expect(await resource.validate(first.accessToken)).toBeNull()
    expect(await resource.validate(rotated.accessToken)).not.toBeNull()

    // Revocation of the refresh token takes the paired access token with it.
    expect(await server.revokeToken(rotated.refreshToken ?? '', 'refresh_token')).toBe(true)
    expect(await resource.validate(rotated.accessToken)).toBeNull()
    expect(await server.revokeToken('junk')).toBe(false)
  })

  it('supports the client_credentials and password grants with async stores and verifier', async () => {
    const { server } = build(asyncify)
    const cc = await server.issueToken('client_credentials', {
      client_id: 'app',
      client_secret: 's3cret',
    })
    expect(cc.refreshToken).toBeUndefined()

    const pw = await server.issueToken(
      'password',
      { username: 'ada', password: 'pw' },
      basic('app', 's3cret'),
    )
    expect(pw.accessTokenRecord.userId).toBe('ada')
    await expect(
      server.issueToken('password', { username: 'ada', password: 'no' }, basic('app', 's3cret')),
    ).rejects.toMatchObject({ code: 'invalid_grant' })
  })

  it('keeps the in-memory record classes exported for custom stores', () => {
    expect(typeof AuthCode).toBe('function')
    expect(typeof RefreshToken).toBe('function')
  })
})

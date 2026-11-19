import { createHash } from 'node:crypto'

import { FakeHttp, HttpClient } from '@plinthjs/http-client'
import { describe, expect, it } from 'vitest'

import { OAuthClient } from './manager'
import { AbstractProvider, InvalidStateError } from './provider'
import { GithubProvider, GoogleProvider } from './providers'
import { OAuthUser } from './user'

import type { ProviderConfig } from './provider'

/** Build an {@link HttpClient} wired to a fresh {@link FakeHttp}, returning both for assertions. */
function fakeClient(): { http: HttpClient; fake: FakeHttp } {
  const fake = new FakeHttp()
  return { http: new HttpClient({ fetch: fake.fetch }), fake }
}

/** A bare generic-OAuth provider config pointed at example endpoints, sharing the given fake client. */
function genericConfig(http: HttpClient): ProviderConfig {
  return {
    clientId: 'client-123',
    clientSecret: 'secret-xyz',
    redirectUrl: 'https://app.test/callback',
    authUrl: 'https://provider.test/oauth/authorize',
    tokenUrl: 'https://provider.test/oauth/token',
    userUrl: 'https://provider.test/api/user',
    scopes: ['read', 'write'],
    http,
  }
}

/** Stub the token endpoint (POST) and the user endpoint (GET) on a fake for the happy path. */
function stubOAuth(
  fake: FakeHttp,
  options: { token?: Record<string, unknown>; user?: Record<string, unknown> } = {},
): void {
  fake.respond(
    {
      body: options.token ?? {
        access_token: 'access-tok',
        refresh_token: 'refresh-tok',
        expires_in: 3600,
      },
    },
    { method: 'POST' },
  )
  fake.respond(
    { body: options.user ?? { id: 42, name: 'Ada', email: 'ada@test.dev' } },
    { method: 'GET' },
  )
}

describe('AbstractProvider.redirect', () => {
  it('builds an authorize URL with response_type, client_id, redirect_uri, encoded scope, and state', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    const url = new URL(provider.redirect().url)
    const params = url.searchParams

    expect(url.origin + url.pathname).toBe('https://provider.test/oauth/authorize')
    expect(params.get('response_type')).toBe('code')
    expect(params.get('client_id')).toBe('client-123')
    expect(params.get('redirect_uri')).toBe('https://app.test/callback')
    expect(params.get('scope')).toBe('read write')
    expect(params.get('state')).toBeTruthy()
  })

  it('URL-encodes the redirect_uri and space-joined scope in the raw query string', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    const raw = provider.redirect().url

    expect(raw).toContain('redirect_uri=https%3A%2F%2Fapp.test%2Fcallback')
    expect(raw).toContain('scope=read+write')
  })

  it('returns the generated state and it matches the URL', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    const request = provider.redirect()

    expect(request.state).toBeTruthy()
    expect(new URL(request.url).searchParams.get('state')).toBe(request.state)
  })

  it('omits state (and the returned state is undefined) when stateless()', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    const chained = provider.stateless()
    const request = provider.redirect()

    expect(chained).toBe(provider)
    expect(new URL(request.url).searchParams.has('state')).toBe(false)
    expect(request.state).toBeUndefined()
  })

  it('merges with() parameters into the authorize URL', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    const chained = provider.with({ prompt: 'consent', access_type: 'offline' })
    const params = new URL(provider.redirect().url).searchParams

    expect(chained).toBe(provider)
    expect(params.get('prompt')).toBe('consent')
    expect(params.get('access_type')).toBe('offline')
  })

  it('adds a PKCE S256 challenge when enablePkce()', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    provider.enablePkce()
    const request = provider.redirect()
    const params = new URL(request.url).searchParams

    expect(params.get('code_challenge_method')).toBe('S256')
    expect(request.codeVerifier).toBeTruthy()
    expect(params.get('code_challenge')).toBe(
      createHash('sha256')
        .update(request.codeVerifier ?? '')
        .digest('base64url'),
    )
  })
})

describe('AbstractProvider.scopes / setScopes', () => {
  it('scopes() appends (de-duplicated) and changes the scope param', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    const chained = provider.scopes('read', 'extra')
    const params = new URL(provider.redirect().url).searchParams

    expect(chained).toBe(provider)
    expect(provider.getScopes()).toEqual(['read', 'write', 'extra'])
    expect(params.get('scope')).toBe('read write extra')
  })

  it('setScopes() replaces the scope set entirely', () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    provider.setScopes(['only'])
    const params = new URL(provider.redirect().url).searchParams

    expect(provider.getScopes()).toEqual(['only'])
    expect(params.get('scope')).toBe('only')
  })
})

describe('AbstractProvider.user', () => {
  it('POSTs the code to the token endpoint then GETs the user endpoint', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))

    await provider.user({ code: 'auth-code', state: 's', expectedState: 's' })

    expect(fake.count()).toBe(2)
    const [tokenReq, userReq] = fake.requests
    expect(tokenReq?.method).toBe('POST')
    expect(tokenReq?.url).toBe('https://provider.test/oauth/token')
    expect(userReq?.method).toBe('GET')
    expect(userReq?.url).toBe('https://provider.test/api/user')
  })

  it('form-encodes the authorization_code grant body and sends Accept: application/json', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))

    await provider.user({ code: 'auth-code', state: 's', expectedState: 's' })

    const tokenReq = fake.requests[0]
    const body = new URLSearchParams(tokenReq?.body ?? '')
    expect(tokenReq?.headers['content-type']).toContain('application/x-www-form-urlencoded')
    expect(tokenReq?.headers['accept']).toBe('application/json')
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('auth-code')
    expect(body.get('client_id')).toBe('client-123')
    expect(body.get('redirect_uri')).toBe('https://app.test/callback')
  })

  it('sends the access token as a Bearer header on the user request', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))

    await provider.user({ code: 'auth-code', state: 's', expectedState: 's' })

    const userReq = fake.requests[1]
    expect(userReq?.headers['authorization']).toBe('Bearer access-tok')
    expect(userReq?.headers['accept']).toBe('application/json')
  })

  it('maps the profile and token into a OAuthUser', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))

    const user = await provider.user({ code: 'auth-code', state: 's', expectedState: 's' })

    expect(user).toBeInstanceOf(OAuthUser)
    expect(user.id).toBe('42')
    expect(user.name).toBe('Ada')
    expect(user.email).toBe('ada@test.dev')
    expect(user.token).toBe('access-tok')
    expect(user.refreshToken).toBe('refresh-tok')
    expect(user.expiresIn).toBe(3600)
    expect(user.raw['name']).toBe('Ada')
  })

  it('sends the PKCE code_verifier at token exchange when enabled', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))

    provider.enablePkce()
    const { codeVerifier: verifier } = provider.redirect()
    await provider.user({
      code: 'auth-code',
      state: 's',
      expectedState: 's',
      ...(verifier === undefined ? {} : { codeVerifier: verifier }),
    })

    const body = new URLSearchParams(fake.requests[0]?.body ?? '')
    expect(verifier).toBeTruthy()
    expect(body.get('code_verifier')).toBe(verifier)
  })
})

describe('state validation', () => {
  it('throws InvalidStateError on a mismatch and makes no HTTP call', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))

    await expect(
      provider.user({ code: 'c', state: 'forged', expectedState: 'real' }),
    ).rejects.toBeInstanceOf(InvalidStateError)
    expect(fake.count()).toBe(0)
  })

  it('throws InvalidStateError when the state or expected state is missing', async () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http))

    await expect(provider.user({ code: 'c', expectedState: 'real' })).rejects.toBeInstanceOf(
      InvalidStateError,
    )
    await expect(provider.user({ code: 'c', state: 'x' })).rejects.toBeInstanceOf(InvalidStateError)
    await expect(provider.user('c')).rejects.toBeInstanceOf(InvalidStateError)
  })

  it('accepts a matching state', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http))
    const { state } = provider.redirect()

    const user = await provider.user({ code: 'c', state: state ?? '', expectedState: state ?? '' })

    expect(user.id).toBe('42')
  })

  it('skips the check for stateless providers, including the bare code form', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    stubOAuth(fake)
    const provider = new AbstractProvider(genericConfig(http)).stateless()

    await expect(provider.user({ code: 'c' })).resolves.toBeInstanceOf(OAuthUser)
    await expect(provider.user('c')).resolves.toBeInstanceOf(OAuthUser)
  })
})

describe('per-flow isolation', () => {
  it('keeps interleaved flows on one manager independent', () => {
    const { http } = fakeClient()
    const manager = new OAuthClient({ http, config: { oauth2: genericConfig(http) } })

    const a = manager.driver('oauth2').scopes('extra').with({ prompt: 'consent' }).enablePkce()
    const b = manager.driver('oauth2')
    const reqA = a.redirect()
    const reqB = b.redirect()

    const paramsB = new URL(reqB.url).searchParams
    expect(paramsB.get('scope')).toBe('read write')
    expect(paramsB.has('prompt')).toBe(false)
    expect(paramsB.has('code_challenge')).toBe(false)
    expect(reqB.codeVerifier).toBeUndefined()
    expect(new URL(reqA.url).searchParams.get('scope')).toBe('read write extra')
    expect(reqA.state).not.toBe(reqB.state)
    expect(manager.driver('oauth2').getScopes()).toEqual(['read', 'write'])
  })

  it('completes a PKCE round trip across two provider instances', async () => {
    const { http, fake } = fakeClient()
    stubOAuth(fake)
    const manager = new OAuthClient({ http, config: { oauth2: genericConfig(http) } })

    const start = manager.driver('oauth2').enablePkce().redirect()
    const stored = JSON.stringify(start)
    const saved = JSON.parse(stored) as { state: string; codeVerifier: string }

    const user = await manager.driver('oauth2').enablePkce().user({
      code: 'c',
      state: saved.state,
      expectedState: saved.state,
      codeVerifier: saved.codeVerifier,
    })

    const body = new URLSearchParams(fake.requests[0]?.body ?? '')
    expect(body.get('code_verifier')).toBe(start.codeVerifier)
    expect(user.id).toBe('42')
  })

  it('refuses to exchange the code without the verifier when PKCE is enabled', async () => {
    const { http } = fakeClient()
    const provider = new AbstractProvider(genericConfig(http)).enablePkce()

    await expect(provider.user({ code: 'c', state: 's', expectedState: 's' })).rejects.toThrow(
      /codeVerifier/,
    )
  })
})

describe('AbstractProvider.userFromToken', () => {
  it('skips the token endpoint and GETs the user endpoint with the given token', async () => {
    const { http, fake } = fakeClient()
    fake.respond({ body: { id: 7, name: 'Grace' } }, { method: 'GET' })
    const provider = new AbstractProvider(genericConfig(http))

    const user = await provider.userFromToken('preexisting-token')

    expect(fake.count()).toBe(1)
    expect(fake.requests[0]?.method).toBe('GET')
    expect(fake.requests[0]?.headers['authorization']).toBe('Bearer preexisting-token')
    expect(user.id).toBe('7')
    expect(user.token).toBe('preexisting-token')
  })
})

describe('AbstractProvider.getAccessToken', () => {
  it('decodes access_token, refresh_token, and expires_in from the token response', async () => {
    const { http, fake } = fakeClient()
    fake.respond(
      { body: { access_token: 'a', refresh_token: 'r', expires_in: 1200 } },
      { method: 'POST' },
    )
    const provider = new AbstractProvider(genericConfig(http))

    const token = await provider.getAccessToken('code')

    expect(token.accessToken).toBe('a')
    expect(token.refreshToken).toBe('r')
    expect(token.expiresIn).toBe(1200)
  })

  it('coerces a string expires_in to a number and omits an absent refresh_token', async () => {
    const { http, fake } = fakeClient()
    fake.respond({ body: { access_token: 'a', expires_in: '900' } }, { method: 'POST' })
    const provider = new AbstractProvider(genericConfig(http))

    const token = await provider.getAccessToken('code')

    expect(token.expiresIn).toBe(900)
    expect(token.refreshToken).toBeUndefined()
  })
})

describe('GithubProvider preset', () => {
  it('exposes GitHub authorize/token/user endpoints and default scope', () => {
    const { http } = fakeClient()
    const provider = new GithubProvider({
      clientId: 'gh-id',
      clientSecret: 'gh-secret',
      redirectUrl: 'https://app.test/gh/callback',
      http,
    })

    const url = new URL(provider.redirect().url)
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(url.searchParams.get('scope')).toBe('user:email')
    expect(provider.getScopes()).toEqual(['user:email'])
  })

  it('hits the GitHub token/user endpoints and maps login → nickname, avatar_url → avatar', async () => {
    const { http, fake } = fakeClient()
    fake.respond({ body: { access_token: 'gh-tok' } }, { method: 'POST' })
    fake.respond(
      { body: { id: 99, login: 'octocat', name: 'The Octocat', avatar_url: 'https://gh/a.png' } },
      { method: 'GET' },
    )
    const provider = new GithubProvider({
      clientId: 'gh-id',
      clientSecret: 'gh-secret',
      redirectUrl: 'https://app.test/gh/callback',
      http,
    })

    const user = await provider.user({ code: 'code', state: 's', expectedState: 's' })

    expect(fake.requests[0]?.url).toBe('https://github.com/login/oauth/access_token')
    expect(fake.requests[1]?.url).toBe('https://api.github.com/user')
    expect(user.id).toBe('99')
    expect(user.nickname).toBe('octocat')
    expect(user.name).toBe('The Octocat')
    expect(user.avatar).toBe('https://gh/a.png')
  })
})

describe('GoogleProvider preset', () => {
  it('exposes Google authorize/token/user endpoints and default scopes', () => {
    const { http } = fakeClient()
    const provider = new GoogleProvider({
      clientId: 'g-id',
      clientSecret: 'g-secret',
      redirectUrl: 'https://app.test/g/callback',
      http,
    })

    const url = new URL(provider.redirect().url)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('scope')).toBe('openid profile email')
    expect(provider.getScopes()).toEqual(['openid', 'profile', 'email'])
  })

  it('hits the Google token/user endpoints and maps sub → id, picture → avatar', async () => {
    const { http, fake } = fakeClient()
    fake.respond({ body: { access_token: 'g-tok' } }, { method: 'POST' })
    fake.respond(
      {
        body: {
          sub: 'g-sub-1',
          name: 'Gmail User',
          email: 'g@test.dev',
          picture: 'https://g/p.png',
        },
      },
      { method: 'GET' },
    )
    const provider = new GoogleProvider({
      clientId: 'g-id',
      clientSecret: 'g-secret',
      redirectUrl: 'https://app.test/g/callback',
      http,
    })

    const user = await provider.user({ code: 'code', state: 's', expectedState: 's' })

    expect(fake.requests[0]?.url).toBe('https://oauth2.googleapis.com/token')
    expect(fake.requests[1]?.url).toBe('https://www.googleapis.com/oauth2/v3/userinfo')
    expect(user.id).toBe('g-sub-1')
    expect(user.email).toBe('g@test.dev')
    expect(user.avatar).toBe('https://g/p.png')
  })
})

describe('OAuthClient manager', () => {
  it('resolves the github driver to a GithubProvider', () => {
    const { http } = fakeClient()
    const manager = new OAuthClient({
      http,
      config: {
        github: {
          clientId: 'gh',
          clientSecret: 'gh-s',
          redirectUrl: 'https://app.test/gh',
        },
      },
    })

    const provider = manager.driver('github')

    expect(provider).toBeInstanceOf(GithubProvider)
    expect(new URL(provider.redirect().url).origin).toBe('https://github.com')
  })

  it('resolves the google driver to a GoogleProvider', () => {
    const { http } = fakeClient()
    const manager = new OAuthClient({
      http,
      config: {
        google: {
          clientId: 'g',
          clientSecret: 'g-s',
          redirectUrl: 'https://app.test/g',
        },
      },
    })

    const provider = manager.driver('google')

    expect(provider).toBeInstanceOf(GoogleProvider)
    expect(new URL(provider.redirect().url).origin).toBe('https://accounts.google.com')
  })

  it('resolves the generic oauth2 driver from a full provider config', () => {
    const { http } = fakeClient()
    const manager = new OAuthClient({
      http,
      config: { oauth2: genericConfig(http) },
    })

    const provider = manager.driver('oauth2')

    expect(provider).toBeInstanceOf(AbstractProvider)
    expect(new URL(provider.redirect().url).origin).toBe('https://provider.test')
  })

  it('returns a fresh provider on every driver() call', () => {
    const { http } = fakeClient()
    const manager = new OAuthClient({
      http,
      config: { github: { clientId: 'gh', clientSecret: 's', redirectUrl: 'https://app.test/gh' } },
    })

    const first = manager.driver('github')
    const second = manager.driver('github')

    expect(first).not.toBe(second)
  })

  it('throws on an unknown driver', () => {
    const manager = new OAuthClient()

    expect(manager.hasDriver('twitter')).toBe(false)
    expect(() => manager.driver('twitter')).toThrow(/not supported/)
  })

  it('extend() registers a custom driver factory', () => {
    const { http } = fakeClient()
    const manager = new OAuthClient({ http, config: { custom: genericConfig(http) } })

    const chained = manager.extend('custom', (config, sharedHttp) => {
      const full = config as ProviderConfig
      return new AbstractProvider(sharedHttp === undefined ? full : { ...full, http: sharedHttp })
    })
    const provider = manager.driver('custom')

    expect(chained).toBe(manager)
    expect(manager.hasDriver('custom')).toBe(true)
    expect(provider).toBeInstanceOf(AbstractProvider)
  })
})

describe('OAuthUser', () => {
  it('omits absent optional fields and exposes getters', () => {
    const user = new OAuthUser({ id: '1', name: 'Solo' }, { token: 't' }, { id: 1 })

    expect(user.getId()).toBe('1')
    expect(user.getName()).toBe('Solo')
    expect(user.getEmail()).toBeUndefined()
    expect(user.email).toBeUndefined()
    // Absent optionals are `undefined`-valued (never assigned), so JSON serialization drops them.
    expect(JSON.stringify(user)).not.toContain('email')
    expect(user.getRaw()).toEqual({ id: 1 })
  })

  it('carries the token fields', () => {
    const user = new OAuthUser({ id: '2' }, { token: 't', refreshToken: 'r', expiresIn: 60 }, {})

    expect(user.token).toBe('t')
    expect(user.refreshToken).toBe('r')
    expect(user.expiresIn).toBe(60)
  })
})

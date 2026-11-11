import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  AccessToken,
  ArrayAuthCodeStore,
  ArrayClientStore,
  ArrayRefreshTokenStore,
  ArrayTokenStore,
  AuthorizationServer,
  Client,
  ClientCredentialsGrant,
  deriveCodeChallenge,
  findAccessToken,
  hashClientSecret,
  hashTokenSecret,
  OAuthError,
  parseTokenValue,
  PasswordGrant,
  RefreshTokenGrant,
  ResourceServer,
  resolveScopes,
  ScopeRegistry,
  VERSION,
} from '.'

import type { AuthorizationServerConfig, GrantDependencies } from '.'

// ── Deterministic seams ───────────────────────────────────────────────────────

/** A clock returning a fixed instant. */
function fixedClock(at: number): () => number {
  return () => at
}

/** A counter-based generator producing `${prefix}-0`, `${prefix}-1`, … for unique deterministic ids. */
function sequence(prefix: string): () => string {
  let n = 0
  return () => `${prefix}-${String(n++)}`
}

/** A confidential client allowed every grant and scope, with a known secret. */
function confidentialClient(secret = 'client-secret'): Client {
  return Client.from({
    id: 'client-1',
    name: 'First Party',
    secretHash: hashClientSecret(secret),
    redirectUris: ['https://app.test/callback'],
    grantTypes: ['authorization_code', 'client_credentials', 'refresh_token', 'password'],
    scopes: ['users:read', 'users:write'],
    confidential: true,
  })
}

/** A public (secret-less) client for the PKCE flow. */
function publicClient(): Client {
  return Client.from({
    id: 'spa-1',
    name: 'SPA',
    redirectUris: ['https://spa.test/callback'],
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['users:read'],
    confidential: false,
  })
}

/** A scope registry with the two scopes the fixtures use. */
function registry(): ScopeRegistry {
  return new ScopeRegistry().define('users:read', 'Read users').define('users:write', 'Write users')
}

/** Build grant dependencies with deterministic seams and shared stores. */
function deps(overrides?: Partial<GrantDependencies>): GrantDependencies {
  return {
    clients: new ArrayClientStore(),
    tokens: new ArrayTokenStore(),
    refreshTokens: new ArrayRefreshTokenStore(),
    authCodes: new ArrayAuthCodeStore(),
    scopes: registry(),
    seams: {
      now: fixedClock(1_000_000),
      generateId: sequence('id'),
      generateSecret: sequence('sec'),
    },
    ...overrides,
  }
}

/**
 * Build an authorization server with deterministic seams and the given client seeded. The password
 * grant is enabled with a seam mapping `username` → `user-${username}` for any non-empty password.
 */
function server(client: Client, extra?: Partial<AuthorizationServerConfig>): AuthorizationServer {
  const clients = new ArrayClientStore([client])
  return new AuthorizationServer({
    clients,
    tokens: new ArrayTokenStore(),
    refreshTokens: new ArrayRefreshTokenStore(),
    authCodes: new ArrayAuthCodeStore(),
    scopes: registry(),
    verifyCredentials: (username, password) => (password.length > 0 ? `user-${username}` : null),
    seams: {
      now: fixedClock(1_000_000),
      generateId: sequence('id'),
      generateSecret: sequence('sec'),
    },
    ...extra,
  })
}

// ── VERSION ───────────────────────────────────────────────────────────────────

describe('VERSION', () => {
  it('is exported as a semver string', () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toBe('0.1.0')
  })
})

// ── Client ────────────────────────────────────────────────────────────────────

describe('Client - secret verification (constant-time)', () => {
  it('accepts the correct secret and rejects a wrong one', () => {
    const client = confidentialClient('s3cr3t')
    expect(client.verifySecret('s3cr3t')).toBe(true)
    expect(client.verifySecret('wrong')).toBe(false)
  })

  it('rejects a wrong secret of the SAME length (true byte compare, no length short-circuit)', () => {
    const client = confidentialClient('abcdef')
    expect(client.verifySecret('abcdef')).toBe(true)
    expect(client.verifySecret('abcxyz')).toBe(false)
  })

  it('a public client (no stored secret) never verifies a secret', () => {
    const client = publicClient()
    expect(client.secretHash).toBe(null)
    expect(client.verifySecret('anything')).toBe(false)
  })

  it('hashClientSecret is SHA-256 hex of the secret', () => {
    expect(hashClientSecret('abc')).toBe(createHash('sha256').update('abc').digest('hex'))
    expect(hashClientSecret('abc')).toHaveLength(64)
  })
})

// ── Scopes ────────────────────────────────────────────────────────────────────

describe('ScopeRegistry & resolveScopes', () => {
  it('define/has/all/get round-trip and the wildcard is always known', () => {
    const reg = registry()
    expect(reg.has('users:read')).toBe(true)
    expect(reg.has('*')).toBe(true)
    expect(reg.has('nope')).toBe(false)
    expect(reg.all()).toHaveLength(2)
    expect(reg.get('users:read')?.description).toBe('Read users')
  })

  it('empty request resolves to the client allowance', () => {
    expect(resolveScopes([], ['users:read'], registry())).toEqual(['users:read'])
  })

  it('rejects an undefined scope (invalid_scope)', () => {
    try {
      resolveScopes(['ghost'], ['users:read'], registry())
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(OAuthError)
      expect((error as OAuthError).code).toBe('invalid_scope')
    }
  })

  it('rejects an over-broad scope the client is not allowed (invalid_scope)', () => {
    // Scope is defined in the registry, but the client is not permitted it.
    expect(() => resolveScopes(['users:write'], ['users:read'], registry())).toThrow(OAuthError)
    expect(() => resolveScopes(['users:write'], ['users:read'], registry())).toThrowError(
      /not permitted/,
    )
  })

  it('the wildcard may only be requested by a client allowed the wildcard', () => {
    expect(resolveScopes(['*'], ['*'], registry())).toEqual(['*'])
    expect(() => resolveScopes(['*'], ['users:read'], registry())).toThrow(OAuthError)
  })
})

// ── Authorization code grant + PKCE ───────────────────────────────────────────

describe('authorization_code grant with PKCE (S256)', () => {
  const verifier = 'a-long-cryptographically-random-code-verifier-string-1234567890'

  it('completes a full round-trip: validate → approve → exchange with the correct verifier', () => {
    const client = publicClient()
    const srv = server(client)
    const challenge = deriveCodeChallenge(verifier)

    const validated = srv.validateAuthorizationRequest({
      response_type: 'code',
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      scope: 'users:read',
      state: 'xyz',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    expect(validated.client.id).toBe(client.id)
    expect(validated.scopes).toEqual(['users:read'])

    const { redirectTo } = srv.completeAuthorizationRequest({
      request: validated,
      userId: 'user-42',
      approved: true,
    })
    const url = new URL(redirectTo)
    expect(url.searchParams.get('state')).toBe('xyz')
    const code = url.searchParams.get('code')
    expect(code).not.toBe(null)

    const tokens = srv.issueToken('authorization_code', {
      code: code!,
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      code_verifier: verifier,
    })
    expect(tokens.tokenType).toBe('Bearer')
    expect(tokens.accessToken.length).toBeGreaterThan(0)
    expect(tokens.refreshToken).toBeDefined()
    expect(tokens.scope).toBe('users:read')
    expect(tokens.accessTokenRecord.userId).toBe('user-42')
  })

  it('rejects exchange with the WRONG verifier (invalid_grant) and leaves the code usable', () => {
    const client = publicClient()
    const srv = server(client)
    const challenge = deriveCodeChallenge(verifier)
    const validated = srv.validateAuthorizationRequest({
      response_type: 'code',
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      scope: 'users:read',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    const code = new URL(
      srv.completeAuthorizationRequest({ request: validated, userId: 'u', approved: true })
        .redirectTo,
    ).searchParams.get('code')!

    expect(() =>
      srv.issueToken('authorization_code', {
        code,
        client_id: client.id,
        redirect_uri: 'https://spa.test/callback',
        code_verifier: 'totally-wrong-verifier',
      }),
    ).toThrowError(OAuthError)

    // The failed (wrong-verifier) attempt must NOT have consumed the code.
    const tokens = srv.issueToken('authorization_code', {
      code,
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      code_verifier: verifier,
    })
    expect(tokens.accessToken.length).toBeGreaterThan(0)
  })

  it('an authorization code is single-use', () => {
    const client = publicClient()
    const srv = server(client)
    const challenge = deriveCodeChallenge(verifier)
    const validated = srv.validateAuthorizationRequest({
      response_type: 'code',
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      scope: 'users:read',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    const code = new URL(
      srv.completeAuthorizationRequest({ request: validated, userId: 'u', approved: true })
        .redirectTo,
    ).searchParams.get('code')!

    const ok = srv.issueToken('authorization_code', {
      code,
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      code_verifier: verifier,
    })
    expect(ok.accessToken.length).toBeGreaterThan(0)

    // Second use of the same code fails.
    expect(() =>
      srv.issueToken('authorization_code', {
        code,
        client_id: client.id,
        redirect_uri: 'https://spa.test/callback',
        code_verifier: verifier,
      }),
    ).toThrowError(OAuthError)
  })

  it('denial redirects with error=access_denied and echoes state, issuing no code', () => {
    const client = publicClient()
    const srv = server(client)
    const validated = srv.validateAuthorizationRequest({
      response_type: 'code',
      client_id: client.id,
      redirect_uri: 'https://spa.test/callback',
      scope: 'users:read',
      state: 'keep-me',
      code_challenge: deriveCodeChallenge(verifier),
      code_challenge_method: 'S256',
    })
    const url = new URL(
      srv.completeAuthorizationRequest({ request: validated, userId: 'u', approved: false })
        .redirectTo,
    )
    expect(url.searchParams.get('error')).toBe('access_denied')
    expect(url.searchParams.get('state')).toBe('keep-me')
    expect(url.searchParams.get('code')).toBe(null)
  })

  it('requires PKCE for public clients and only supports S256', () => {
    const client = publicClient()
    const srv = server(client)
    // Missing code_challenge for a public client → invalid_request.
    expect(() =>
      srv.validateAuthorizationRequest({
        response_type: 'code',
        client_id: client.id,
        redirect_uri: 'https://spa.test/callback',
        scope: 'users:read',
      }),
    ).toThrowError(OAuthError)
    // Unsupported challenge method → invalid_request.
    expect(() =>
      srv.validateAuthorizationRequest({
        response_type: 'code',
        client_id: client.id,
        redirect_uri: 'https://spa.test/callback',
        scope: 'users:read',
        code_challenge: 'x',
        code_challenge_method: 'plain',
      }),
    ).toThrowError(OAuthError)
  })

  it('rejects a redirect URI not registered for the client (invalid_request)', () => {
    const client = publicClient()
    const srv = server(client)
    try {
      srv.validateAuthorizationRequest({
        response_type: 'code',
        client_id: client.id,
        redirect_uri: 'https://evil.test/callback',
        scope: 'users:read',
        code_challenge: deriveCodeChallenge(verifier),
        code_challenge_method: 'S256',
      })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(OAuthError)
      expect((error as OAuthError).code).toBe('invalid_request')
    }
  })
})

// ── Client credentials grant ──────────────────────────────────────────────────

describe('client_credentials grant', () => {
  it('issues a user-less access token with NO refresh token', () => {
    const client = confidentialClient()
    const srv = server(client)
    const tokens = srv.issueToken('client_credentials', {
      client_id: client.id,
      client_secret: 'client-secret',
      scope: 'users:read',
    })
    expect(tokens.accessToken.length).toBeGreaterThan(0)
    expect(tokens.refreshToken).toBeUndefined()
    expect(tokens.accessTokenRecord.userId).toBeUndefined()
    expect(tokens.scope).toBe('users:read')
  })

  it('rejects a bad client secret (invalid_client)', () => {
    const client = confidentialClient()
    const d = deps({ clients: new ArrayClientStore([client]) })
    const grant = new ClientCredentialsGrant(d)
    try {
      grant.issue({ clientId: client.id, clientSecret: 'wrong' })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(OAuthError)
      expect((error as OAuthError).code).toBe('invalid_client')
    }
  })

  it('rejects a grant the client is not permitted (unauthorized_client)', () => {
    const limited = Client.from({
      id: 'c2',
      name: 'Limited',
      secretHash: hashClientSecret('s'),
      redirectUris: [],
      grantTypes: ['authorization_code'],
      scopes: ['*'],
      confidential: true,
    })
    const grant = new ClientCredentialsGrant(deps({ clients: new ArrayClientStore([limited]) }))
    try {
      grant.issue({ clientId: 'c2', clientSecret: 's' })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect((error as OAuthError).code).toBe('unauthorized_client')
    }
  })
})

// ── Refresh token grant ───────────────────────────────────────────────────────

describe('refresh_token grant - rotation', () => {
  it('rotates: old access + refresh are revoked and a new pair is issued', () => {
    const client = confidentialClient()
    const tokenStore = new ArrayTokenStore()
    const refreshStore = new ArrayRefreshTokenStore()
    const srv = server(client, { tokens: tokenStore, refreshTokens: refreshStore })

    const first = srv.issueToken('password', {
      client_id: client.id,
      client_secret: 'client-secret',
      username: 'jane',
      password: 'pw',
      scope: 'users:read',
    })
    expect(first.refreshToken).toBeDefined()
    const firstAccessId = first.accessTokenRecord.id

    const rotated = srv.issueToken('refresh_token', {
      client_id: client.id,
      client_secret: 'client-secret',
      refresh_token: first.refreshToken!,
    })
    // New tokens are different from the old ones.
    expect(rotated.accessToken).not.toBe(first.accessToken)
    expect(rotated.refreshToken).toBeDefined()
    expect(rotated.refreshToken).not.toBe(first.refreshToken)

    // The OLD access token is now revoked.
    const oldAccess = findAccessToken(tokenStore, firstAccessId)
    expect(oldAccess?.revoked).toBe(true)

    // The old refresh token can no longer be used.
    expect(() =>
      srv.issueToken('refresh_token', {
        client_id: client.id,
        client_secret: 'client-secret',
        refresh_token: first.refreshToken!,
      }),
    ).toThrowError(OAuthError)

    // The carried-over user id survives rotation.
    expect(rotated.accessTokenRecord.userId).toBe('user-jane')
  })

  it('rejects a malformed / unknown refresh token (invalid_grant)', () => {
    const client = confidentialClient()
    const grant = new RefreshTokenGrant(deps({ clients: new ArrayClientStore([client]) }))
    expect(() =>
      grant.issue({ clientId: client.id, clientSecret: 'client-secret', refreshToken: 'garbage' }),
    ).toThrowError(OAuthError)
    expect(() =>
      grant.issue({
        clientId: client.id,
        clientSecret: 'client-secret',
        refreshToken: 'unknown.secret',
      }),
    ).toThrowError(OAuthError)
  })
})

// ── Password grant ────────────────────────────────────────────────────────────

describe('password grant via the credential seam', () => {
  it('issues tokens when the credential seam approves', () => {
    const client = confidentialClient()
    const srv = server(client)
    const tokens = srv.issueToken('password', {
      client_id: client.id,
      client_secret: 'client-secret',
      username: 'jane',
      password: 'correct',
      scope: 'users:read users:write',
    })
    expect(tokens.accessToken.length).toBeGreaterThan(0)
    expect(tokens.refreshToken).toBeDefined()
    expect(tokens.accessTokenRecord.userId).toBe('user-jane')
    expect(tokens.scope).toBe('users:read users:write')
  })

  it('rejects bad user credentials (invalid_grant) via the seam returning null', () => {
    const client = confidentialClient()
    const grant = new PasswordGrant(
      deps({ clients: new ArrayClientStore([client]) }),
      (_username, password) => (password === 'correct' ? 'user-1' : null),
    )
    try {
      grant.issue({
        clientId: client.id,
        clientSecret: 'client-secret',
        username: 'jane',
        password: 'WRONG',
      })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(OAuthError)
      expect((error as OAuthError).code).toBe('invalid_grant')
    }
  })

  it('is disabled when no credential verifier is configured (unsupported_grant_type)', () => {
    const client = confidentialClient()
    // server() does not set verifyCredentials.
    const srv = new AuthorizationServer({
      clients: new ArrayClientStore([client]),
      tokens: new ArrayTokenStore(),
      refreshTokens: new ArrayRefreshTokenStore(),
      authCodes: new ArrayAuthCodeStore(),
      scopes: registry(),
    })
    try {
      srv.issueToken('password', {
        client_id: client.id,
        client_secret: 'client-secret',
        username: 'jane',
        password: 'correct',
      })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect((error as OAuthError).code).toBe('unsupported_grant_type')
    }
  })
})

// ── Resource server ───────────────────────────────────────────────────────────

describe('ResourceServer.validate', () => {
  it('accepts a live bearer and exposes its scopes via can()', () => {
    const client = confidentialClient()
    const tokenStore = new ArrayTokenStore()
    const srv = server(client, { tokens: tokenStore })
    const tokens = srv.issueToken('client_credentials', {
      client_id: client.id,
      client_secret: 'client-secret',
      scope: 'users:read',
    })

    const resource = new ResourceServer({ tokens: tokenStore, now: fixedClock(1_000_000) })
    const validated = resource.validate(tokens.accessToken)
    expect(validated).not.toBe(null)
    expect(validated?.can('users:read')).toBe(true)
    expect(validated?.can('users:write')).toBe(false)
    expect(resource.validateForScope(tokens.accessToken, 'users:read')).toBe(true)
  })

  it('rejects an unknown, malformed, or tampered bearer', () => {
    const tokenStore = new ArrayTokenStore()
    const resource = new ResourceServer({ tokens: tokenStore, now: fixedClock(0) })
    expect(resource.validate('garbage')).toBe(null)
    expect(resource.validate('unknown.secret')).toBe(null)

    // Seed a real token, then present its id with a wrong secret.
    const access = AccessToken.from({
      id: 'tok-1',
      secretHash: hashTokenSecret('right'),
      clientId: 'c',
      scopes: ['*'],
      expiresAt: 10,
      createdAt: 0,
    })
    tokenStore.save(access)
    expect(resource.validate('tok-1.right')).not.toBe(null)
    expect(resource.validate('tok-1.WRONG')).toBe(null)
  })

  it('rejects an expired token', () => {
    const tokenStore = new ArrayTokenStore()
    const access = AccessToken.from({
      id: 'tok-1',
      secretHash: hashTokenSecret('s'),
      clientId: 'c',
      scopes: ['*'],
      expiresAt: 500,
      createdAt: 0,
    })
    tokenStore.save(access)

    expect(
      new ResourceServer({ tokens: tokenStore, now: fixedClock(499) }).validate('tok-1.s'),
    ).not.toBe(null)
    expect(
      new ResourceServer({ tokens: tokenStore, now: fixedClock(500) }).validate('tok-1.s'),
    ).toBe(null)
  })

  it('rejects a revoked token', () => {
    const tokenStore = new ArrayTokenStore()
    const access = AccessToken.from({
      id: 'tok-1',
      secretHash: hashTokenSecret('s'),
      clientId: 'c',
      scopes: ['*'],
      expiresAt: 1000,
      createdAt: 0,
      revoked: true,
    })
    tokenStore.save(access)
    const resource = new ResourceServer({ tokens: tokenStore, now: fixedClock(0) })
    expect(resource.validate('tok-1.s')).toBe(null)
  })
})

// ── Revocation ────────────────────────────────────────────────────────────────

describe('AuthorizationServer.revokeToken', () => {
  it('revokes an access token (and its paired refresh) by plaintext value', () => {
    const client = confidentialClient()
    const tokenStore = new ArrayTokenStore()
    const refreshStore = new ArrayRefreshTokenStore()
    const srv = server(client, { tokens: tokenStore, refreshTokens: refreshStore })
    const tokens = srv.issueToken('password', {
      client_id: client.id,
      client_secret: 'client-secret',
      username: 'jane',
      password: 'pw',
      scope: 'users:read',
    })

    const resource = new ResourceServer({ tokens: tokenStore, now: fixedClock(1_000_000) })
    expect(resource.validate(tokens.accessToken)).not.toBe(null)

    expect(srv.revokeToken(tokens.accessToken)).toBe(true)
    expect(resource.validate(tokens.accessToken)).toBe(null)

    // The paired refresh token is revoked too, so it cannot be used.
    expect(() =>
      srv.issueToken('refresh_token', {
        client_id: client.id,
        client_secret: 'client-secret',
        refresh_token: tokens.refreshToken!,
      }),
    ).toThrowError(OAuthError)
  })

  it('returns false for an unknown token rather than throwing (RFC 7009)', () => {
    const client = confidentialClient()
    const srv = server(client)
    expect(srv.revokeToken('garbage')).toBe(false)
    expect(srv.revokeToken('unknown.secret')).toBe(false)
  })
})

// ── OAuthError shape ──────────────────────────────────────────────────────────

describe('OAuthError shape on bad requests', () => {
  it('carries an RFC 6749 code and serialises to { error, error_description }', () => {
    const error = OAuthError.invalidRequest('Missing client_id.')
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('invalid_request')
    expect(error.description).toBe('Missing client_id.')
    expect(error.toResponseBody()).toEqual({
      error: 'invalid_request',
      error_description: 'Missing client_id.',
    })
  })

  it('an unsupported grant type throws unsupported_grant_type', () => {
    const client = confidentialClient()
    const srv = server(client)
    try {
      srv.issueToken('telepathy', { client_id: client.id })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(OAuthError)
      expect((error as OAuthError).code).toBe('unsupported_grant_type')
      expect((error as OAuthError).toResponseBody().error).toBe('unsupported_grant_type')
    }
  })

  it('a missing required token parameter throws invalid_request', () => {
    const client = confidentialClient()
    const srv = server(client)
    // client_credentials with no client_id.
    try {
      srv.issueToken('client_credentials', {})
      expect.unreachable('should have thrown')
    } catch (error) {
      expect((error as OAuthError).code).toBe('invalid_request')
    }
  })
})

// ── Opaque token scheme ───────────────────────────────────────────────────────

describe('opaque token scheme', () => {
  it('stores only the hash; the plaintext secret is unrecoverable from the record', () => {
    const client = confidentialClient()
    const tokenStore = new ArrayTokenStore()
    const srv = server(client, { tokens: tokenStore })
    const tokens = srv.issueToken('client_credentials', {
      client_id: client.id,
      client_secret: 'client-secret',
    })

    const parts = parseTokenValue(tokens.accessToken)
    expect(parts).not.toBe(null)
    expect(tokens.accessTokenRecord.secretHash).toBe(hashTokenSecret(parts!.secret))
    expect(tokens.accessTokenRecord.secretHash).not.toContain(parts!.secret)
    // The stored record matches what the store holds.
    expect(findAccessToken(tokenStore, parts!.id)?.secretHash).toBe(
      tokens.accessTokenRecord.secretHash,
    )
  })
})

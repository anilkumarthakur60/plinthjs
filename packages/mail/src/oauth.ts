/** Signing in to an SMTP server with OAuth: short-lived access tokens made from a refresh token. */

/** Options for {@link oauthToken}. */
export interface OAuthTokenOptions {
  /** Where tokens are issued: `google`, `microsoft`, or the token URL of another provider. */
  provider: string
  clientId: string
  clientSecret?: string
  /** The long-lived token you got when the mailbox owner approved your app. */
  refreshToken: string
  /** The permission to ask for. Microsoft needs one; it has a default. */
  scope?: string
  /** Inject the HTTP client and the clock. For tests. */
  fetch?: typeof fetch
  now?: () => number
}

const PROVIDERS: Readonly<Record<string, { url: string; scope?: string }>> = {
  google: { url: 'https://oauth2.googleapis.com/token' },
  microsoft: {
    url: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'https://outlook.office.com/SMTP.Send offline_access',
  },
}

/**
 * A function that resolves to a valid access token, for `SmtpOptions.accessToken`. A token is reused
 * until a minute before it ends, and messages sent at the same time share one request.
 */
export function oauthToken(options: OAuthTokenOptions): () => Promise<string> {
  const provider = PROVIDERS[options.provider] ?? { url: options.provider }
  if (!provider.url.startsWith('https://')) {
    throw new Error(
      `Unknown OAuth provider [${options.provider}]. Use google, microsoft or an https URL.`,
    )
  }
  const now = options.now ?? Date.now
  let { refreshToken } = options
  let current: { token: string; until: number } | undefined
  let request: Promise<string> | undefined

  const refresh = async (): Promise<string> => {
    const scope = options.scope ?? provider.scope
    const response = await (options.fetch ?? fetch)(provider.url, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: options.clientId,
        refresh_token: refreshToken,
        ...(options.clientSecret === undefined ? {} : { client_secret: options.clientSecret }),
        ...(scope === undefined ? {} : { scope }),
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string
      expires_in?: number
      refresh_token?: string
      error?: string
      error_description?: string
    }
    if (!response.ok || body.access_token === undefined) {
      const reason = body.error_description ?? body.error ?? 'no access token in the answer'
      throw new Error(`Could not get a mail access token (${String(response.status)}): ${reason}`)
    }
    // Some providers replace the refresh token each time.
    refreshToken = body.refresh_token ?? refreshToken
    current = { token: body.access_token, until: now() + ((body.expires_in ?? 3600) - 60) * 1000 }
    return current.token
  }

  return async () => {
    if (current !== undefined && now() < current.until) return current.token
    request ??= refresh().finally(() => {
      request = undefined
    })
    return request
  }
}

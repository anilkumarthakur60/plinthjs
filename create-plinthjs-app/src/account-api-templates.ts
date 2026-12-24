/**
 * Accounts for the starters without server-rendered pages. The controllers answer JSON and are the
 * same for all of them; `src/support/sign-in.ts` is what differs. The React and Vue apps sign in with
 * a session cookie, the API with an access token.
 */
import { passwordResetEmailJob, supportAccount } from './auth-templates'

/** `text` with each pair's first string replaced by its second. Throws when one is missing. */
export function adapt(text: string, changes: readonly (readonly [string, string])[]): string {
  let result = text
  for (const [from, to] of changes) {
    if (!result.includes(from)) throw new Error(`Template text not found: ${from.slice(0, 60)}`)
    result = result.replace(from, () => to)
  }
  return result
}

/** `text` without everything from `start` up to `end`. */
function without(text: string, start: string, end: string): string {
  const from = text.indexOf(start)
  const to = text.indexOf(end, from)
  if (from === -1 || to === -1) throw new Error(`Template text not found: ${start.slice(0, 60)}`)
  return text.slice(0, from) + text.slice(to)
}

/** The shared account helpers, without the redirect that logs in to the server-rendered pages. */
export const supportAccountSpa: string = adapt(
  without(supportAccount, '/** Log in and go to the dashboard', '/**\n * Set a new password.'),
  [
    ["import { auth, cookieOptions, rememberCookie } from './auth.js'\n", ''],
    ["import { redirect } from './http.js'\n", ''],
    ["import type { Request, Response } from '@plinthjs/http'\n", ''],
  ],
)

export const supportAccountApi: string = adapt(supportAccountSpa, [
  ['  EMAIL_VERIFIER,\n', '  ACCESS_TOKENS,\n  EMAIL_VERIFIER,\n'],
  [
    "import type { TwoFactorManager } from '@plinthjs/accounts'\n",
    "import type { TwoFactorManager } from '@plinthjs/accounts'\nimport type { DatabaseTokenStore } from '@plinthjs/api-tokens'\n",
  ],
  [
    'export const emailVerifier =',
    'export const accessTokens = (): DatabaseTokenStore => app().make<DatabaseTokenStore>(ACCESS_TOKENS)\nexport const emailVerifier =',
  ],
  [
    '/** Queue an email.',
    String.raw`/** A link into the website or app that uses this API, or into the API when FRONTEND_URL is not set. */
export function frontendUrl(path: string): string {
  const frontend = app().config.string('app.frontendUrl', '')
  return frontend === '' ? appUrl(path) : frontend.replace(/\/$/, '') + path
}

/** Queue an email.`,
  ],
  [
    ` * Set a new password. Every session and remembered device that used the old one is logged out: the
 * ShareCurrentUser middleware compares the password a session started with to the current one.
`,
    ' * Set a new password. Every access token the user has stops working.\n',
  ],
  [
    '  return users().update(id, { password',
    '  await accessTokens().deleteFor(id)\n  return users().update(id, { password',
  ],
])

export const passwordResetEmailJobApi: string = adapt(passwordResetEmailJob, [
  ['import { appUrl, passwordBroker }', 'import { frontendUrl, passwordBroker }'],
  ["url: appUrl('/reset-password/'", "url: frontendUrl('/reset-password/'"],
])

const publicUserSource = String.raw`/** What the API says about a user. Add a column here to send it to your frontend. */
export function publicUser(user: AccountUser): Record<string, unknown> {
  return {
    id: Number(user.getAuthIdentifier()),
    name: user.getAttribute('name'),
    email: user.getAttribute('email'),
    email_verified_at: user.getAttribute('email_verified_at') ?? null,
    two_factor: twoFactor().isEnabled(user),
    created_at: user.getAttribute('created_at') ?? null,
  }
}
`

export const signInSpa: string = String.raw`/** Signing in and out with a session cookie. */
import { Response } from '@plinthjs/http'
import { session } from '@plinthjs/session'

import { twoFactor, users } from './account.js'
import { auth, cookieOptions, currentUser, rememberCookie } from './auth.js'

import type { AccountUser } from '@plinthjs/accounts'
import type { Request } from '@plinthjs/http'

${publicUserSource}
/** Start a session for the user, with a long-lived cookie when they asked to be remembered. */
export async function signIn(
  request: Request,
  user: AccountUser,
  options: { remember?: boolean; status?: number } = {},
): Promise<Response> {
  const guard = auth(request)
  guard.login(user, options.remember)
  const response = Response.json({ user: publicUser(user) }, options.status)
  if (options.remember !== true) return response
  return response.cookie(rememberCookie(), await guard.remember(user), {
    ...cookieOptions(),
    maxAge: guard.getRememberDuration() * 60,
    httpOnly: true,
  })
}

export async function signOut(request: Request): Promise<Response> {
  await auth(request).logout()
  session(request).invalidate()
  return Response.json({ user: null }).cookie(rememberCookie(), '', {
    ...cookieOptions(),
    maxAge: 0,
    httpOnly: true,
  })
}

/** The signed-in user's row, or null for a guest. */
export async function signedIn(request: Request): Promise<AccountUser | null> {
  const user = currentUser(request)
  return user === null ? null : users().findById(user.id)
}
`

export const signInApi: string = String.raw`/** Signing in and out with an access token, sent as "Authorization: Bearer <token>". */
import { createToken, TokenGuard } from '@plinthjs/api-tokens'
import { Response } from '@plinthjs/http'

import { accessTokens, twoFactor, users } from './account.js'
import { app } from './container.js'

import type { AccountUser } from '@plinthjs/accounts'
import type { Request } from '@plinthjs/http'

${publicUserSource}
/** Make an access token for the user. The answer is the only place it is ever shown. */
export async function signIn(
  request: Request,
  user: AccountUser,
  options: { remember?: boolean; status?: number } = {},
): Promise<Response> {
  const days = app().config.integer('auth.tokens.expireDays', 90)
  const { plainTextToken } = await createToken(accessTokens(), {
    name: request.string('device').slice(0, 255) || 'API',
    tokenableId: user.getAuthIdentifier(),
    expiresAt: Date.now() + days * 86_400_000,
  })
  return Response.json({ user: publicUser(user), token: plainTextToken }, options.status)
}

/** Delete the token this request used. Tokens on other devices keep working. */
export async function signOut(request: Request): Promise<Response> {
  const token = await new TokenGuard(accessTokens()).authenticate(request.bearerToken() ?? '')
  if (token !== null) await accessTokens().delete(token.id)
  return Response.json({ user: null })
}

/** The user the request's access token belongs to, or null without a valid one. */
export async function signedIn(request: Request): Promise<AccountUser | null> {
  const id = await new TokenGuard(accessTokens()).authenticateToken(request.bearerToken() ?? '')
  return id === null ? null : users().findById(id)
}
`

export const middlewareAuthenticateJson: string = String.raw`/**
 * The authenticate route middleware: guests get a 401. After it, account(request) is the signed-in
 * user's row.
 */
import { HttpException } from '@plinthjs/http'

import { signedIn } from '../support/sign-in.js'

import type { AccountUser } from '@plinthjs/accounts'
import type { Middleware, Request } from '@plinthjs/http'

const ACCOUNT = 'app.account'

export function authenticate(): Middleware {
  return async (request, next) => {
    const user = await signedIn(request)
    if (user === null) throw new HttpException(401, 'Log in first.')
    return next(request.withAttribute(ACCOUNT, user))
  }
}

export function account(request: Request): AccountUser {
  const user = request.attribute<AccountUser>(ACCOUNT)
  if (user === undefined) throw new Error('This route needs the authenticate() middleware.')
  return user
}
`

export const middlewareVerifiedJson: string = String.raw`/**
 * The verified route middleware: only users who confirmed their email address may pass. Use it after
 * authenticate(), on routes that need it:
 *
 *   router.get('/api/billing', [BillingController, 'index']).middleware(authenticate(), verified())
 */
import { HttpException } from '@plinthjs/http'

import { account } from './authenticate.js'

import type { Middleware } from '@plinthjs/http'

export function verified(): Middleware {
  return async (request, next) => {
    if (!account(request).getAttribute('email_verified_at')) {
      throw new HttpException(403, 'Confirm your email address first.')
    }
    return next(request)
  }
}
`

export const authController: string = String.raw`/** Signing up, logging in and out, and forgotten passwords. */
import { AttemptToAuthenticate } from '@plinthjs/accounts'
import { PasswordStatus } from '@plinthjs/auth'
import { HttpException, Response } from '@plinthjs/http'
import { validate, ValidationError } from '@plinthjs/validation'

import { Controller } from './controller.js'
import { SendPasswordResetEmail } from '../jobs/send-password-reset-email.js'
import { SendVerificationEmail } from '../jobs/send-verification-email.js'
import { changePassword, hasher, passwordBroker, queueEmail, twoFactor, users } from '../support/account.js'
import { app } from '../support/container.js'
import { limiter } from '../support/http.js'
import { signIn, signOut } from '../support/sign-in.js'

import type { Request } from '@plinthjs/http'

export const PASSWORD_MESSAGES = {
  'password.min': 'Use at least 8 characters.',
  'password.confirmed': 'The two passwords do not match.',
}

export class AuthController extends Controller {
  /** POST /api/register */
  async register(request: Request): Promise<Response> {
    await validate(
      request,
      {
        name: 'required|string|max:255',
        email: 'required|email|max:255',
        password: 'required|string|min:8|confirmed',
      },
      PASSWORD_MESSAGES,
    )
    const email = request.string('email')
    if ((await users().findByEmail(email)) !== null) {
      throw new ValidationError({ email: ['That email address is already registered.'] })
    }
    const now = new Date().toISOString()
    const user = await users().create({
      name: request.string('name'),
      email,
      email_verified_at: null,
      password: hasher().make(request.string('password')),
      remember_token: null,
      created_at: now,
      updated_at: now,
    })
    await queueEmail(new SendVerificationEmail(Number(user.getAuthIdentifier())))
    return signIn(request, user, { status: 201 })
  }

  /**
   * POST /api/login. An account with two-factor authentication gets 202 and { two_factor: true };
   * send the same request again with a code from the authenticator app, or a recovery code.
   */
  async login(request: Request): Promise<Response> {
    await validate(request, { email: 'required|email', password: 'required|string' })
    const user = await new AttemptToAuthenticate(users(), hasher()).handle({
      email: request.string('email'),
      password: request.string('password'),
    })
    if (user === null) {
      throw new ValidationError({ email: ['These credentials do not match our records.'] })
    }
    if (twoFactor().isEnabled(user)) {
      const code = request.string('code').replaceAll(' ', '')
      if (code === '') return Response.json({ two_factor: true }, 202)
      // Counted per account, so changing IP address gives no extra guesses.
      const key = 'two-factor|' + String(user.getAuthIdentifier())
      if (limiter.tooManyAttempts(key, app().config.integer('auth.twoFactor.attempts', 5))) {
        throw new HttpException(429, 'Too many attempts. Wait a few minutes and try again.')
      }
      limiter.hit(key, app().config.integer('auth.twoFactor.seconds', 300))
      if (!(await twoFactor().challenge(user, code))) {
        throw new ValidationError({
          code: ['That code is not right. Check the time on your phone and try again.'],
        })
      }
      limiter.clear(key)
    }
    return signIn(request, user, { remember: request.boolean('remember') })
  }

  /** POST /api/logout */
  logout(request: Request): Promise<Response> {
    return signOut(request)
  }

  /** POST /api/forgot-password - the answer is the same whether or not the address has an account. */
  async forgotPassword(request: Request): Promise<Response> {
    await validate(request, { email: 'required|email|max:255' })
    // Not awaited: with QUEUE_CONNECTION=sync, the time it takes would give the answer away.
    void queueEmail(new SendPasswordResetEmail(request.string('email')))
    return Response.json({
      message: 'If that address has an account, a link to reset its password is on the way.',
    })
  }

  /** POST /api/reset-password/check - whether the link still works, to decide what the page shows. */
  async checkResetLink(request: Request): Promise<Response> {
    await validate(request, { token: 'required|string', email: 'required|email' })
    const email = request.string('email')
    return Response.json({
      valid: await passwordBroker().tokenIsValid({ email }, request.string('token')),
    })
  }

  /** POST /api/reset-password - with the token and email from the link. */
  async resetPassword(request: Request): Promise<Response> {
    await validate(
      request,
      {
        token: 'required|string',
        email: 'required|email',
        password: 'required|string|min:8|confirmed',
      },
      PASSWORD_MESSAGES,
    )
    const result = await passwordBroker().reset(
      {
        email: request.string('email'),
        token: request.string('token'),
        password: request.string('password'),
      },
      async (user, password) => {
        await changePassword(user.getAuthIdentifier(), password)
      },
    )
    if (result !== PasswordStatus.PasswordReset) {
      throw new ValidationError({
        token: ['That link has expired or was already used. Ask for a new one.'],
      })
    }
    return Response.json({ message: 'Your password is changed. Log in with the new one.' })
  }
}
`

export const accountController: string = String.raw`/**
 * The signed-in user's account: profile, password, email confirmation and two-factor authentication.
 * Anything that could take the account over asks for the current password first.
 */
import { qrSvg } from '@plinthjs/accounts'
import { Response } from '@plinthjs/http'
import { validate, ValidationError } from '@plinthjs/validation'

import { PASSWORD_MESSAGES } from './auth-controller.js'
import { Controller } from './controller.js'
import { SendVerificationEmail } from '../jobs/send-verification-email.js'
import { account } from '../middleware/authenticate.js'
import {
  changePassword,
  emailVerifier,
  hasher,
  queueEmail,
  twoFactor,
  users,
  VerifiableUser,
} from '../support/account.js'
import { app, db } from '../support/container.js'
import { publicUser, signedIn, signIn, signOut } from '../support/sign-in.js'

import type { AccountUser } from '@plinthjs/accounts'
import type { Request } from '@plinthjs/http'

export class AccountController extends Controller {
  /** GET /api/user - the user is null for a guest. */
  async show(request: Request): Promise<Response> {
    const user = await signedIn(request)
    return Response.json({ user: user === null ? null : publicUser(user) })
  }

  /** PUT /api/user */
  async update(request: Request): Promise<Response> {
    await validate(request, { name: 'required|string|max:255', email: 'required|email|max:255' })
    const user = account(request)
    const name = request.string('name')
    const email = request.string('email')
    if (email === user.getAttribute('email')) {
      const saved = await users().update(user.getAuthIdentifier(), { name })
      return Response.json({ user: publicUser(saved ?? user), message: 'Your profile is saved.' })
    }

    // Whoever controls the address can reset the password, so changing it needs the password.
    this.confirm(user, request, 'Enter your current password to change your email.')
    const taken = await users().findByEmail(email)
    if (taken !== null && taken.getAuthIdentifier() !== user.getAuthIdentifier()) {
      throw new ValidationError({ email: ['That email address is already registered.'] })
    }
    const saved = await users().update(user.getAuthIdentifier(), { name, email, email_verified_at: null })
    await queueEmail(new SendVerificationEmail(Number(user.getAuthIdentifier())))
    return Response.json({
      user: publicUser(saved ?? user),
      message: 'Your profile is saved. Check your inbox to confirm the new address.',
    })
  }

  /** PUT /api/user/password - logs out everywhere else, and answers like a login. */
  async updatePassword(request: Request): Promise<Response> {
    await validate(
      request,
      { current_password: 'required|string', password: 'required|string|min:8|confirmed' },
      PASSWORD_MESSAGES,
    )
    const user = account(request)
    this.confirm(user, request)
    const updated = await changePassword(user.getAuthIdentifier(), request.string('password'))
    return signIn(request, updated ?? user)
  }

  /** DELETE /api/user */
  async destroy(request: Request): Promise<Response> {
    const user = account(request)
    this.confirm(user, request)
    const answer = await signOut(request)
    await db().table('password_reset_tokens').where('email', String(user.getAttribute('email'))).delete()
{{revoke}}    await users().delete(user.getAuthIdentifier())
    return answer
  }

  /** POST /api/verify-email - send the confirmation link again. */
  async sendVerification(request: Request): Promise<Response> {
    await queueEmail(new SendVerificationEmail(Number(account(request).getAuthIdentifier())))
    return Response.json({ message: 'The link is on its way. Check your inbox.' })
  }

  /** GET /verify-email/{id}/{expires}/{signature} - the emailed link. Works without logging in. */
  async verify(request: Request): Promise<Response> {
    const user = await users().findById(request.param('id') ?? '')
    const verified =
      user !== null &&
      (await emailVerifier().verify(new VerifiableUser(user), {
        expires: Number(request.param('expires')),
        signature: request.param('signature') ?? '',
      }))
{{verified}}
  }

  /** POST /api/user/two-factor - make a key; it takes effect once a code confirms it. */
  async enableTwoFactor(request: Request): Promise<Response> {
    const user = account(request)
    this.confirm(user, request)
    if (twoFactor().isEnabled(user)) {
      throw new ValidationError({ current_password: ['Two-factor authentication is already on.'] })
    }
    const key = await twoFactor().enable(user)
    const url = twoFactor()
      .getProvider()
      .qrCodeUrl(app().config.string('app.name'), String(user.getAttribute('email')), key)
    return Response.json({
      key: (key.match(/.{1,4}/g) ?? []).join(' '),
      url,
      qr: qrSvg(url, { label: 'QR code to scan with your authenticator app' }),
    })
  }

  /** POST /api/user/two-factor/confirm - the recovery codes are shown only in this answer. */
  async confirmTwoFactor(request: Request): Promise<Response> {
    const user = account(request)
    const confirmed = twoFactor().isEnabled(user)
      ? null
      : await twoFactor().confirm(user, request.string('code').replaceAll(' ', ''))
    if (confirmed === null) {
      throw new ValidationError({
        code: ['That code is not right. Check the time on your phone and try again.'],
      })
    }
    return Response.json({ recovery_codes: confirmed.recoveryCodes })
  }

  /** DELETE /api/user/two-factor */
  async disableTwoFactor(request: Request): Promise<Response> {
    const user = account(request)
    this.confirm(user, request)
    await twoFactor().disable(user)
    return Response.json({ message: 'Two-factor authentication is off.' })
  }

  private confirm(
    user: AccountUser,
    request: Request,
    message = 'That is not your current password.',
  ): void {
    const password = request.string('current_password')
    if (password === '' || !hasher().check(password, user.getAuthPassword())) {
      throw new ValidationError({ current_password: [message] })
    }
  }
}
`

export const accountControllerSpa: string = adapt(accountController, [
  ['{{revoke}}', ''],
  [
    '{{verified}}',
    "    return Response.redirectTo('/dashboard?verified=' + (verified ? 'yes' : 'no'))",
  ],
])

export const accountControllerApi: string = adapt(accountController, [
  ['{{revoke}}', '    await accessTokens().deleteFor(user.getAuthIdentifier())\n'],
  ['import {\n  changePassword,', 'import {\n  accessTokens,\n  changePassword,'],
  ['  emailVerifier,\n  hasher,', '  emailVerifier,\n  frontendUrl,\n  hasher,'],
  [
    '{{verified}}',
    `    if (app().config.string('app.frontendUrl', '') !== '') {
      return Response.redirectTo(frontendUrl('/?verified=' + (verified ? 'yes' : 'no')))
    }
    return verified
      ? Response.json({ message: 'Your email address is confirmed.' })
      : Response.json({ message: 'That link has expired or is for another address.' }, 403)`,
  ],
])

export const routesAccount: string = String.raw`/** The account endpoints. How often each may be called is set in config/auth.ts. */
import { AccountController } from '../controllers/account-controller.js'
import { AuthController } from '../controllers/auth-controller.js'
import { authenticate } from '../middleware/authenticate.js'
import { throttleAuth } from '../support/http.js'

import type { Router } from '@plinthjs/http'

export function registerAccountRoutes(router: Router): void {
  router.get('/verify-email/{id}/{expires}/{signature}', [AccountController, 'verify']).name('verification.verify')

  router.group({ prefix: '/api' }, (routes) => {
    routes.post('/register', [AuthController, 'register']).middleware(throttleAuth()).name('register')
    routes.post('/login', [AuthController, 'login']).middleware(throttleAuth()).name('login')
    routes.post('/logout', [AuthController, 'logout']).name('logout')
    routes.post('/forgot-password', [AuthController, 'forgotPassword']).middleware(throttleAuth()).name('password.email')
    routes.post('/reset-password/check', [AuthController, 'checkResetLink']).middleware(throttleAuth('resetLink'))
    routes.post('/reset-password', [AuthController, 'resetPassword']).middleware(throttleAuth()).name('password.update')
    routes.get('/user', [AccountController, 'show']).name('user')
  })

  router.group({ prefix: '/api', middleware: [authenticate()] }, (routes) => {
    routes.post('/verify-email', [AccountController, 'sendVerification']).middleware(throttleAuth()).name('verification.send')
    routes.put('/user', [AccountController, 'update']).middleware(throttleAuth('settings')).name('user.update')
    routes.put('/user/password', [AccountController, 'updatePassword']).middleware(throttleAuth()).name('user.password')
    routes.delete('/user', [AccountController, 'destroy']).middleware(throttleAuth()).name('user.destroy')
    routes.post('/user/two-factor', [AccountController, 'enableTwoFactor']).middleware(throttleAuth()).name('two-factor.enable')
    routes.post('/user/two-factor/confirm', [AccountController, 'confirmTwoFactor']).middleware(throttleAuth()).name('two-factor.confirm')
    routes.delete('/user/two-factor', [AccountController, 'disableTwoFactor']).middleware(throttleAuth()).name('two-factor.disable')
  })
}
`

export const migrationCreateTokens: string = String.raw`/** Create the personal_access_tokens table. Only a hash of each token is stored. */
import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('personal_access_tokens', (table) => {
      table.string('id', 36).primary()
      table.string('name')
      table.string('token', 64)
      table.text('abilities')
      table.string('tokenable_type').nullable()
      table.string('tokenable_id', 36).nullable().index()
      table.bigInteger('last_used_at').nullable()
      table.bigInteger('expires_at').nullable()
      table.bigInteger('created_at')
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('personal_access_tokens')
  }
}
`

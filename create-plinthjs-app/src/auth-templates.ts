/* eslint-disable @typescript-eslint/no-inferrable-types -- isolatedDeclarations needs the type on interpolated templates */
/** Generated files for accounts in the web starter: recovery, verification, two-factor and settings. */
import { field, passwordField } from './ui-templates'

export const userRepository: string = String.raw`/**
 * Reads and writes the users table for @plinthjs/accounts. The two-factor secret is encrypted with
 * APP_KEY, so a copy of the database alone is not enough to produce codes.
 */
import { AccountUser } from '@plinthjs/accounts'

import type { UserAttributes, UserRepository } from '@plinthjs/accounts'
import type { Connection } from '@plinthjs/database'
import type { Encrypter } from '@plinthjs/encryption'

export class DatabaseUserRepository implements UserRepository {
  constructor(
    private readonly db: Connection,
    private readonly encrypter: () => Encrypter,
  ) {}

  findByEmail(email: string): Promise<AccountUser | null> {
    return this.find('email', email)
  }

  findById(id: string | number): Promise<AccountUser | null> {
    return this.find('id', id)
  }

  async create(attributes: UserAttributes): Promise<AccountUser> {
    const now = new Date().toISOString()
    const id = await this.db
      .table('users')
      .insertGetId({ created_at: now, updated_at: now, ...this.toRow(attributes) })
    const user = await this.findById(Number(id))
    if (user === null) throw new Error('The new user could not be read back.')
    return user
  }

  async update(id: string | number, attributes: UserAttributes): Promise<AccountUser | null> {
    await this.db
      .table('users')
      .where('id', id)
      .update({ ...this.toRow(attributes), updated_at: new Date().toISOString() })
    return this.findById(id)
  }

  async delete(id: string | number): Promise<void> {
    await this.db.table('users').where('id', id).delete()
  }

  private async find(column: string, value: string | number): Promise<AccountUser | null> {
    const row = await this.db.table('users').where(column, value).first()
    if (row === null) return null
    const secret = row['two_factor_secret']
    return new AccountUser({
      ...row,
      two_factor_secret: typeof secret === 'string' ? this.encrypter().decryptString(secret) : null,
    })
  }

  private toRow(attributes: UserAttributes): UserAttributes {
    const secret = attributes.two_factor_secret
    if (typeof secret !== 'string') return attributes
    return { ...attributes, two_factor_secret: this.encrypter().encryptString(secret) }
  }
}
`

export const supportAccount: string = String.raw`/**
 * What the account pages share: the services bound in AuthServiceProvider, and the steps that more
 * than one page takes.
 */
import { AccountUser } from '@plinthjs/accounts'

import {
  EMAIL_VERIFIER,
  HASHER,
  PASSWORD_BROKER,
  TWO_FACTOR,
  USERS,
} from '../providers/auth-service-provider.js'
import { LOGGER } from '../providers/app-service-provider.js'
import { auth, cookieOptions, rememberCookie } from './auth.js'
import { app } from './container.js'
import { redirect } from './http.js'
import { dispatch } from './queue.js'

import type { DatabaseUserRepository } from '../auth/database-user-repository.js'
import type { TwoFactorManager } from '@plinthjs/accounts'
import type { EmailVerifier, MustVerifyEmail, PasswordBroker } from '@plinthjs/auth'
import type { Hasher } from '@plinthjs/encryption'
import type { Request, Response } from '@plinthjs/http'
import type { Logger } from '@plinthjs/logging'
import type { Job } from '@plinthjs/queue'

export const users = (): DatabaseUserRepository => app().make<DatabaseUserRepository>(USERS)
export const hasher = (): Hasher => app().make<Hasher>(HASHER)
export const twoFactor = (): TwoFactorManager => app().make<TwoFactorManager>(TWO_FACTOR)
export const passwordBroker = (): PasswordBroker => app().make<PasswordBroker>(PASSWORD_BROKER)
export const emailVerifier = (): EmailVerifier => app().make<EmailVerifier>(EMAIL_VERIFIER)

/** An absolute link into this app. Built from APP_URL, never from the request's Host header. */
export function appUrl(path: string): string {
  return app().config.string('app.url', 'http://localhost:3000').replace(/\/$/, '') + path
}

/** Queue an email. A queue or mail server that is down is logged, not shown to the visitor. */
export async function queueEmail(job: Job): Promise<void> {
  try {
    await dispatch(job)
  } catch (error) {
    app().make<Logger>(LOGGER).error('Could not queue ' + job.constructor.name, { error: String(error) })
  }
}

/** Log in and go to the dashboard, with a long-lived cookie when the visitor asked to be remembered. */
export async function completeLogin(
  request: Request,
  user: AccountUser,
  remember: boolean,
): Promise<Response> {
  const guard = auth(request)
  guard.login(user, remember)
  const response = redirect('/dashboard')
  if (!remember) return response
  return response.cookie(rememberCookie(), await guard.remember(user), {
    ...cookieOptions(),
    maxAge: guard.getRememberDuration() * 60,
    httpOnly: true,
  })
}

/**
 * Set a new password. Every session and remembered device that used the old one is logged out: the
 * ShareCurrentUser middleware compares the password a session started with to the current one.
 */
export async function changePassword(id: string | number, password: string): Promise<AccountUser | null> {
  return users().update(id, { password: hasher().make(password), remember_token: null })
}

/** A user whose email address can be confirmed. */
export class VerifiableUser extends AccountUser implements MustVerifyEmail {
  constructor(user: AccountUser) {
    super(user.attributes)
  }

  getEmailForVerification(): string {
    return String(this.getAttribute('email'))
  }

  hasVerifiedEmail(): boolean {
    return Boolean(this.getAttribute('email_verified_at'))
  }

  async markEmailAsVerified(): Promise<void> {
    await users().update(this.getAuthIdentifier(), { email_verified_at: new Date().toISOString() })
  }
}
`

export const supportMail: string = String.raw`/** One layout for the emails the app sends: a heading, a sentence or two, a button and a footnote. */
import { Mailable } from '@plinthjs/mail'

import { MAIL } from '../providers/mail-service-provider.js'
import { app } from './container.js'

import type { MailManager } from '@plinthjs/mail'

export interface ActionEmail {
  to: string
  subject: string
  heading: string
  text: string
  button: string
  url: string
  /** What to do when the reader did not ask for this. */
  footnote: string
}

export async function sendActionEmail(email: ActionEmail): Promise<void> {
  await app()
    .make<MailManager>(MAIL)
    .mailer()
    .send(
      new Mailable()
        .to(email.to)
        .subject(email.subject)
        .text(email.text + '\n\n' + email.button + ': ' + email.url + '\n\n' + email.footnote + '\n')
        .html(html(email)),
    )
}

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** Inline styles and a single column: email clients support little else. */
function html(email: ActionEmail): string {
  return (
    '<div style="max-width:480px;margin:0 auto;padding:32px 24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:16px;line-height:1.6;color:#15191b">' +
    '<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">' + escape(email.heading) + '</h1>' +
    '<p style="margin:0 0 24px">' + escape(email.text) + '</p>' +
    '<p style="margin:0 0 24px"><a href="' + escape(email.url) + '" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#0b6e4f;color:#ffffff;font-weight:600;text-decoration:none">' + escape(email.button) + '</a></p>' +
    '<p style="margin:0;font-size:14px;color:#5c666b">' + escape(email.footnote) + '</p>' +
    '</div>'
  )
}
`

export const verificationEmailJob: string = String.raw`/**
 * Emails a link that confirms the user's address. Sent on sign-up, when the address changes, and on
 * request. It is given an id rather than the user, because a job is stored as JSON and the row may
 * change before the job runs.
 */
import { Job } from '@plinthjs/queue'

import { app } from '../support/container.js'
import { appUrl, emailVerifier, users, VerifiableUser } from '../support/account.js'
import { sendActionEmail } from '../support/mail.js'

export class SendVerificationEmail extends Job {
  override tries = 3

  constructor(readonly userId: number) {
    super()
  }

  /** Seconds to wait before the second and third attempt. */
  override backoff(): number[] {
    return [10, 60]
  }

  override async handle(): Promise<void> {
    const found = await users().findById(this.userId)
    if (found === null) return
    const user = new VerifiableUser(found)
    if (user.hasVerifiedEmail()) return

    const appName = app().config.string('app.name')
    const { expires, signature } = emailVerifier().sign(user)
    await sendActionEmail({
      to: user.getEmailForVerification(),
      subject: 'Confirm your email address for ' + appName,
      heading: 'Confirm your email address',
      text: 'Hi ' + String(user.getAttribute('name')) + ', confirm that this address belongs to your ' + appName + ' account. The link works for one hour.',
      button: 'Confirm email address',
      url: appUrl('/verify-email/' + [this.userId, expires, signature].join('/')),
      footnote: 'If you did not create this account, you can ignore this email.',
    })
  }
}
`

export const passwordResetEmailJob: string = String.raw`/**
 * Emails a password reset link, if the address has an account. The token is made here, when the job
 * runs, so it is never stored in the queue.
 */
import { Job } from '@plinthjs/queue'

import { app } from '../support/container.js'
import { appUrl, passwordBroker } from '../support/account.js'
import { sendActionEmail } from '../support/mail.js'

export class SendPasswordResetEmail extends Job {
  override tries = 3

  constructor(readonly email: string) {
    super()
  }

  /** Seconds to wait before the second and third attempt. */
  override backoff(): number[] {
    return [10, 60]
  }

  override async handle(): Promise<void> {
    const appName = app().config.string('app.name')
    await passwordBroker().sendResetLink({ email: this.email }, async (_user, token) => {
      await sendActionEmail({
        to: this.email,
        subject: 'Reset your ' + appName + ' password',
        heading: 'Reset your password',
        text: 'Someone asked to reset the password of your ' + appName + ' account. The link works once, for one hour.',
        button: 'Choose a new password',
        url: appUrl('/reset-password/' + token + '?email=' + encodeURIComponent(this.email)),
        footnote: 'If it was not you, ignore this email. Your password stays the same.',
      })
    })
  }
}
`

export const passwordResetController: string = String.raw`/** Forgotten passwords: ask for a link, then choose a new password. */
import { PasswordStatus } from '@plinthjs/auth'
import { validate } from '@plinthjs/validation'

import { Controller } from '../controller.js'
import { SendPasswordResetEmail } from '../../jobs/send-password-reset-email.js'
import { changePassword, passwordBroker, queueEmail } from '../../support/account.js'
import { redirect } from '../../support/http.js'
import { view } from '../../support/view.js'

import type { Request, Response } from '@plinthjs/http'

export class PasswordResetController extends Controller {
  /** GET /forgot-password */
  create(request: Request): Response {
    return view(request, 'auth.forgot-password')
  }

  /** POST /forgot-password - the answer is the same whether or not the address has an account. */
  async store(request: Request): Promise<Response> {
    await validate(request, { email: 'required|email|max:255' })
    // Not awaited: with QUEUE_CONNECTION=sync, the time it takes would give the answer away.
    void queueEmail(new SendPasswordResetEmail(request.string('email')))
    return redirect('/forgot-password').with(
      'status',
      'If that address has an account, a link to reset its password is on the way.',
    )
  }

  /** GET /reset-password/{token} - the page the emailed link opens. */
  async edit(request: Request): Promise<Response> {
    const token = request.param('token') ?? ''
    const email = String(request.query('email') ?? '')
    if (!(await passwordBroker().tokenIsValid({ email }, token))) return this.linkExpired(email)
    // Not kept by the browser, so Back does not show the form again once the link is used.
    return view(request, 'auth.reset-password', { token, email }).header('Cache-Control', 'no-store')
  }

  /** POST /reset-password */
  async update(request: Request): Promise<Response> {
    await validate(
      request,
      {
        token: 'required|string',
        email: 'required|email',
        password: 'required|string|min:8|confirmed',
      },
      {
        'password.min': 'Use at least 8 characters.',
        'password.confirmed': 'The two passwords do not match.',
      },
    )
    const email = request.string('email')
    const result = await passwordBroker().reset(
      { email, token: request.string('token'), password: request.string('password') },
      async (user, password) => {
        await changePassword(user.getAuthIdentifier(), password)
      },
    )
    if (result !== PasswordStatus.PasswordReset) return this.linkExpired(email)
    return redirect('/login').with('status', 'Your password is changed. Log in with the new one.')
  }

  private linkExpired(email: string): Response {
    return redirect('/forgot-password')
      .withErrors({ email: 'That link has expired or was already used. Ask for a new one.' })
      .withInput({ email })
  }
}
`

export const emailVerificationController: string = String.raw`/** Confirming an email address. */
import { session } from '@plinthjs/session'

import { Controller } from '../controller.js'
import { SendVerificationEmail } from '../../jobs/send-verification-email.js'
import { emailVerifier, queueEmail, users, VerifiableUser } from '../../support/account.js'
import { currentUser } from '../../support/auth.js'
import { back, redirect } from '../../support/http.js'

import type { Request, Response } from '@plinthjs/http'

export class EmailVerificationController extends Controller {
  /** GET /verify-email/{id}/{expires}/{signature} - works without logging in, on any device. */
  async verify(request: Request): Promise<Response> {
    const user = await users().findById(request.param('id') ?? '')
    const confirmed =
      user !== null &&
      (await emailVerifier().verify(new VerifiableUser(user), {
        expires: Number(request.param('expires')),
        signature: request.param('signature') ?? '',
      }))
    return redirect(currentUser(request) === null ? '/login' : '/dashboard').with(
      'status',
      confirmed
        ? 'Your email address is confirmed.'
        : 'That link has expired or is for another address. Log in to ask for a new one.',
    )
  }

  /** POST /verify-email - send the link again. */
  async store(request: Request): Promise<Response> {
    const user = currentUser(request)
    if (user !== null) await queueEmail(new SendVerificationEmail(user.id))
    session(request).flash('status', 'The link is on its way. Check your inbox.')
    return back(request)
  }
}
`

export const twoFactorChallengeController: string = String.raw`/** The second step of logging in, for accounts with two-factor authentication. */
import { session } from '@plinthjs/session'

import { Controller } from '../controller.js'
import { completeLogin, twoFactor, users } from '../../support/account.js'
import { app } from '../../support/container.js'
import { limiter, redirect } from '../../support/http.js'
import { view } from '../../support/view.js'

import type { Request, Response } from '@plinthjs/http'

/** Session key set by AuthenticatedSessionController once the password was right. */
export const PENDING_LOGIN = 'auth.two_factor'

export interface PendingLogin {
  id: number
  remember: boolean
  /** When the password was accepted, in milliseconds. */
  at: number
}

export class TwoFactorChallengeController extends Controller {
  /** GET /two-factor-challenge */
  create(request: Request): Response {
    return this.pending(request) === null
      ? redirect('/login')
      : view(request, 'auth.two-factor-challenge')
  }

  /** POST /two-factor-challenge - a code from the authenticator app, or a recovery code. */
  async store(request: Request): Promise<Response> {
    const pending = this.pending(request)
    if (pending === null) return redirect('/login')

    // Counted per account, so changing IP address or starting over gives no extra guesses.
    const key = 'two-factor|' + String(pending.id)
    if (limiter.tooManyAttempts(key, app().config.integer('auth.twoFactor.attempts', 5))) {
      return this.refuse('Too many attempts. Wait a few minutes and try again.')
    }
    limiter.hit(key, app().config.integer('auth.twoFactor.seconds', 300))

    const user = await users().findById(pending.id)
    const code = request.string('code').replaceAll(' ', '')
    if (user === null || code === '' || !(await twoFactor().challenge(user, code))) {
      return this.refuse('That code is not right. Check the time on your phone and try again.')
    }
    limiter.clear(key)
    session(request).forget(PENDING_LOGIN)
    return completeLogin(request, user, pending.remember)
  }

  private pending(request: Request): PendingLogin | null {
    const pending = session(request).get<PendingLogin>(PENDING_LOGIN)
    const minutes = app().config.integer('auth.twoFactor.expire', 10)
    return pending !== null && Date.now() - pending.at < minutes * 60_000 ? pending : null
  }

  private refuse(message: string): Response {
    return redirect('/two-factor-challenge').withErrors({ code: message })
  }
}
`

export const settingsController: string = String.raw`/**
 * The account settings page: profile, password, two-factor authentication and deleting the account.
 * Anything that could take the account over asks for the current password first.
 */
import { qrSvg } from '@plinthjs/accounts'
import { session } from '@plinthjs/session'
import { validate } from '@plinthjs/validation'

import { Controller } from './controller.js'
import { SendVerificationEmail } from '../jobs/send-verification-email.js'
import { changePassword, hasher, queueEmail, twoFactor, users } from '../support/account.js'
import { auth, currentUser } from '../support/auth.js'
import { app, db } from '../support/container.js'
import { redirect } from '../support/http.js'
import { view } from '../support/view.js'

import type { AccountUser } from '@plinthjs/accounts'
import type { Request, Response } from '@plinthjs/http'

const WRONG_PASSWORD = 'That is not your current password.'

export class SettingsController extends Controller {
  /** GET /settings */
  async index(request: Request): Promise<Response> {
    const user = await this.account(request)
    const secret = user.twoFactor?.secret ?? null
    const enabled = twoFactor().isEnabled(user)
    const codes = session(request).get<string[]>('recoveryCodes') ?? []
    const setupUrl =
      enabled || secret === null
        ? ''
        : twoFactor()
            .getProvider()
            .qrCodeUrl(app().config.string('app.name'), String(user.getAttribute('email')), secret)
    return view(request, 'settings', {
      twoFactorEnabled: enabled,
      // Set while the user still has to prove that their app shows the right codes.
      setupKey: enabled || secret === null ? '' : (secret.match(/.{1,4}/g) ?? []).join(' '),
      setupUrl,
      setupCode: setupUrl === '' ? '' : qrSvg(setupUrl, { label: 'QR code to scan with your authenticator app' }),
      recoveryCodes: codes.join('\n'),
    })
  }

  /** POST /settings/profile */
  async updateProfile(request: Request): Promise<Response> {
    await validate(request, { name: 'required|string|max:255', email: 'required|email|max:255' })
    const user = await this.account(request)
    const name = request.string('name')
    const email = request.string('email')
    if (email === user.getAttribute('email')) {
      await users().update(user.getAuthIdentifier(), { name })
      return this.saved('Your profile is saved.')
    }

    // Whoever controls the address can reset the password, so changing it needs the password.
    if (!this.confirms(user, request.string('profile_password'))) {
      return this.refuse({ profile_password: 'Enter your current password to change your email.' }, { name, email })
    }
    const taken = await users().findByEmail(email)
    if (taken !== null && taken.getAuthIdentifier() !== user.getAuthIdentifier()) {
      return this.refuse({ email: 'That email address is already registered.' }, { name, email })
    }
    await users().update(user.getAuthIdentifier(), { name, email, email_verified_at: null })
    await queueEmail(new SendVerificationEmail(Number(user.getAuthIdentifier())))
    return this.saved('Your profile is saved. Check your inbox to confirm the new address.')
  }

  /** POST /settings/password - also logs out every other device. */
  async updatePassword(request: Request): Promise<Response> {
    await validate(
      request,
      { current_password: 'required|string', password: 'required|string|min:8|confirmed' },
      {
        'password.min': 'Use at least 8 characters.',
        'password.confirmed': 'The two passwords do not match.',
      },
    )
    const user = await this.account(request)
    if (!this.confirms(user, request.string('current_password'))) {
      return this.refuse({ current_password: WRONG_PASSWORD })
    }
    const updated = await changePassword(user.getAuthIdentifier(), request.string('password'))
    if (updated !== null) auth(request).login(updated)
    return this.saved('Your password is changed. Every other device is logged out.')
  }

  /** POST /settings/two-factor - make a key; it takes effect once a code confirms it. */
  async enableTwoFactor(request: Request): Promise<Response> {
    const user = await this.account(request)
    if (twoFactor().isEnabled(user)) return redirect('/settings')
    if (!this.confirms(user, request.string('two_factor_password'))) {
      return this.refuse({ two_factor_password: WRONG_PASSWORD })
    }
    await twoFactor().enable(user)
    return redirect('/settings')
  }

  /** POST /settings/two-factor/confirm */
  async confirmTwoFactor(request: Request): Promise<Response> {
    const user = await this.account(request)
    if (twoFactor().isEnabled(user)) return redirect('/settings')
    const confirmed = await twoFactor().confirm(user, request.string('code').replaceAll(' ', ''))
    if (confirmed === null) {
      return this.refuse({ code: 'That code is not right. Check the time on your phone and try again.' })
    }
    return this.saved('Two-factor authentication is on.').with('recoveryCodes', confirmed.recoveryCodes)
  }

  /** POST /settings/two-factor/disable */
  async disableTwoFactor(request: Request): Promise<Response> {
    const user = await this.account(request)
    if (!this.confirms(user, request.string('two_factor_password'))) {
      return this.refuse({ two_factor_password: WRONG_PASSWORD })
    }
    await twoFactor().disable(user)
    return this.saved('Two-factor authentication is off.')
  }

  /** POST /settings/delete */
  async destroy(request: Request): Promise<Response> {
    const user = await this.account(request)
    if (!this.confirms(user, request.string('delete_password'))) {
      return this.refuse({ delete_password: WRONG_PASSWORD })
    }
    await db().table('password_reset_tokens').where('email', String(user.getAttribute('email'))).delete()
    await users().delete(user.getAuthIdentifier())
    session(request).invalidate()
    return redirect('/').with('status', 'Your account is deleted.')
  }

  /** The signed-in user's row. The authenticate middleware runs first, so there is one. */
  private async account(request: Request): Promise<AccountUser> {
    const user = await users().findById(currentUser(request)?.id ?? 0)
    if (user === null) throw new Error('The signed-in user no longer exists.')
    return user
  }

  private confirms(user: AccountUser, password: string): boolean {
    return password !== '' && hasher().check(password, user.getAuthPassword())
  }

  private saved(message: string): Response {
    return redirect('/settings').with('status', message)
  }

  private refuse(errors: Record<string, string>, input: Record<string, string> = {}): Response {
    return redirect('/settings').withErrors(errors).withInput(input)
  }
}
`

export const middlewareVerified: string = String.raw`/**
 * The verified route middleware: only users who confirmed their email address may pass. Use it after
 * authenticate(), on routes that need it:
 *
 *   router.get('/billing', [BillingController, 'index']).middleware(authenticate(), verified())
 */
import { currentUser } from '../support/auth.js'
import { redirect } from '../support/http.js'

import type { Middleware } from '@plinthjs/http'

export function verified(): Middleware {
  return async (request, next) => {
    if (!currentUser(request)?.email_verified_at) {
      return redirect('/dashboard').with('status', 'Confirm your email address to open that page.')
    }
    return next(request)
  }
}
`

export const forgotPasswordView: string = `@extends('layouts.app')

@section('title', 'Reset your password')

@section('content')
  <div class="narrow">
    <h1>Reset your password</h1>
    <p>Enter your email address and we will send you a link.</p>
    <form class="form" method="POST" action="/forgot-password">
      @csrf${field('email', 'Email', 'email', "{{ old('email') }}", 'autocomplete="email" maxlength="255" autofocus')}
      <button type="submit" class="button button-primary button-wide">Send the link</button>
    </form>
    <p class="form-foot"><a href="/login">Back to log in</a></p>
  </div>
@endsection
`

export const resetPasswordView: string = `@extends('layouts.app')

@section('title', 'Choose a new password')

@section('content')
  <div class="narrow">
    <h1>Choose a new password</h1>
    <p>For {{ email }}. Every device that is logged in now will be logged out.</p>
    <form class="form" method="POST" action="/reset-password">
      @csrf
      <input type="hidden" name="token" value="{{ token }}" />
      <input type="hidden" name="email" value="{{ email }}" autocomplete="username" />${passwordField('password', 'New password', '', 'autocomplete="new-password" minlength="8" autofocus', 'At least 8 characters.')}${passwordField('password_confirmation', 'Confirm new password', '', 'autocomplete="new-password" minlength="8"')}
      <button type="submit" class="button button-primary button-wide">Change password</button>
    </form>
  </div>
@endsection
`

export const twoFactorChallengeView: string = `@extends('layouts.app')

@section('title', 'Two-factor authentication')

@section('content')
  <div class="narrow">
    <h1>Enter your code</h1>
    <p>Open your authenticator app and enter the 6-digit code. Lost your phone? Use a recovery code.</p>
    <form class="form" method="POST" action="/two-factor-challenge">
      @csrf${field('code', 'Code', 'text', '', 'autocomplete="one-time-code" autocapitalize="off" spellcheck="false" autofocus')}
      <button type="submit" class="button button-primary button-wide">Log in</button>
    </form>
    <p class="form-foot"><a href="/login">Start over</a></p>
  </div>
@endsection
`

export const settingsView: string = `@extends('layouts.app')

@section('title', 'Settings')

@section('content')
  <div class="page-title">
    <h1>Settings</h1>
    <p>Your profile and how you log in.</p>
  </div>
  @if (recoveryCodes)
    <section class="panel recovery" aria-labelledby="recovery">
      <h2 id="recovery">Save your recovery codes</h2>
      <p>Each one logs you in once if you lose your phone. They are shown only now.</p>
      <pre>{{ recoveryCodes }}</pre>
    </section>
  @endif
  <div class="columns">
    <section class="panel" aria-labelledby="profile">
      <h2 id="profile">Profile</h2>
      <form class="form" method="POST" action="/settings/profile">
        @csrf${field('name', 'Name', 'text', "{{ old('name', user.name) }}", 'autocomplete="name" maxlength="255"')}${field('email', 'Email', 'email', "{{ old('email', user.email) }}", 'autocomplete="email" maxlength="255"')}${passwordField('profile_password', 'Current password', '', 'autocomplete="current-password"', 'Only needed to change your email address.').replace(' required ', ' ')}
        <button type="submit" class="button button-primary">Save profile</button>
      </form>
    </section>
    <section class="panel" aria-labelledby="password-title">
      <h2 id="password-title">Password</h2>
      <form class="form" method="POST" action="/settings/password">
        @csrf${passwordField('current_password', 'Current password', '', 'autocomplete="current-password"')}${passwordField('password', 'New password', '', 'autocomplete="new-password" minlength="8"', 'At least 8 characters.')}${passwordField('password_confirmation', 'Confirm new password', '', 'autocomplete="new-password" minlength="8"')}
        <button type="submit" class="button button-primary">Change password</button>
      </form>
    </section>
    <section class="panel" aria-labelledby="two-factor">
      <h2 id="two-factor">Two-factor authentication</h2>
      @if (twoFactorEnabled)
        <p>On. Logging in takes your password and a code from your phone.</p>
        <form class="form" method="POST" action="/settings/two-factor/disable">
          @csrf${passwordField('two_factor_password', 'Current password', '', 'autocomplete="current-password"')}
          <button type="submit" class="button button-outline">Turn off</button>
        </form>
      @elseif (setupKey)
        <p>Scan this with your authenticator app, then enter the code it shows.</p>
        <div class="qr">{!! setupCode !!}</div>
        <p>On your phone? <a href="{{ setupUrl }}">Open the app</a>, or type this key into it:</p>
        <pre>{{ setupKey }}</pre>
        <form class="form" method="POST" action="/settings/two-factor/confirm">
          @csrf${field('code', 'Code', 'text', '', 'autocomplete="one-time-code" inputmode="numeric"')}
          <button type="submit" class="button button-primary">Turn on</button>
        </form>
      @else
        <p>Off. Add a code from your phone to your password when you log in.</p>
        <form class="form" method="POST" action="/settings/two-factor">
          @csrf${passwordField('two_factor_password', 'Current password', '', 'autocomplete="current-password"')}
          <button type="submit" class="button button-primary">Set up</button>
        </form>
      @endif
    </section>
    <section class="panel" aria-labelledby="delete">
      <h2 id="delete">Delete account</h2>
      <p>This removes your account for good.</p>
      <form class="form" method="POST" action="/settings/delete">
        @csrf${passwordField('delete_password', 'Current password', '', 'autocomplete="current-password"')}
        <button type="submit" class="button button-danger">Delete my account</button>
      </form>
    </section>
  </div>
@endsection
`

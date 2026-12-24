/**
 * Drives the account pages of a generated web app the way a browser would: sign up, confirm the
 * address, reset the password, be remembered, use two-factor authentication, delete the account.
 * Links are read from the emails the `log` mailer prints.
 */
import { spawn, spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { TwoFactorAuthenticationProvider } from '../packages/accounts/dist/index.js'

/** A browser with its own cookies, which follows redirects. */
export class Browser {
  constructor(origin) {
    this.origin = origin
    this.cookies = new Map()
  }

  async request(path, init = {}) {
    const headers = {
      ...init.headers,
      cookie: [...this.cookies].map((c) => c.join('=')).join('; '),
    }
    const response = await fetch(new URL(path, this.origin), {
      ...init,
      headers,
      redirect: 'manual',
    })
    for (const line of response.headers.getSetCookie()) {
      const [name, ...value] = line.split(';')[0].split('=')
      if (/max-age=0/i.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value.join('='))
    }
    const next = response.headers.get('location')
    if (next !== null) return this.request(next)
    this.html = await response.text()
    this.path = new URL(path, this.origin).pathname
    return { status: response.status, path: this.path, html: this.html }
  }

  /** Open the page a form is on, then submit it. */
  async submit(page, action, fields = {}) {
    await this.request(page)
    const csrf = /name="_token"[^>]*value="([^"]+)"/.exec(this.html)?.[1]
    const hidden = {}
    for (const [, name, value] of this.html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g))
      hidden[name] = value
    return this.request(action, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        referer: new URL(page, this.origin).href,
      },
      body: new URLSearchParams({ ...hidden, _token: csrf ?? '', ...fields }),
    })
  }
}

/** Starts the app, and reads the links it emails from its output. */
export function harness(cwd, port, environment) {
  const problems = []
  const origin = `http://127.0.0.1:${port}`
  let output = ''
  let server
  const start = async () => {
    server = spawn('node', ['--import', 'tsx', 'src/server.ts'], {
      cwd,
      env: {
        ...process.env,
        PORT: String(port),
        APP_URL: origin,
        MAIL_MAILER: 'log',
        QUEUE_CONNECTION: 'sync',
        ...environment,
      },
    })
    for (const stream of [server.stdout, server.stderr])
      stream.on('data', (chunk) => (output += chunk))
    for (let i = 0; i < 60; i += 1) {
      await sleep(250)
      if (
        await fetch(`${origin}/up`).then(
          (r) => r.ok,
          () => false,
        )
      )
        return
    }
    throw new Error('The server did not start.')
  }
  const stop = async () => {
    server.kill('SIGTERM')
    await new Promise((resolve) => server.once('close', resolve))
  }
  const check = (label, passed, seen) => {
    console.log(`${passed ? 'ok  ' : 'FAIL'} ${label}`)
    if (!passed) problems.push(`${label}${seen === undefined ? '' : ` (${seen})`}`)
  }
  /** The newest emailed link that starts with `path`. */
  const link = async (path) => {
    for (let i = 0; i < 20; i += 1) {
      const found = [...output.matchAll(new RegExp(`${origin}(${path}[^\\s"<]+)`, 'g'))].at(-1)?.[1]
      if (found !== undefined) {
        output = ''
        return found
      }
      await sleep(100)
    }
    return undefined
  }

  const tail = () => output.slice(-3000)
  const running = () => server?.exitCode === null
  return { problems, origin, start, stop, check, link, tail, running }
}

/**
 * The /jobs page: closed to everyone but confirmed admins, shows waiting, finished and failed jobs,
 * and its buttons work.
 */
export async function jobsPageScenario(cwd, port, environment) {
  const exec = (command, args, extra) => {
    const result = spawnSync(command, args, {
      cwd,
      env: { ...process.env, MAIL_MAILER: 'log', APP_URL: `http://127.0.0.1:${port}`, ...extra },
      encoding: 'utf8',
      timeout: 60_000,
    })
    return `${result.stdout}${result.stderr}`
  }
  writeFileSync(
    `${cwd}/push-broken-job.ts`,
    `import { createApplication } from './src/bootstrap/app.js'
import { closeDatabase } from './src/providers/app-service-provider.js'
import { setApplication } from './src/support/container.js'
import { queue } from './src/support/queue.js'

setApplication(await createApplication({ runningInConsole: true }))
await (queue() as any).pushRaw('{"job":"GoneJob","data":{"secret":"hidden-value"}}')
await closeDatabase()
process.exit(0)
`,
  )
  const admin = 'boss@example.com'
  const env = { ...environment, JOBS_ADMINS: ` Boss@example.com, other@example.com` }
  const { problems, origin, start, stop, check, tail, running } = harness(cwd, port, env)
  const browser = new Browser(origin)
  const visitor = new Browser(origin)
  const signUp = (who, email) =>
    who.submit('/register', '/register', {
      name: 'Boss',
      email,
      password: 'first-pass',
      password_confirmation: 'first-pass',
    })
  const press = (action, fields) => browser.submit('/jobs', action, fields)
  const clear = () => {
    exec('pnpm', ['exec', 'plinth', 'jobs', 'clear', '--force'], env)
    exec('pnpm', ['exec', 'plinth', 'jobs', 'discard', 'all'], env)
  }
  try {
    clear()
    await start()
    let page = await visitor.request('/jobs')
    check('jobs page: a guest has to log in', page.path === '/login', page.path)
    await signUp(visitor, 'someone@example.com')
    page = await visitor.request('/jobs')
    check('jobs page: other users are refused', page.status === 403, page.status)
    await signUp(browser, admin)
    page = await browser.request('/jobs')
    check('jobs page: an unconfirmed admin is refused', page.status === 403, page.status)

    // Signing up queued an email to each; the worker prints it with the link.
    const worked = exec('pnpm', ['exec', 'plinth', 'jobs', 'run', '--stop-when-empty'], env)
    const link = new RegExp(`${origin}(/verify-email/[^\\s"<]+)`, 'g')
    for (const [, path] of worked.matchAll(link)) await browser.request(path)
    page = await browser.request('/dashboard')
    check('jobs page: the dashboard links to it', page.html.includes('href="/jobs"'))
    page = await browser.request('/jobs')
    check(
      'jobs page: shows finished jobs, without their data',
      page.status === 200 &&
        page.html.includes('SendVerificationEmail') &&
        page.html.includes('result-processed') &&
        !page.html.includes('someone@example.com'),
      page.status,
    )

    await visitor.submit('/settings', '/verify-email')
    page = await browser.request('/jobs')
    check(
      'jobs page: shows a waiting job',
      page.html.includes('Waiting on default <span class="count">1<'),
    )
    page = await press('/jobs/clear', { queue: 'default' })
    check('jobs page: clears the queue', page.html.includes('Nothing is waiting'))

    // A job whose class is gone fails at once.
    exec('node', ['--import', 'tsx', 'push-broken-job.ts'], env)
    exec('pnpm', ['exec', 'plinth', 'jobs', 'run', '--stop-when-empty'], env)
    page = await browser.request('/jobs')
    const failedId = /name="id" value="([\w-]{36})"/.exec(page.html)?.[1]
    check(
      'jobs page: shows a failed job, without its data',
      page.html.includes('GoneJob') &&
        failedId !== undefined &&
        !page.html.includes('hidden-value'),
    )
    page = await press('/jobs/retry', { id: failedId })
    check(
      'jobs page: retries it',
      page.html.includes('1 job put back') && page.html.includes('No failed jobs'),
    )
    page = await press('/jobs/discard', { id: failedId })
    check('jobs page: says when a job is gone', page.html.includes('no longer there'))
  } catch (error) {
    problems.push(error.stack)
    console.log(tail())
  } finally {
    rmSync(`${cwd}/push-broken-job.ts`, { force: true })
    clear()
    if (running()) await stop()
  }
  return problems
}

export async function accountScenario(cwd, port, environment = {}) {
  const { problems, origin, start, stop, check, link, tail, running } = harness(
    cwd,
    port,
    environment,
  )
  const email = 'ada+test@example.com'
  const laptop = new Browser(origin)
  const phone = new Browser(origin)
  const login = (browser, password, extra = {}) =>
    browser.submit('/login', '/login', { email, password, ...extra })

  try {
    await start()
    let page = await laptop.submit('/register', '/register', {
      name: 'Ada',
      email,
      password: 'first-pass',
      password_confirmation: 'first-pass',
    })
    check(
      'sign up opens the dashboard',
      page.path === '/dashboard' && page.html.includes('Not verified'),
      page.path,
    )

    const verify = await link('/verify-email/')
    page = await phone.request(verify.slice(0, -4) + '0000')
    check('a changed confirmation link is refused', page.html.includes('has expired'))
    page = await laptop.request(verify)
    check('the emailed link confirms the address', !page.html.includes('Not verified'), page.path)

    page = await login(phone, 'first-pass', { remember: '1' })
    check('login works on a second device', page.path === '/dashboard', page.path)
    phone.cookies = new Map([...phone.cookies].filter(([name]) => name === 'plinth_remember'))
    page = await phone.request('/dashboard')
    check(
      'a remembered device logs back in without a session',
      page.path === '/dashboard',
      page.path,
    )

    await stop()
    await start() // also empties the rate limiter

    const visitor = new Browser(origin)
    page = await visitor.submit('/forgot-password', '/forgot-password', {
      email: 'nobody@example.com',
    })
    const unknown = page.html.includes('If that address has an account')
    page = await visitor.submit('/forgot-password', '/forgot-password', { email })
    check(
      'forgot password answers the same for any address',
      unknown && page.html.includes('If that address has an account'),
    )
    const reset = await link('/reset-password/')
    check('only the real account gets an email', reset !== undefined)
    const fields = { password: 'second-pass', password_confirmation: 'second-pass' }
    page = await visitor.submit(reset, '/reset-password', fields)
    check(
      'the reset link sets a new password',
      page.html.includes('Your password is changed'),
      page.path,
    )
    page = await visitor.request(reset)
    check(
      'a used reset link shows no form',
      page.path === '/forgot-password' && page.html.includes('already used'),
      page.path,
    )
    page = await laptop.request('/dashboard')
    check('a reset logs out open sessions', page.path === '/login', page.path)
    page = await phone.request('/dashboard')
    check('a reset logs out remembered devices', page.path === '/login', page.path)

    await stop()
    await start()
    page = await login(laptop, 'first-pass')
    check('the old password no longer works', page.path === '/login', page.path)
    page = await login(laptop, 'second-pass')
    check('the new password works', page.path === '/dashboard', page.path)

    page = await laptop.submit('/settings', '/settings/profile', {
      name: 'Ada L',
      email: 'new@example.com',
    })
    check(
      'changing the email needs the password',
      page.html.includes('Enter your current password'),
    )
    page = await laptop.submit('/settings', '/settings/profile', { name: 'Ada L', email })
    check('changing the name does not', page.html.includes('value="Ada L"'))
    page = await laptop.submit('/settings', '/settings/two-factor', { two_factor_password: 'nope' })
    check('two-factor needs the password', page.html.includes('not your current password'))
    page = await laptop.submit('/settings', '/settings/two-factor', {
      two_factor_password: 'second-pass',
    })
    const secret = /<pre>([A-Z2-7 ]+)<\/pre>/.exec(page.html)?.[1]?.replaceAll(' ', '')
    check('two-factor shows a key', secret !== undefined)
    check('and a QR code', page.html.includes('<div class="qr"><svg'))
    const totp = new TwoFactorAuthenticationProvider()
    page = await laptop.submit('/settings', '/settings/two-factor/confirm', {
      code: totp.getCurrentOtp(secret ?? ''),
    })
    const recovery = /<pre>([^<]+)<\/pre>/.exec(page.html)?.[1]?.trim().split('\n')
    check('a code turns it on and shows recovery codes', recovery?.length === 8, recovery?.length)
    page = await laptop.request('/settings')
    check('recovery codes are shown once', !page.html.includes('Save your recovery codes'))

    page = await login(phone, 'second-pass')
    check('login now asks for a code', page.path === '/two-factor-challenge', page.path)
    page = await phone.request('/dashboard')
    check('the password alone does not log in', page.path === '/login', page.path)
    page = await phone.submit('/two-factor-challenge', '/two-factor-challenge', { code: '000000' })
    check(
      'a wrong code is refused',
      page.path === '/two-factor-challenge' && page.html.includes('not right'),
      page.path,
    )
    page = await phone.submit('/two-factor-challenge', '/two-factor-challenge', {
      code: recovery?.[0] ?? '',
    })
    check('a recovery code logs in', page.path === '/dashboard', page.path)

    page = await laptop.submit('/settings', '/settings/password', {
      current_password: 'second-pass',
      password: 'third-pass',
      password_confirmation: 'third-pass',
    })
    check(
      'changing the password keeps this session',
      page.html.includes('Your password is changed'),
      page.path,
    )
    page = await phone.request('/dashboard')
    check('and ends the others', page.path === '/login', page.path)
    page = await laptop.submit('/settings', '/settings/delete', { delete_password: 'third-pass' })
    check(
      'the account can be deleted',
      page.path === '/' && page.html.includes('Your account is deleted'),
      page.path,
    )
    page = await laptop.request('/dashboard')
    check('and is logged out', page.path === '/login', page.path)
  } catch (error) {
    problems.push(String(error?.stack ?? error))
  } finally {
    if (running()) await stop()
  }
  if (problems.length > 0) console.error(tail())
  return problems
}

/** Calls the JSON account endpoints with session cookies, or with an access token. */
class Client {
  constructor(origin, usesTokens) {
    this.origin = origin
    this.usesTokens = usesTokens
    this.cookies = new Map()
    this.token = undefined
  }

  async call(method, path, body) {
    const response = await fetch(new URL(path, this.origin), {
      method,
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.token === undefined ? {} : { authorization: `Bearer ${this.token}` }),
        ...(this.usesTokens
          ? {}
          : {
              cookie: [...this.cookies].map((c) => c.join('=')).join('; '),
              'x-xsrf-token': decodeURIComponent(this.cookies.get('XSRF-TOKEN') ?? ''),
            }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    for (const line of response.headers.getSetCookie()) {
      const [name, ...value] = line.split(';')[0].split('=')
      if (/max-age=0/i.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value.join('='))
    }
    const text = await response.text()
    const json = text.startsWith('{') ? JSON.parse(text) : {}
    if (json.token !== undefined) this.token = json.token
    return { status: response.status, json, location: response.headers.get('location'), text }
  }

  /** The signed-in user, or null. */
  async user() {
    return (await this.call('GET', '/api/user')).json.user
  }
}

/** The same journey as accountScenario, for the starters that answer JSON. */
export async function accountApiScenario(cwd, port, usesTokens, environment = {}) {
  const { problems, origin, start, stop, check, link, tail, running } = harness(
    cwd,
    port,
    environment,
  )
  const email = 'ada+api@example.com'
  const client = async () => {
    const made = new Client(origin, usesTokens)
    if (!usesTokens) await made.call('GET', '/')
    return made
  }
  const error = (answer, field) => answer.json.errors?.[field]?.[0] ?? ''
  try {
    await start()
    const laptop = await client()
    const phone = await client()
    let answer = await laptop.call('GET', '/api/user')
    check('a guest has no user', answer.status === 200 && answer.json.user === null, answer.status)
    answer = await laptop.call('PUT', '/api/user', { name: 'X', email })
    check('a guest gets 401', answer.status === 401, answer.status)
    if (!usesTokens) {
      const forged = new Client(origin, false)
      answer = await forged.call('POST', '/api/login', { email, password: 'x' })
      check('a request without the CSRF token is refused', answer.status === 419, answer.status)
      answer = await laptop.call('GET', '/settings')
      check('a page address serves the frontend', answer.text.includes('id="app"'), answer.status)
      answer = await laptop.call('GET', '/api/nothing')
      check('an unknown API address is a 404', answer.status === 404, answer.status)
    }
    answer = await laptop.call('POST', '/api/register', { name: '', email: 'no', password: 'x' })
    check('sign up says what is wrong', answer.status === 422 && error(answer, 'email') !== '')
    const account = { name: 'Ada', email, password: 'first-pass' }
    answer = await laptop.call('POST', '/api/register', {
      ...account,
      password_confirmation: 'first-pass',
    })
    check(
      'sign up logs in',
      answer.status === 201 && (await laptop.user())?.email === email,
      `${answer.status} ${answer.text.slice(0, 200)}`,
    )
    check('and never shows the password hash', !answer.text.includes('scrypt'))

    const verify = await link('/verify-email/')
    answer = await phone.call('GET', verify.slice(0, -4) + '0000')
    check(
      'a changed confirmation link is refused',
      usesTokens ? answer.status === 403 : answer.location === '/dashboard?verified=no',
    )
    await phone.call('GET', verify)
    check('the emailed link confirms the address', !!(await laptop.user())?.email_verified_at)

    answer = await phone.call('POST', '/api/login', {
      email,
      password: 'first-pass',
      remember: '1',
    })
    check('login works on a second device', answer.json.user?.name === 'Ada', answer.status)
    if (!usesTokens) {
      phone.cookies = new Map([...phone.cookies].filter(([name]) => name === 'plinth_remember'))
      check('a remembered device logs back in', (await phone.user())?.email === email)
    }

    const visitor = await client()
    answer = await visitor.call('POST', '/api/forgot-password', { email: 'nobody@example.com' })
    const other = await visitor.call('POST', '/api/forgot-password', { email })
    check(
      'forgot password answers the same for any address',
      answer.status === 200 && answer.text === other.text,
      answer.status,
    )
    const reset = new URL(await link('/reset-password/'), origin)
    const fields = {
      token: reset.pathname.split('/').at(-1),
      email: reset.searchParams.get('email'),
      password: 'second-pass',
      password_confirmation: 'second-pass',
    }
    const linkWorks = async () =>
      JSON.parse((await visitor.call('POST', '/api/reset-password/check', fields)).text).valid
    check('a new reset link is valid', (await linkWorks()) === true)
    const answers = await Promise.all(
      [1, 2, 3].map(() => visitor.call('POST', '/api/reset-password', fields)),
    )
    const statuses = answers.map((each) => each.status).sort()
    check(
      'three resets at once: the link works for one',
      statuses.join() === '200,422,422',
      statuses.join(),
    )
    check('and is then no longer valid', (await linkWorks()) === false)
    check(
      'a reset logs out every device',
      (await laptop.user()) === null && (await phone.user()) === null,
    )

    await stop()
    await start() // also empties the rate limiter

    answer = await laptop.call('POST', '/api/login', { email, password: 'first-pass' })
    check('the old password no longer works', answer.status === 422, answer.status)
    answer = await laptop.call('POST', '/api/login', { email, password: 'second-pass' })
    check('the new password works', answer.status === 200, answer.status)
    answer = await laptop.call('PUT', '/api/user', { name: 'Ada', email: 'new@example.com' })
    check('changing the email needs the password', error(answer, 'current_password') !== '')
    answer = await laptop.call('PUT', '/api/user', { name: 'Ada L', email })
    check('changing the name does not', answer.json.user?.name === 'Ada L', answer.status)

    answer = await laptop.call('POST', '/api/user/two-factor', { current_password: 'nope' })
    check('two-factor needs the password', answer.status === 422, answer.status)
    answer = await laptop.call('POST', '/api/user/two-factor', { current_password: 'second-pass' })
    check('two-factor gives a key and a QR code', answer.json.qr?.startsWith('<svg'), answer.status)
    const totp = new TwoFactorAuthenticationProvider()
    answer = await laptop.call('POST', '/api/user/two-factor/confirm', {
      code: totp.getCurrentOtp((answer.json.key ?? '').replaceAll(' ', '')),
    })
    const recovery = answer.json.recovery_codes
    check('a code turns it on and gives recovery codes', recovery?.length === 8, answer.status)

    const login = { email, password: 'second-pass' }
    answer = await phone.call('POST', '/api/login', login)
    check(
      'login now asks for a code',
      answer.status === 202 && answer.json.two_factor === true && (await phone.user()) === null,
      answer.status,
    )
    answer = await phone.call('POST', '/api/login', { ...login, code: '000000' })
    check('a wrong code is refused', error(answer, 'code') !== '', answer.status)
    answer = await phone.call('POST', '/api/login', { ...login, code: recovery?.[0] ?? '' })
    check('a recovery code logs in', answer.json.user?.two_factor === true, answer.status)

    answer = await laptop.call('PUT', '/api/user/password', {
      current_password: 'second-pass',
      password: 'third-pass',
      password_confirmation: 'third-pass',
    })
    check(
      'changing the password keeps this device',
      (await laptop.user())?.email === email,
      answer.status,
    )
    check('and logs out the others', (await phone.user()) === null)
    answer = await laptop.call('POST', '/api/logout')
    check(
      'logging out works',
      answer.status === 200 && (await laptop.user()) === null,
      answer.status,
    )

    await stop()
    await start()
    const last = { email, password: 'third-pass', code: recovery?.[1] ?? '' }
    await laptop.call('POST', '/api/login', last)
    answer = await laptop.call('DELETE', '/api/user', { current_password: 'third-pass' })
    check(
      'the account can be deleted',
      answer.status === 200 && (await laptop.user()) === null,
      answer.status,
    )
    answer = await laptop.call('POST', '/api/login', { email, password: 'third-pass' })
    check('and is gone', answer.status === 422, answer.status)
  } catch (error_) {
    problems.push(String(error_?.stack ?? error_))
  } finally {
    if (running()) await stop()
  }
  if (problems.length > 0) console.error(tail())
  return problems
}

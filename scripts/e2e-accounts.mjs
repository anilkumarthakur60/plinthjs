/**
 * Drives the account pages of a generated web app the way a browser would: sign up, confirm the
 * address, reset the password, be remembered, use two-factor authentication, delete the account.
 * Links are read from the emails the `log` mailer prints.
 */
import { spawn } from 'node:child_process'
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

export async function accountScenario(cwd, port, environment = {}) {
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
    page = await visitor.submit(reset, '/reset-password', fields)
    check('the reset link works once', page.html.includes('already used'), page.path)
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
    if (server?.exitCode === null) await stop()
  }
  if (problems.length > 0) console.error(output.slice(-3000))
  return problems
}

/**
 * Clicks through the account pages of a built React or Vue app in headless Chrome: what a person
 * does, including reloads and the browser's own form handling. It speaks to Chrome directly, so
 * nothing has to be installed. Set CHROME_PATH when Chrome is not in a usual place.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { TwoFactorAuthenticationProvider } from '../packages/accounts/dist/index.js'
import { harness } from './e2e-accounts.mjs'

const CHROMES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

async function openChrome() {
  const path = CHROMES.find((candidate) => candidate && existsSync(candidate))
  if (path === undefined) throw new Error('Chrome was not found. Set CHROME_PATH.')
  const profile = mkdtempSync(join(tmpdir(), 'plinth-chrome-'))
  const child = spawn(
    path,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      ...(process.env.CI ? ['--no-sandbox'] : []),
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const closed = new Promise((resolve) => child.once('close', resolve))
  const close = async () => {
    child.kill()
    await closed
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  }
  try {
    // Chrome picks a free port and prints it.
    const port = await new Promise((resolve, reject) => {
      let text = ''
      child.stderr.on('data', (chunk) => {
        text += chunk
        const found = /ws:\/\/[^:]+:(\d+)\//.exec(text)?.[1]
        if (found) resolve(found)
      })
      child.once('close', () => reject(new Error(`Chrome stopped: ${text}`)))
      setTimeout(() => reject(new Error(`Chrome did not start: ${text}`)), 20_000).unref()
    })
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
    const socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = reject
    })
    return { socket, close }
  } catch (error) {
    await close()
    throw error
  }
}

/** Returns the problems found, like the scenarios in e2e-accounts.mjs. */
export async function browserScenario(cwd, port) {
  const { problems, origin, start, stop, check, link, tail, running } = harness(cwd, port, {})
  let chrome
  try {
    await start()
    chrome = await openChrome()
    const { socket } = chrome

    let id = 0
    const waiting = new Map()
    const errors = []
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      waiting.get(message.id)?.(message.result)
      waiting.delete(message.id)
      const { method, params } = message
      if (method === 'Runtime.exceptionThrown') {
        const { exception, text } = params.exceptionDetails
        errors.push(exception?.description ?? text)
      }
      if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
        errors.push(params.args.map((arg) => arg.value ?? arg.description).join(' '))
      }
    }
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        id += 1
        waiting.set(id, resolve)
        socket.send(JSON.stringify({ id, method, params }))
      })
    await send('Runtime.enable')
    await send('Page.enable')

    const js = async (expression) =>
      (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value
    const until = async (label, ...conditions) => {
      const expression = conditions.join(' && ')
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await js(expression)) return check(label, true)
        await sleep(100)
      }
      check(label, false, await js('location.pathname + " " + document.body.innerText'))
      throw new Error(`Stopped at: ${label}`)
    }
    const shows = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`
    const at = (path) => `location.pathname === ${JSON.stringify(path)}`
    const open = async (path) => {
      // Marks the old page, so that a condition cannot be met by it.
      await js('window.leaving = true')
      await send('Page.navigate', { url: new URL(path, origin).href })
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await js('!window.leaving && !!document.querySelector("main")')) return
        await sleep(50)
      }
    }
    const click = (label) =>
      js(
        `[...document.querySelectorAll('a, button')].find((e) => e.textContent.trim() === ${JSON.stringify(label)}).click()`,
      )
    /** Fill in and submit the page's form, or the one in the panel whose heading has this id. */
    const submit = async (fields, heading) => {
      const form =
        heading === undefined
          ? `document.querySelector('form')`
          : `document.getElementById('${heading}')?.closest('section').querySelector('form')`
      for (let attempt = 0; attempt < 50 && !(await js(`!!${form}`)); attempt += 1) await sleep(100)
      await js(`(() => {
        const form = ${form}
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        for (const [name, value] of Object.entries(${JSON.stringify(fields)})) {
          const input = form.elements.namedItem(name)
          set.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        form.requestSubmit()
      })()`)
    }
    const panelText = () =>
      js(
        `document.getElementById('two-factor').closest('section').querySelector('pre').textContent`,
      )

    const email = 'browser@example.com'
    await open('/')
    await until('the home page shows the reply of the API', shows('Hello from Plinth'))
    await open('/dashboard')
    await until('a guest is sent to log in', at('/login'))
    await click('Sign up')
    await until('the sign up page opens', at('/register'))
    const account = { name: 'Ada', email, password: 'first-pass' }
    await submit({ ...account, password_confirmation: 'other-pass' })
    await until(
      'a mistake is shown at its field',
      `!!document.querySelector('.field .field-error')`,
    )
    await submit({ ...account, password_confirmation: 'first-pass' })
    await until('signing up opens the dashboard', at('/dashboard'), shows('Hello, Ada'))
    await open(await link('/verify-email/'))
    await until('the emailed link confirms the address', shows('is confirmed'))
    await click('Account settings')
    await until(
      'settings open without the old message',
      at('/settings'),
      `!${shows('is confirmed')}`,
    )

    await submit({ current_password: 'first-pass' }, 'two-factor')
    await until('two-factor setup shows a QR code', `!!document.querySelector('.qr svg')`)
    const key = (await panelText()).replaceAll(' ', '')
    const code = new TwoFactorAuthenticationProvider().getCurrentOtp(key)
    await submit({ code }, 'two-factor')
    await until('a code turns it on', shows('Save these recovery codes'))
    const codes = (await panelText()).trim().split('\n')
    await submit(
      {
        current_password: 'first-pass',
        password: 'second-pass',
        password_confirmation: 'second-pass',
      },
      'password-title',
    )
    await until('the password changes', shows('Your password is changed'))

    await click('Log out')
    await until('logging out goes home', at('/'), shows('Sign up'))
    await click('Log in')
    await until('the login page opens', at('/login'))
    await submit({ email, password: 'second-pass' })
    await until('login asks for a code', shows('Enter your code'))
    await submit({ code: codes[0] })
    await until('a recovery code logs in', at('/dashboard'))
    await open('/settings')
    await until('a reload keeps the login', at('/settings'), shows('Turn off'))
    await click('Log out')
    await until('logging out works again', at('/'), shows('Sign up'))

    await open('/forgot-password')
    await submit({ email })
    await until('forgot password answers', shows('is on the way'))
    const reset = await link('/reset-password/')
    await open(reset)
    await until('the reset link opens the form', shows('Choose a new password'))
    await submit({ password: 'third-pass', password_confirmation: 'third-pass' })
    await until('the reset link changes the password', at('/login'), shows('password is changed'))
    await open(reset)
    await until('a used reset link shows no form', shows('no longer works'))
    await open('/login')
    await submit({ email, password: 'third-pass' })
    await until('the new password works', shows('Enter your code'))
    await submit({ code: codes[1] })
    await until('and logs in', at('/dashboard'))
    await open('/settings')
    await submit({ current_password: 'third-pass' }, 'delete')
    await until('the account can be deleted', at('/'), shows('Your account is deleted'))
    await open('/nothing-here')
    await until('an unknown address says so', shows('Page not found'))
    check('the browser console has no errors', errors.length === 0, errors.join('\n'))
  } catch (error) {
    problems.push(String(error?.stack ?? error))
  } finally {
    await chrome?.close()
    if (running()) await stop()
  }
  if (problems.length > 0) console.error(tail())
  return problems
}

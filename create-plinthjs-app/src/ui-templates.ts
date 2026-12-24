/* eslint-disable @typescript-eslint/no-inferrable-types -- isolatedDeclarations needs the type on interpolated templates */
/**
 * The user interface of the generated web apps: the shared design (colours, type, components) and the
 * pages built with it. The server-rendered starter puts the stylesheet in its layout; the React and
 * Vue starters ship the same one as `app.css`, so all three look alike.
 *
 * No web fonts or images are loaded: the type is each system's own interface font and the mark is a
 * small inline SVG, so a new app looks finished offline and makes no third-party requests.
 */

/** The mark: three stacked slabs, a plinth seen from the front. */
const MARK =
  '<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8v5H8zM5 10h14v5H5zM2 17h20v5H2z" /></svg>'

/** The mark as a favicon. */
const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%230f8a63' d='M8 3h8v5H8zM5 10h14v5H5zM2 17h20v5H2z'/%3E%3C/svg%3E"

/** The `<head>` lines every page shares. */
const HEAD = `<meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <link rel="icon" href="${FAVICON}" />`

export const appCss: string = `/* Colours. Change these to restyle the whole app; the second block is the dark theme. */
:root {
  color-scheme: light dark;
  --page: #f5f7f7;
  --surface: #ffffff;
  --sunken: #edf1f0;
  --ink: #14191a;
  --muted: #566265;
  --line: #dbe1e1;
  --field-line: #87949a;
  --accent: #0b6e4f;
  --accent-hover: #095a41;
  --on-accent: #ffffff;
  --accent-soft: #e2f1eb;
  --danger: #b3261e;
  --sans: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
  --mono: ui-monospace, 'SF Mono', 'Cascadia Code', Menlo, Consolas, monospace;
}

@media (prefers-color-scheme: dark) {
  :root {
    --page: #0f1314;
    --surface: #171c1d;
    --sunken: #1f2627;
    --ink: #e9eeed;
    --muted: #9eabab;
    --line: #2b3435;
    --field-line: #6b7a7b;
    --accent: #5fd1a6;
    --accent-hover: #7bdcb7;
    --on-accent: #06281b;
    --accent-soft: #16322a;
    --danger: #ff9a90;
  }
}

/* Base */
*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--page);
  color: var(--ink);
  font: 400 1rem/1.6 var(--sans);
  -webkit-font-smoothing: antialiased;
  -webkit-text-size-adjust: 100%;
}

#app {
  flex: 1;
  display: flex;
  flex-direction: column;
}

h1,
h2,
p,
dl,
dd,
ol {
  margin: 0;
  padding: 0;
}

h1 {
  font-size: 1.625rem;
  font-weight: 650;
  line-height: 1.2;
  letter-spacing: -0.02em;
  text-wrap: balance;
}

h2 {
  font-size: 1.0625rem;
  font-weight: 650;
  line-height: 1.4;
  letter-spacing: -0.005em;
}

p {
  text-wrap: pretty;
}

a {
  color: var(--accent);
  text-underline-offset: 0.2em;
}

a:hover {
  color: var(--accent-hover);
}

code {
  font-family: var(--mono);
  font-size: 0.875em;
  overflow-wrap: anywhere;
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* Page frame */
.wrap {
  width: 100%;
  max-width: 68rem;
  margin-inline: auto;
  padding-inline: clamp(1.25rem, 4vw, 2.5rem);
}

.skip {
  position: absolute;
  left: -999rem;
  z-index: 1;
  padding: 0.5rem 1rem;
  background: var(--surface);
}

.skip:focus {
  left: 1rem;
  top: 1rem;
}

.site-header {
  background: var(--surface);
  border-bottom: 1px solid var(--line);
}

.site-header .wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-height: 4rem;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  min-width: 0;
  color: var(--ink);
  font-weight: 650;
  text-decoration: none;
}

.brand:hover {
  color: var(--ink);
}

.brand span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mark {
  flex: none;
  width: 1.375rem;
  height: 1.375rem;
  fill: var(--accent);
}

.site-nav {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.site-nav form {
  margin: 0;
}

main {
  flex: 1;
  padding-block: clamp(2rem, 6vw, 4.5rem);
}

.site-footer {
  padding-block: 1.5rem;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 0.875rem;
}

.site-footer .wrap {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem 1.5rem;
}

.site-footer nav {
  display: flex;
  gap: 1.25rem;
}

.site-footer a {
  color: inherit;
}

/* Buttons */
.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.75rem;
  padding: 0.5rem 1.125rem;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-weight: 600;
  line-height: 1.2;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s;
}

.button:hover {
  background: var(--sunken);
  color: var(--ink);
}

.button-primary {
  background: var(--accent);
  color: var(--on-accent);
}

.button-primary:hover {
  background: var(--accent-hover);
  color: var(--on-accent);
}

.button-outline {
  border-color: var(--field-line);
}

.button-wide {
  width: 100%;
}

@media (max-width: 30rem) {
  .site-nav {
    gap: 0.25rem;
  }

  .site-nav .button {
    padding-inline: 0.75rem;
    font-size: 0.9375rem;
  }
}

/* Panels and definition lists */
.panel {
  min-width: 0;
  padding: clamp(1.25rem, 3vw, 1.75rem);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 0.75rem;
}

.panel > p {
  margin-top: 0.25rem;
  color: var(--muted);
  font-size: 0.9375rem;
}

.facts {
  margin-top: 0.75rem;
}

.facts > div {
  display: grid;
  grid-template-columns: 6.5rem minmax(0, 1fr);
  gap: 1rem;
  padding-block: 0.6875rem;
  border-top: 1px solid var(--line);
}

.facts > div:first-child {
  border-top: 0;
}

.facts > div:last-child {
  padding-bottom: 0;
}

.facts dt {
  color: var(--muted);
}

.facts dd {
  overflow-wrap: anywhere;
}

.facts dd code {
  font-size: 0.8125rem;
}

.facts dd small code {
  font-size: 0.75rem;
}

.facts dd small {
  display: block;
  color: var(--muted);
  font-size: 0.8125rem;
}

/* Welcome page */
.intro {
  display: grid;
  gap: clamp(2rem, 5vw, 4rem);
  align-items: center;
}

.intro h1 {
  font-size: clamp(2.125rem, 1.4rem + 3.4vw, 3.5rem);
  line-height: 1.06;
  letter-spacing: -0.035em;
  overflow-wrap: break-word;
}

.lead {
  max-width: 34rem;
  margin-top: 1.25rem;
  color: var(--muted);
  font-size: 1.125rem;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-top: 2rem;
}

/* Next steps, stacked like the mark: each one is a wider slab than the one above it. */
.steps-title {
  margin-top: clamp(3rem, 8vw, 5.5rem);
  text-align: center;
  font-size: 1.375rem;
  letter-spacing: -0.015em;
}

.steps {
  display: grid;
  gap: 0.5rem;
  justify-items: center;
  margin-top: 1.5rem;
  list-style: none;
}

.steps li {
  display: grid;
  gap: 0.125rem 1.5rem;
  width: 100%;
  padding: 1.125rem clamp(1.25rem, 3vw, 1.75rem);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 0.5rem;
}

.steps strong {
  font-weight: 650;
}

.steps span {
  color: var(--muted);
}

.steps code {
  color: var(--accent);
}

@media (min-width: 48rem) {
  .intro-split {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
  }

  .steps li {
    grid-template-columns: 10rem minmax(0, 1fr);
    align-items: baseline;
  }

  .steps li:nth-child(1) {
    width: 68%;
  }

  .steps li:nth-child(2) {
    width: 84%;
  }
}

/* Forms */
.narrow {
  max-width: 25rem;
  margin-inline: auto;
}

.narrow > p {
  margin-top: 0.375rem;
  color: var(--muted);
}

.narrow > .form-foot {
  margin-top: 1.5rem;
}

.form {
  display: grid;
  gap: 1.125rem;
  margin-top: 1.75rem;
}

.field {
  display: grid;
  gap: 0.375rem;
}

.field label {
  font-size: 0.9375rem;
  font-weight: 600;
}

.field input {
  width: 100%;
  min-height: 2.75rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--field-line);
  border-radius: 0.5rem;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}

.field input:focus-visible {
  outline-offset: 0;
}

.field input[aria-invalid='true'] {
  border-color: var(--danger);
}

.field-hint {
  color: var(--muted);
  font-size: 0.875rem;
}

.field-error {
  color: var(--danger);
  font-size: 0.875rem;
}

.form-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  justify-content: space-between;
  font-size: 0.9375rem;
}

.check {
  display: inline-flex;
  gap: 0.5rem;
  align-items: center;
}

.check input {
  width: 1.125rem;
  height: 1.125rem;
  accent-color: var(--accent);
}

.password {
  position: relative;
}

.password input {
  padding-right: 4.25rem;
}

.password button {
  position: absolute;
  inset: 0 0 0 auto;
  padding-inline: 0.875rem;
  border: 0;
  border-radius: 0.5rem;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}

.password button:hover {
  color: var(--ink);
}

.password button:focus-visible {
  outline-offset: -4px;
}

/* Messages */
.notice {
  margin-bottom: 2rem;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
  background: var(--accent-soft);
}

.narrow .notice {
  margin: 1.5rem 0 0;
  color: var(--ink);
  font-size: 0.9375rem;
}

.notice-action {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
  align-items: center;
  justify-content: space-between;
  margin-top: 2rem;
}

/* Dashboard and settings */
.panel-action {
  margin-top: 1.25rem;
}

.panel pre {
  margin-top: 1rem;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
  background: var(--accent-soft);
  font-size: 0.9375rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.qr {
  max-width: 13rem;
  margin-bottom: 1rem;
}

.qr svg {
  display: block;
  width: 100%;
  border-radius: 8px;
}

.recovery {
  margin-top: 2rem;
}

.button-danger {
  border-color: var(--danger);
  color: var(--danger);
}

.page-title p {
  margin-top: 0.375rem;
  color: var(--muted);
}

.columns {
  display: grid;
  gap: 1.25rem;
  margin-top: 2rem;
}

@media (min-width: 56rem) {
  .columns {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }
}

/* Error page */
.error-code {
  color: var(--accent);
  font-size: 1.0625rem;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.error-page h1 {
  margin-top: 0.25rem;
}

@media (prefers-reduced-motion: reduce) {
  * {
    transition: none !important;
  }
}
`

export const layoutView: string = `<!doctype html>
<html lang="en">
  <head>
    ${HEAD}
    <title>@yield('title', appName)</title>
    <style>
      @include('partials.styles')
    </style>
  </head>
  <body>
    <a class="skip" href="#content">Skip to content</a>
    <header class="site-header">
      <div class="wrap">
        <a class="brand" href="/">${MARK}<span>{{ appName }}</span></a>
        <nav class="site-nav" aria-label="Main">
          @if (user)
            <a class="button" href="/dashboard">Dashboard</a>
            <form method="POST" action="/logout">
              @csrf
              <button type="submit" class="button button-outline">Log out</button>
            </form>
          @else
            <a class="button" href="/login">Log in</a>
            <a class="button button-primary" href="/register">Sign up</a>
          @endif
        </nav>
      </div>
    </header>
    <main id="content">
      <div class="wrap">
        @if (status)
          <p class="notice" role="status">{{ status }}</p>
        @endif
        @yield('content')
      </div>
    </main>
    <footer class="site-footer">
      <div class="wrap">
        <span>{{ appName }}</span>
        <nav aria-label="Plinth">
          <a href="https://plinthjs.vercel.app">Plinth docs</a>
          <a href="https://github.com/anilkumarthakur60/plinthjs">GitHub</a>
        </nav>
      </div>
    </footer>
    <script>
      // Show and hide buttons on password fields.
      for (const button of document.querySelectorAll('[data-reveal]')) {
        button.hidden = false
        button.addEventListener('click', () => {
          const input = document.getElementById(button.dataset.reveal)
          const show = input.type === 'password'
          input.type = show ? 'text' : 'password'
          button.textContent = show ? 'Hide' : 'Show'
          button.setAttribute('aria-pressed', String(show))
        })
      }
    </script>
  </body>
</html>
`

export const welcomeView: string = `@extends('layouts.app')

@section('content')
  <section class="intro @if (services.length > 0) intro-split @endif">
    <div>
      <h1>{{ appName }} is up and running</h1>
      <p class="lead">
        This is your new Plinth app. Accounts, a database, mail and a queue are already connected, so
        you can start with the part that is yours.
      </p>
      <div class="actions">
        @if (user)
          <a class="button button-primary" href="/dashboard">Open your dashboard</a>
        @else
          <a class="button button-primary" href="/register">Create an account</a>
          <a class="button button-outline" href="/login">Log in</a>
        @endif
      </div>
    </div>

    @if (services.length > 0)
      <section class="panel" aria-labelledby="services">
        <h2 id="services">What this app is using</h2>
        <p>Set in <code>.env</code>. Only shown while developing.</p>
        <dl class="facts">
          @foreach (services as service)
            <div>
              <dt>{{ service.name }}</dt>
              <dd>{{ service.driver }} <small><code>src/<wbr />config/<wbr />{{ service.file }}.ts</code></small></dd>
            </div>
          @endforeach
        </dl>
      </section>
    @endif
  </section>

  @if (services.length > 0)
    <h2 class="steps-title">Where to go next</h2>
    <ol class="steps">
      <li><strong>Edit this page</strong> <span><code>src/<wbr />resources/<wbr />views/<wbr />welcome.html</code></span></li>
      <li><strong>Add a route</strong> <span>Point a URL at a controller in <code>src/<wbr />routes/<wbr />web.ts</code></span></li>
      <li>
        <strong>Store something</strong>
        <span><code>npx plinth add migration create_posts_table</code>, then <code>npx plinth db migrate</code></span>
      </li>
    </ol>
  @endif
@endsection
`

/** A labelled input with its error; `extra` adds attributes. */
export const field = (
  name: string,
  label: string,
  type: string,
  value: string,
  extra: string,
): string => `
      <div class="field">
        <label for="${name}">${label}</label>
        <input id="${name}" name="${name}" type="${type}" value="${value}" ${extra} required @if (errors.${name}) aria-invalid="true" aria-describedby="${name}-error" @endif />
        @if (errors.${name})
          <span class="field-error" id="${name}-error">{{ errors.${name} }}</span>
        @endif
      </div>`

/** A password input with its Show button, which the layout's script reveals. */
export const passwordField = (
  name: string,
  label: string,
  value: string,
  extra: string,
  hint = '',
): string => `
      <div class="field">
        <label for="${name}">${label}</label>
        <div class="password">
          <input id="${name}" name="${name}" type="password"${value} ${extra} required @if (errors.${name}) aria-invalid="true" aria-describedby="${name}-error" @endif />
          <button type="button" data-reveal="${name}" aria-label="Show ${label.toLowerCase()}" aria-pressed="false" hidden>Show</button>
        </div>
        @if (errors.${name})
          <span class="field-error" id="${name}-error">{{ errors.${name} }}</span>${
            hint === ''
              ? ''
              : `
        @else
          <span class="field-hint">${hint}</span>`
          }
        @endif
      </div>`

export const loginView: string = `@extends('layouts.app')

@section('title', 'Log in')

@section('content')
  <div class="narrow">
    <h1>Log in</h1>
    <p>Welcome back to {{ appName }}.</p>
    @if (demoEmail)
      <p class="notice">
        The demo account is filled in for you. If it does not exist yet, run <code>npx plinth db seed</code>.
      </p>
    @endif
    <form class="form" method="POST" action="/login">
      @csrf${field('email', 'Email', 'email', "{{ old('email', demoEmail) }}", 'autocomplete="email" autofocus')}${passwordField('password', 'Password', ' value="{{ demoPassword }}"', 'autocomplete="current-password"')}
      <div class="form-row">
        <label class="check"><input type="checkbox" name="remember" value="1" /> Keep me logged in</label>
        <a href="/forgot-password">Forgot your password?</a>
      </div>
      <button type="submit" class="button button-primary button-wide">Log in</button>
    </form>
    <p class="form-foot">No account yet? <a href="/register">Sign up</a></p>
  </div>
@endsection
`

export const registerView: string = `@extends('layouts.app')

@section('title', 'Sign up')

@section('content')
  <div class="narrow">
    <h1>Create your account</h1>
    <p>It takes a name, an email address and a password.</p>
    <form class="form" method="POST" action="/register">
      @csrf${field('name', 'Name', 'text', "{{ old('name') }}", 'autocomplete="name" maxlength="255" autofocus')}${field('email', 'Email', 'email', "{{ old('email') }}", 'autocomplete="email" maxlength="255"')}${passwordField('password', 'Password', '', 'autocomplete="new-password" minlength="8"', 'At least 8 characters.')}${passwordField('password_confirmation', 'Confirm password', '', 'autocomplete="new-password" minlength="8"')}
      <button type="submit" class="button button-primary button-wide">Create account</button>
    </form>
    <p class="form-foot">Already have an account? <a href="/login">Log in</a></p>
  </div>
@endsection
`

export const dashboardView: string = `@extends('layouts.app')

@section('title', 'Dashboard')

@section('content')
  <div class="page-title">
    <h1>Hello, {{ user.name }}</h1>
    <p>Only people who are logged in can see this page.</p>
  </div>
  @if (user.email_verified_at)
  @else
    <form class="notice notice-action" method="POST" action="/verify-email">
      @csrf
      <span>Confirm your email address with the link we sent to {{ user.email }}.</span>
      <button type="submit" class="button button-outline">Send it again</button>
    </form>
  @endif
  <div class="columns">
    <section class="panel" aria-labelledby="account">
      <h2 id="account">Your account</h2>
      <dl class="facts">
        <div><dt>Name</dt><dd>{{ user.name }}</dd></div>
        <div><dt>Email</dt><dd>{{ user.email }} <small>@if (user.email_verified_at) Verified @else Not verified @endif</small></dd></div>
        <div><dt>Member since</dt><dd>{{ memberSince }}</dd></div>
      </dl>
      <a class="button button-outline panel-action" href="/settings">Account settings</a>
    </section>
    <section class="panel" aria-labelledby="build">
      <h2 id="build">Build on this page</h2>
      <dl class="facts">
        <div><dt>Markup</dt><dd><code>src/<wbr />resources/<wbr />views/<wbr />dashboard.html</code></dd></div>
        <div><dt>Data</dt><dd><code>src/<wbr />controllers/<wbr />dashboard-controller.ts</code></dd></div>
        <div><dt>Access</dt><dd><code>src/<wbr />middleware/<wbr />authenticate.ts</code></dd></div>
      </dl>
    </section>
  </div>
@endsection
`

export const errorView: string = `@extends('layouts.app')

@section('title', title)

@section('content')
  <div class="error-page">
    <p class="error-code">Error {{ code }}</p>
    <h1>{{ title }}</h1>
    <p class="lead">{{ message }}</p>
    <div class="actions">
      <a class="button button-primary" href="/">Go to the home page</a>
    </div>
  </div>
@endsection
`

export const homeController: string = `/**
 * Serves the welcome page, src/resources/views/welcome.html.
 */
import { Controller } from './controller.js'
import { app } from '../support/container.js'
import { view } from '../support/view.js'

import type { Request, Response } from '@plinthjs/http'

export class HomeController extends Controller {
  /** GET / */
  index(request: Request): Response {
    return view(request, 'welcome', { services: this.services() })
  }

  /** The drivers picked in .env, for the welcome page. Empty in production: visitors need not know. */
  private services(): { name: string; driver: string; file: string }[] {
    const config = app().config
    if (config.string('app.env', 'production') === 'production') return []
    return [
      { name: 'Database', driver: config.string('database.default', 'sqlite'), file: 'database' },
      { name: 'Sessions', driver: config.string('session.driver', 'file'), file: 'session' },
      { name: 'Cache', driver: config.string('cache.default', 'file'), file: 'cache' },
      { name: 'Queue', driver: config.string('queue.default', 'sync'), file: 'queue' },
      { name: 'Mail', driver: config.string('mail.default', 'log'), file: 'mail' },
    ]
  }
}
`

export const dashboardController: string = `/**
 * The dashboard. The \`authenticate\` middleware guards it, so \`currentUser()\` is always present here.
 */
import { Controller } from './controller.js'
import { currentUser } from '../support/auth.js'
import { view } from '../support/view.js'

import type { Request, Response } from '@plinthjs/http'

const DATE = new Intl.DateTimeFormat('en', { dateStyle: 'long' })

export class DashboardController extends Controller {
  /** GET /dashboard */
  index(request: Request): Response {
    const joined = new Date(currentUser(request)?.created_at ?? Number.NaN)
    return view(request, 'dashboard', {
      memberSince: Number.isNaN(joined.getTime()) ? 'Unknown' : DATE.format(joined),
    })
  }
}
`

export const supportErrors: string = `/**
 * Error pages. Renders src/resources/views/errors/error.html for errors a visitor sees in the browser.
 * JSON clients and failed form validation keep the framework's own handling, and so do server errors
 * while APP_DEBUG is on, so you see the real message.
 */
import { view } from './view.js'

import type { ExceptionHandler } from '@plinthjs/http'

const PAGES: Record<number, { title: string; message: string }> = {
  403: { title: 'You do not have access to this page', message: 'If you think you should, log in with a different account.' },
  404: { title: 'Page not found', message: 'The address may be mistyped, or the page may have moved.' },
  419: { title: 'This form has expired', message: 'Go back, reload the page and send the form again.' },
  429: { title: 'Too many attempts', message: 'Wait a minute, then try again.' },
  500: { title: 'Something went wrong on our side', message: 'The error has been logged. Please try again in a moment.' },
  503: { title: 'Down for maintenance', message: 'We will be back shortly.' },
}

/** Use the app's own error pages. Called once from src/server.ts. */
export function registerErrorPages(handler: ExceptionHandler, debug: boolean): void {
  handler.renderable((error, request) => {
    if (request === undefined || request.wantsJson()) return undefined
    const { status, errors, headers } = Object(error) as {
      status?: unknown
      errors?: unknown
      headers?: Record<string, string>
    }
    if (errors !== undefined) return undefined
    const code = typeof status === 'number' ? status : 500
    if (code < 400 || (code >= 500 && debug)) return undefined
    const page = PAGES[code] ?? (code >= 500 ? PAGES[500] : { title: 'This request could not be handled', message: 'Go back and try again.' })
    try {
      return view(request, 'errors.error', { code, ...page }, code).withHeaders(headers ?? {})
    } catch {
      return undefined // The page itself failed to render: fall back to the plain one.
    }
  })
}
`

/** The HTML page a single-page app starts in, for the inside of a generated template literal. */
export const spaShell: string = `<!doctype html>
<html lang="en">
  <head>
    ${HEAD}
    <meta name="description" content="{{name}}" />
    <title>{{name}}</title>
    \${head}
  </head>
  <body>
    <div id="app"></div>
    <noscript>{{name}} needs JavaScript to run.</noscript>
  </body>
</html>`

const spaSteps = (component: string): string => `
          <li><strong>Edit this page</strong> <span><code>${component}</code></span></li>
          <li><strong>Change the API</strong> <span><code>src/controllers/home-controller.ts</code></span></li>
          <li><strong>Add an endpoint</strong> <span>Point a URL at a controller in <code>src/routes/web.ts</code></span></li>`

export const reactApp: string = `import '../css/app.css'

import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

type Reply = { state: 'loading' } | { state: 'ready'; message: string } | { state: 'failed' }

function useMessage(): Reply {
  const [reply, setReply] = useState<Reply>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/message', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status))
        return response.json() as Promise<{ message: string }>
      })
      .then(({ message }) => {
        setReply({ state: 'ready', message })
      })
      .catch(() => {
        if (!controller.signal.aborted) setReply({ state: 'failed' })
      })
    return () => {
      controller.abort()
    }
  }, [])

  return reply
}

function App() {
  const reply = useMessage()

  return (
    <>
      <header className="site-header">
        <div className="wrap">
          <a className="brand" href="/">
            ${MARK.replace('class=', 'className=')}
            <span>{{name}}</span>
          </a>
          <nav className="site-nav" aria-label="Plinth">
            <a className="button" href="https://plinthjs.vercel.app">
              Docs
            </a>
          </nav>
        </div>
      </header>
      <main>
        <div className="wrap">
          <section className="intro intro-split">
            <div>
              <h1>{{name}} is up and running</h1>
              <p className="lead">
                This is your new Plinth app with a React frontend. The page is built by Vite, and the
                panel shows a reply from your own API.
              </p>
            </div>
            <section className="panel" aria-labelledby="api">
              <h2 id="api">Reply from the API</h2>
              <dl className="facts">
                <div>
                  <dt>Request</dt>
                  <dd>
                    <code>GET /api/message</code>
                  </dd>
                </div>
                <div>
                  <dt>Reply</dt>
                  <dd aria-live="polite">
                    {reply.state === 'loading' && 'Waiting for the server…'}
                    {reply.state === 'ready' && reply.message}
                    {reply.state === 'failed' &&
                      'No reply. Check that the server is running with npm run dev, then reload.'}
                  </dd>
                </div>
              </dl>
            </section>
          </section>
          <h2 className="steps-title">Where to go next</h2>
          <ol className="steps">${spaSteps('src/resources/js/app.tsx').replaceAll('\n  ', '\n    ')}
          </ol>
        </div>
      </main>
    </>
  )
}

const container = document.querySelector('#app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
`

export const vueApp: string = `<script setup lang="ts">
import { onMounted, ref } from 'vue'

const message = ref('Waiting for the server…')

onMounted(async () => {
  try {
    const response = await fetch('/api/message')
    if (!response.ok) throw new Error(String(response.status))
    const data = (await response.json()) as { message: string }
    message.value = data.message
  } catch {
    message.value = 'No reply. Check that the server is running with npm run dev, then reload.'
  }
})
</script>

<template>
  <header class="site-header">
    <div class="wrap">
      <a class="brand" href="/">
        ${MARK}
        <span>{{name}}</span>
      </a>
      <nav class="site-nav" aria-label="Plinth">
        <a class="button" href="https://plinthjs.vercel.app">Docs</a>
      </nav>
    </div>
  </header>
  <main>
    <div class="wrap">
      <section class="intro intro-split">
        <div>
          <h1>{{name}} is up and running</h1>
          <p class="lead">
            This is your new Plinth app with a Vue frontend. The page is built by Vite, and the panel
            shows a reply from your own API.
          </p>
        </div>
        <section class="panel" aria-labelledby="api">
          <h2 id="api">Reply from the API</h2>
          <dl class="facts">
            <div>
              <dt>Request</dt>
              <dd><code>GET /api/message</code></dd>
            </div>
            <div>
              <dt>Reply</dt>
              <dd aria-live="polite">{{ message }}</dd>
            </div>
          </dl>
        </section>
      </section>
      <h2 class="steps-title">Where to go next</h2>
      <ol class="steps">${spaSteps('src/resources/js/App.vue').replaceAll('\n  ', '\n')}
      </ol>
    </div>
  </main>
</template>
`

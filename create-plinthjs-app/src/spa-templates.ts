/**
 * The frontends of the React and Vue starters: a home page and the account pages. Both use the same
 * API client and look the same; the shared stylesheet is `appCss`.
 */
import { MARK, spaSteps } from './ui-templates'

/** `src/resources/js/api.ts`, the same file in both. */
export const apiClient: string = String.raw`/** Calls to the app's own API. */

export interface User {
  id: number
  name: string
  email: string
  email_verified_at: string | null
  two_factor: boolean
  created_at: string | null
}

/** A request the server refused. The errors are keyed by the name of the form field. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly errors: Record<string, string> = {},
  ) {
    super(message)
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

export async function api<T>(method: Method, path: string, body?: object): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        // Proves that the request comes from this page and not from another website.
        'x-xsrf-token': cookie('XSRF-TOKEN'),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    throw new ApiError(0, 'The server did not answer. Check your connection and try again.')
  }
  const data = (await response.json().catch(() => ({}))) as {
    message?: string
    errors?: Record<string, string[]>
  }
  if (response.ok) return data as T
  if (response.status === 419) {
    throw new ApiError(419, 'This page was open for too long. Reload it and try again.')
  }
  if (response.status === 429) {
    throw new ApiError(429, 'Too many attempts. Wait a minute and try again.')
  }
  const errors = Object.entries(data.errors ?? {}).map(([name, [first]]) => [name, first ?? ''])
  throw new ApiError(
    response.status,
    data.message ?? 'Something went wrong. Try again.',
    Object.fromEntries(errors) as Record<string, string>,
  )
}

function cookie(name: string): string {
  const pair = document.cookie.split('; ').find((entry) => entry.startsWith(name + '='))
  return pair === undefined ? '' : decodeURIComponent(pair.slice(name.length + 1))
}
`

const REACT_MARK = MARK.replace('class=', 'className=')

export const reactFrontend: Readonly<Record<string, string>> = {
  'app.tsx': String.raw`import '../css/app.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'

import { Layout } from './layout'
import { Dashboard } from './pages/dashboard'
import { ForgotPassword } from './pages/forgot-password'
import { Home } from './pages/home'
import { Login } from './pages/login'
import { NotFound } from './pages/not-found'
import { Register } from './pages/register'
import { ResetPassword } from './pages/reset-password'
import { Settings } from './pages/settings'
import { GuestOnly, MembersOnly, SessionProvider } from './session'

const container = document.querySelector('#app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <BrowserRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <SessionProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="reset-password/:token" element={<ResetPassword />} />
              <Route element={<GuestOnly />}>
                <Route path="login" element={<Login />} />
                <Route path="register" element={<Register />} />
                <Route path="forgot-password" element={<ForgotPassword />} />
              </Route>
              <Route element={<MembersOnly />}>
                <Route path="dashboard" element={<Dashboard />} />
                <Route path="settings" element={<Settings />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </SessionProvider>
      </BrowserRouter>
    </StrictMode>,
  )
}
`,
  'session.tsx': String.raw`/** Who is logged in, and the message shown at the top of the page. */
import { createContext, startTransition, useContext, useEffect, useMemo, useState } from 'react'
import { Navigate, Outlet } from 'react-router-dom'

import { api, type User } from './api'

import type { ReactNode } from 'react'

interface Session {
  /** Undefined until the server has answered. */
  user: User | null | undefined
  setUser: (user: User | null) => void
  notice: string
  setNotice: (notice: string) => void
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>()
  const [notice, setNotice] = useState('')

  useEffect(() => {
    api<{ user: User | null }>('GET', '/api/user').then(
      (answer) => {
        setUser(answer.user)
      },
      () => {
        setUser(null)
      },
    )
  }, [])

  const value = useMemo(
    () => ({
      user,
      notice,
      // The router changes pages in a transition. Doing the same here makes a new page and a new user
      // or message appear together.
      setUser: (next: User | null) => {
        startTransition(() => {
          setUser(next)
        })
      },
      setNotice: (next: string) => {
        startTransition(() => {
          setNotice(next)
        })
      },
    }),
    [user, notice],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (session === null) throw new Error('useSession() needs a SessionProvider around it.')
  return session
}

/** The logged-in user, on pages inside MembersOnly. */
export function useUser(): User {
  const { user } = useSession()
  if (!user) throw new Error('useUser() is for pages inside MembersOnly.')
  return user
}

/** Routes for logged-in people. Everyone else goes to the login page. */
export function MembersOnly() {
  const { user } = useSession()
  if (user === undefined) return null
  return user === null ? <Navigate to="/login" replace /> : <Outlet />
}

/** Routes for people who are not logged in. */
export function GuestOnly() {
  const { user } = useSession()
  if (user === undefined) return null
  return user === null ? <Outlet /> : <Navigate to="/dashboard" replace />
}
`,
  'layout.tsx': String.raw`import { useEffect, useRef } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'

import { api } from './api'
import { APP_NAME } from './app-name'
import { useSession } from './session'

export function Layout() {
  const { user, setUser, notice, setNotice } = useSession()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const shownOn = useRef(pathname)

  // A message stays for the page it was set for, and goes away on the next one.
  useEffect(() => {
    shownOn.current = window.location.pathname
  }, [notice])
  useEffect(() => {
    if (shownOn.current !== pathname) setNotice('')
  }, [pathname, setNotice])

  const logOut = async () => {
    try {
      await api('POST', '/api/logout')
      navigate('/')
      setUser(null)
    } catch (error) {
      setNotice((error as Error).message)
    }
  }

  return (
    <>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header className="site-header">
        <div className="wrap">
          <Link className="brand" to="/">
            ${REACT_MARK}
            <span>{APP_NAME}</span>
          </Link>
          <nav className="site-nav" aria-label="Main">
            {user && (
              <>
                <Link className="button" to="/dashboard">
                  Dashboard
                </Link>
                <button type="button" className="button button-outline" onClick={logOut}>
                  Log out
                </button>
              </>
            )}
            {user === null && (
              <>
                <Link className="button" to="/login">
                  Log in
                </Link>
                <Link className="button button-primary" to="/register">
                  Sign up
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main id="content">
        <div className="wrap">
          <div role="status">{notice !== '' && <p className="notice">{notice}</p>}</div>
          <Outlet />
        </div>
      </main>
      <footer className="site-footer">
        <div className="wrap">
          <span>{APP_NAME}</span>
          <nav aria-label="Plinth">
            <a href="https://plinthjs.vercel.app">Plinth docs</a>
            <a href="https://github.com/anilkumarthakur60/plinthjs">GitHub</a>
          </nav>
        </div>
      </footer>
    </>
  )
}
`,
  'form.tsx': String.raw`/** The parts every form uses. */
import { useId, useState } from 'react'

import { ApiError } from './api'

import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react'

export interface FormState {
  errors: Record<string, string>
  /** A problem that does not belong to one field. */
  problem: string
  busy: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

/** Run send with the form's values, and keep what the server says is wrong with them. */
export function useForm(
  send: (values: Record<string, string>, form: HTMLFormElement) => Promise<void>,
): FormState {
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>
    setBusy(true)
    setErrors({})
    setProblem('')
    send(values, form)
      .catch((error: unknown) => {
        const found = error instanceof ApiError ? error.errors : {}
        setErrors(found)
        const shown = Object.keys(found).some((name) => form.elements.namedItem(name) !== null)
        if (!shown) setProblem(Object.values(found)[0] ?? (error as Error).message)
      })
      .finally(() => {
        setBusy(false)
      })
  }
  return { errors, problem, busy, onSubmit }
}

export function Form({
  state,
  button,
  kind = 'primary',
  wide = false,
  children,
}: {
  state: FormState
  button: string
  kind?: 'primary' | 'outline' | 'danger'
  wide?: boolean
  children?: ReactNode
}) {
  return (
    <form className="form" onSubmit={state.onSubmit}>
      {children}
      <div role="alert">
        {state.problem !== '' && <span className="field-error">{state.problem}</span>}
      </div>
      <button
        type="submit"
        className={'button button-' + kind + (wide ? ' button-wide' : '')}
        disabled={state.busy}
      >
        {button}
      </button>
    </form>
  )
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  name: string
  label: string
  state: FormState
  hint?: string
}

/** A labelled input. Password inputs get a button that shows what was typed. */
export function Field({ label, state, hint, type = 'text', ...input }: FieldProps) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const error = state.errors[input.name]
  const control = (
    <input
      required
      {...input}
      id={id}
      type={visible ? 'text' : type}
      aria-invalid={error !== undefined}
      aria-describedby={error !== undefined || hint !== undefined ? id + '-note' : undefined}
    />
  )
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {type === 'password' ? (
        <div className="password">
          {control}
          <button
            type="button"
            aria-label={'Show ' + label.toLowerCase()}
            aria-pressed={visible}
            onClick={() => {
              setVisible(!visible)
            }}
          >
            {visible ? 'Hide' : 'Show'}
          </button>
        </div>
      ) : (
        control
      )}
      {error !== undefined && (
        <span className="field-error" id={id + '-note'}>
          {error}
        </span>
      )}
      {error === undefined && hint !== undefined && (
        <span className="field-hint" id={id + '-note'}>
          {hint}
        </span>
      )}
    </div>
  )
}
`,
  'pages/home.tsx': String.raw`import { useEffect, useState } from 'react'

import { api } from '../api'
import { APP_NAME } from '../app-name'

export function Home() {
  const [reply, setReply] = useState('Waiting for the server…')

  useEffect(() => {
    api<{ message: string }>('GET', '/api/message').then(
      ({ message }) => {
        setReply(message)
      },
      () => {
        setReply('No reply. Check that the server is running with npm run dev, then reload.')
      },
    )
  }, [])

  return (
    <>
      <section className="intro intro-split">
        <div>
          <h1>{APP_NAME} is up and running</h1>
          <p className="lead">
            This is your new Plinth app with a React frontend. Sign up to see the account pages, or
            start changing this one.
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
              <dd aria-live="polite">{reply}</dd>
            </div>
          </dl>
        </section>
      </section>
      <h2 className="steps-title">Where to go next</h2>
      <ol className="steps">${spaSteps('src/resources/js/pages/home.tsx')}
      </ol>
    </>
  )
}
`,
  'pages/not-found.tsx': String.raw`import { Link } from 'react-router-dom'

export function NotFound() {
  return (
    <div className="narrow">
      <h1>Page not found</h1>
      <p>There is nothing at this address.</p>
      <p className="form-foot">
        <Link to="/">Go to the home page</Link>
      </p>
    </div>
  )
}
`,
  'pages/login.tsx': String.raw`import { useState } from 'react'
import { Link } from 'react-router-dom'

import { api, type User } from '../api'
import { APP_NAME } from '../app-name'
import { Field, Form, useForm } from '../form'
import { useSession } from '../session'

export function Login() {
  const { setUser } = useSession()
  // Set once the password was right, for an account with two-factor authentication.
  const [accepted, setAccepted] = useState<Record<string, string> | null>(null)

  const form = useForm(async (values) => {
    const answer = await api<{ user?: User; two_factor?: boolean }>('POST', '/api/login', {
      ...accepted,
      ...values,
    })
    if (answer.user) setUser(answer.user)
    else setAccepted(values)
  })

  if (accepted !== null) {
    return (
      <div className="narrow" key="code">
        <h1>Enter your code</h1>
        <p>Open your authenticator app and type the code it shows, or use a recovery code.</p>
        <Form state={form} button="Log in" wide>
          <Field state={form} name="code" label="Code" autoComplete="one-time-code" autoFocus />
        </Form>
        <p className="form-foot">
          <button
            type="button"
            className="link"
            onClick={() => {
              setAccepted(null)
            }}
          >
            Start over
          </button>
        </p>
      </div>
    )
  }
  return (
    <div className="narrow" key="password">
      <h1>Log in</h1>
      <p>Welcome back to {APP_NAME}.</p>
      <Form state={form} button="Log in" wide>
        <Field state={form} name="email" label="Email" type="email" autoComplete="email" autoFocus />
        <Field
          state={form}
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
        />
        <div className="form-row">
          <label className="check">
            <input type="checkbox" name="remember" value="1" /> Keep me logged in
          </label>
          <Link to="/forgot-password">Forgot your password?</Link>
        </div>
      </Form>
      <p className="form-foot">
        No account yet? <Link to="/register">Sign up</Link>
      </p>
    </div>
  )
}
`,
  'pages/register.tsx': String.raw`import { Link } from 'react-router-dom'

import { api, type User } from '../api'
import { Field, Form, useForm } from '../form'
import { useSession } from '../session'

export function Register() {
  const { setUser } = useSession()
  const form = useForm(async (values) => {
    const { user } = await api<{ user: User }>('POST', '/api/register', values)
    setUser(user)
  })

  return (
    <div className="narrow">
      <h1>Create your account</h1>
      <p>It takes less than a minute.</p>
      <Form state={form} button="Sign up" wide>
        <Field state={form} name="name" label="Name" autoComplete="name" maxLength={255} autoFocus />
        <Field state={form} name="email" label="Email" type="email" autoComplete="email" />
        <Field
          state={form}
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          hint="At least 8 characters."
        />
        <Field
          state={form}
          name="password_confirmation"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          minLength={8}
        />
      </Form>
      <p className="form-foot">
        Already have an account? <Link to="/login">Log in</Link>
      </p>
    </div>
  )
}
`,
  'pages/forgot-password.tsx': String.raw`import { Link } from 'react-router-dom'

import { api } from '../api'
import { Field, Form, useForm } from '../form'
import { useSession } from '../session'

export function ForgotPassword() {
  const { setNotice } = useSession()
  const form = useForm(async (values, element) => {
    const { message } = await api<{ message: string }>('POST', '/api/forgot-password', values)
    setNotice(message)
    element.reset()
  })

  return (
    <div className="narrow">
      <h1>Forgot your password?</h1>
      <p>Enter your email and we will send you a link to choose a new one.</p>
      <Form state={form} button="Send the link" wide>
        <Field state={form} name="email" label="Email" type="email" autoComplete="email" autoFocus />
      </Form>
      <p className="form-foot">
        <Link to="/login">Back to log in</Link>
      </p>
    </div>
  )
}
`,
  'pages/reset-password.tsx': String.raw`import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { api } from '../api'
import { Field, Form, useForm } from '../form'
import { useSession } from '../session'

/** The page the emailed link opens. */
export function ResetPassword() {
  const { token } = useParams()
  const [query] = useSearchParams()
  const { setNotice, setUser } = useSession()
  const navigate = useNavigate()
  const email = query.get('email') ?? ''
  const [state, setState] = useState<'checking' | 'valid' | 'expired'>('checking')

  useEffect(() => {
    let current = true
    api<{ valid: boolean }>('POST', '/api/reset-password/check', { token, email }).then(
      ({ valid }) => current && setState(valid ? 'valid' : 'expired'),
      // Could not tell: show the form, which checks the link again.
      () => current && setState('valid'),
    )
    return () => {
      current = false
    }
  }, [token, email])

  const form = useForm(async (values) => {
    const { message } = await api<{ message: string }>('POST', '/api/reset-password', {
      ...values,
      token,
    })
    // The change logged out every session, this one too.
    setUser(null)
    navigate('/login')
    setNotice(message)
  })

  if (state === 'checking') return null
  if (state === 'expired') {
    return (
      <div className="narrow">
        <h1>This link no longer works</h1>
        <p>It has expired or was already used.</p>
        <p>
          <Link to="/forgot-password">Ask for a new link</Link>
        </p>
      </div>
    )
  }
  return (
    <div className="narrow">
      <h1>Choose a new password</h1>
      <p>You will be logged out everywhere else.</p>
      <Form state={form} button="Change password" wide>
        <Field
          state={form}
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          defaultValue={email}
        />
        <Field
          state={form}
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          hint="At least 8 characters."
        />
        <Field
          state={form}
          name="password_confirmation"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          minLength={8}
        />
      </Form>
      <p className="form-foot">
        <Link to="/forgot-password">Ask for a new link</Link>
      </p>
    </div>
  )
}
`,
  'pages/dashboard.tsx': String.raw`import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { api } from '../api'
import { useSession, useUser } from '../session'

export function Dashboard() {
  const user = useUser()
  const { setNotice } = useSession()
  const [query, setQuery] = useSearchParams()
  const verified = query.get('verified')

  // The link in the confirmation email ends here.
  useEffect(() => {
    if (verified === null) return
    setNotice(
      verified === 'yes'
        ? 'Your email address is confirmed.'
        : 'That link has expired or is for another address. Ask for a new one.',
    )
    setQuery({}, { replace: true })
  }, [verified, setNotice, setQuery])

  const sendAgain = async () => {
    try {
      const { message } = await api<{ message: string }>('POST', '/api/verify-email')
      setNotice(message)
    } catch (error) {
      setNotice((error as Error).message)
    }
  }

  return (
    <>
      <div className="page-title">
        <h1>Hello, {user.name}</h1>
        <p>Only people who are logged in can see this page.</p>
      </div>
      {user.email_verified_at === null && (
        <div className="notice notice-action">
          <span>Confirm your email address with the link we sent to {user.email}.</span>
          <button type="button" className="button button-outline" onClick={sendAgain}>
            Send it again
          </button>
        </div>
      )}
      <div className="columns">
        <section className="panel" aria-labelledby="account">
          <h2 id="account">Your account</h2>
          <dl className="facts">
            <div>
              <dt>Name</dt>
              <dd>{user.name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>
                {user.email} <small>{user.email_verified_at ? 'Verified' : 'Not verified'}</small>
              </dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{user.created_at && new Date(user.created_at).toLocaleDateString()}</dd>
            </div>
          </dl>
          <Link className="button button-outline panel-action" to="/settings">
            Account settings
          </Link>
        </section>
        <section className="panel" aria-labelledby="build">
          <h2 id="build">Build on this page</h2>
          <dl className="facts">
            <div>
              <dt>Page</dt>
              <dd>
                <code>src/resources/js/pages/dashboard.tsx</code>
              </dd>
            </div>
            <div>
              <dt>API</dt>
              <dd>
                <code>src/controllers/account-controller.ts</code>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </>
  )
}
`,
  'pages/settings.tsx': String.raw`import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { api, type User } from '../api'
import { Field, Form, useForm } from '../form'
import { useSession, useUser } from '../session'

export function Settings() {
  return (
    <>
      <div className="page-title">
        <h1>Settings</h1>
        <p>Your profile and how you log in.</p>
      </div>
      <div className="columns">
        <Profile />
        <Password />
        <TwoFactor />
        <DeleteAccount />
      </div>
    </>
  )
}

function Profile() {
  const user = useUser()
  const { setUser, setNotice } = useSession()
  const [email, setEmail] = useState(user.email)
  const form = useForm(async (values) => {
    const answer = await api<{ user: User; message: string }>('PUT', '/api/user', values)
    setUser(answer.user)
    setNotice(answer.message)
  })

  return (
    <section className="panel" aria-labelledby="profile">
      <h2 id="profile">Profile</h2>
      <Form state={form} button="Save profile">
        <Field state={form} name="name" label="Name" autoComplete="name" defaultValue={user.name} />
        <Field
          state={form}
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value)
          }}
        />
        {email !== user.email && (
          <Field
            state={form}
            name="current_password"
            label="Current password"
            type="password"
            autoComplete="current-password"
            hint="Needed to change your email address."
          />
        )}
      </Form>
    </section>
  )
}

function Password() {
  const { setUser, setNotice } = useSession()
  const form = useForm(async (values, element) => {
    const { user } = await api<{ user: User }>('PUT', '/api/user/password', values)
    setUser(user)
    setNotice('Your password is changed. Every other device is logged out.')
    element.reset()
  })

  return (
    <section className="panel" aria-labelledby="password-title">
      <h2 id="password-title">Password</h2>
      <Form state={form} button="Change password">
        <Field
          state={form}
          name="current_password"
          label="Current password"
          type="password"
          autoComplete="current-password"
        />
        <Field
          state={form}
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          hint="At least 8 characters."
        />
        <Field
          state={form}
          name="password_confirmation"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          minLength={8}
        />
      </Form>
    </section>
  )
}

interface Setup {
  key: string
  url: string
  qr: string
}

function TwoFactor() {
  const user = useUser()
  const { setUser, setNotice } = useSession()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [codes, setCodes] = useState<string[]>([])

  const enable = useForm(async (values) => {
    setSetup(await api<Setup>('POST', '/api/user/two-factor', values))
  })
  const confirm = useForm(async (values) => {
    const answer = await api<{ recovery_codes: string[] }>(
      'POST',
      '/api/user/two-factor/confirm',
      values,
    )
    setSetup(null)
    setCodes(answer.recovery_codes)
    setUser({ ...user, two_factor: true })
    setNotice('Two-factor authentication is on.')
  })
  const disable = useForm(async (values) => {
    const { message } = await api<{ message: string }>('DELETE', '/api/user/two-factor', values)
    setCodes([])
    setUser({ ...user, two_factor: false })
    setNotice(message)
  })

  return (
    <section className="panel" aria-labelledby="two-factor">
      <h2 id="two-factor">Two-factor authentication</h2>
      {codes.length > 0 && (
        <>
          <p>
            Save these recovery codes. Each one logs you in once if you lose your phone, and they are
            shown only now.
          </p>
          <pre>{codes.join('\n')}</pre>
        </>
      )}
      {user.two_factor && (
        <>
          <p>On. Logging in takes your password and a code from your phone.</p>
          <Form state={disable} button="Turn off" kind="outline" key="disable">
            <Field
              state={disable}
              name="current_password"
              label="Current password"
              type="password"
              autoComplete="current-password"
            />
          </Form>
        </>
      )}
      {!user.two_factor && setup === null && (
        <>
          <p>Off. Add a code from your phone to your password when you log in.</p>
          <Form state={enable} button="Set up" key="enable">
            <Field
              state={enable}
              name="current_password"
              label="Current password"
              type="password"
              autoComplete="current-password"
            />
          </Form>
        </>
      )}
      {!user.two_factor && setup !== null && (
        <>
          <p>Scan this with your authenticator app, then enter the code it shows.</p>
          <div className="qr" dangerouslySetInnerHTML={{ __html: setup.qr }} />
          <p>
            On your phone? <a href={setup.url}>Open the app</a>, or type this key into it:
          </p>
          <pre>{setup.key}</pre>
          <Form state={confirm} button="Turn on" key="confirm">
            <Field
              state={confirm}
              name="code"
              label="Code"
              autoComplete="one-time-code"
              inputMode="numeric"
            />
          </Form>
        </>
      )}
    </section>
  )
}

function DeleteAccount() {
  const { setUser, setNotice } = useSession()
  const navigate = useNavigate()
  const form = useForm(async (values) => {
    await api('DELETE', '/api/user', values)
    navigate('/')
    setUser(null)
    setNotice('Your account is deleted.')
  })

  return (
    <section className="panel" aria-labelledby="delete">
      <h2 id="delete">Delete account</h2>
      <p>This removes your account for good.</p>
      <Form state={form} button="Delete my account" kind="danger">
        <Field
          state={form}
          name="current_password"
          label="Current password"
          type="password"
          autoComplete="current-password"
        />
      </Form>
    </section>
  )
}
`,
}

export const vueFrontend: Readonly<Record<string, string>> = {
  'app.ts': String.raw`import '../css/app.css'

import { createApp } from 'vue'

import App from './App.vue'
import { router } from './router'

createApp(App).use(router).mount('#app')
`,
  'router.ts': String.raw`import { createRouter, createWebHistory } from 'vue-router'

import Dashboard from './pages/dashboard.vue'
import ForgotPassword from './pages/forgot-password.vue'
import Home from './pages/home.vue'
import Login from './pages/login.vue'
import NotFound from './pages/not-found.vue'
import Register from './pages/register.vue'
import ResetPassword from './pages/reset-password.vue'
import Settings from './pages/settings.vue'
import { loadUser, notice, user } from './session'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: Home },
    { path: '/login', component: Login, meta: { for: 'guests' } },
    { path: '/register', component: Register, meta: { for: 'guests' } },
    { path: '/forgot-password', component: ForgotPassword, meta: { for: 'guests' } },
    { path: '/reset-password/:token', component: ResetPassword },
    { path: '/dashboard', component: Dashboard, meta: { for: 'members' } },
    { path: '/settings', component: Settings, meta: { for: 'members' } },
    { path: '/:path(.*)*', component: NotFound },
  ],
})

router.beforeEach(async (to, from) => {
  await loadUser()
  if (to.meta['for'] === 'members' && user.value === null) return '/login'
  if (to.meta['for'] === 'guests' && user.value !== null) return '/dashboard'
  // A message stays for the page it was set for, and goes away on the next one.
  if (to.path !== from.path) notice.value = ''
  return true
})
`,
  'session.ts': String.raw`/** Who is logged in, and the message shown at the top of the page. */
import { ref } from 'vue'

import { api, type User } from './api'

export const user = ref<User | null>(null)
export const notice = ref('')

let loading: Promise<void> | undefined

/** Ask the server who is logged in, once. */
export function loadUser(): Promise<void> {
  loading ??= api<{ user: User | null }>('GET', '/api/user').then(
    (answer) => {
      user.value = answer.user
    },
    () => undefined,
  )
  return loading
}
`,
  'form.ts': String.raw`/** The state of one form: whether it is being sent, and what the server says is wrong. */
import { reactive } from 'vue'

import { ApiError } from './api'

export interface FormState {
  errors: Record<string, string>
  /** A problem that does not belong to one field. */
  problem: string
  busy: boolean
  submit: (event: Event) => Promise<void>
}

/** Run send with the form's values, and keep what the server says is wrong with them. */
export function useForm(
  send: (values: Record<string, string>, form: HTMLFormElement) => Promise<void>,
): FormState {
  const state: FormState = reactive({
    errors: {},
    problem: '',
    busy: false,
    async submit(event: Event) {
      const form = event.currentTarget as HTMLFormElement
      const values = Object.fromEntries(new FormData(form)) as Record<string, string>
      state.busy = true
      state.errors = {}
      state.problem = ''
      try {
        await send(values, form)
      } catch (error) {
        const found = error instanceof ApiError ? error.errors : {}
        state.errors = found
        const shown = Object.keys(found).some((name) => form.elements.namedItem(name) !== null)
        if (!shown) state.problem = Object.values(found)[0] ?? (error as Error).message
      } finally {
        state.busy = false
      }
    },
  })
  return state
}
`,
  'components/app-form.vue': String.raw`<script setup lang="ts">
import type { FormState } from '../form'

withDefaults(
  defineProps<{
    state: FormState
    button: string
    kind?: 'primary' | 'outline' | 'danger'
    wide?: boolean
  }>(),
  { kind: 'primary', wide: false },
)
</script>

<template>
  <form class="form" @submit.prevent="state.submit">
    <slot />
    <div role="alert">
      <span v-if="state.problem" class="field-error">{{ state.problem }}</span>
    </div>
    <button
      type="submit"
      :class="['button', 'button-' + kind, { 'button-wide': wide }]"
      :disabled="state.busy"
    >
      {{ button }}
    </button>
  </form>
</template>
`,
  'components/app-field.vue': String.raw`<script setup lang="ts">
/** A labelled input. Password inputs get a button that shows what was typed. */
import { computed, ref, useId } from 'vue'

import type { FormState } from '../form'

defineOptions({ inheritAttrs: false })
const props = withDefaults(
  defineProps<{ state: FormState; name: string; label: string; type?: string; hint?: string }>(),
  { type: 'text', hint: '' },
)
const model = defineModel<string>({ default: '' })

const id = useId()
const visible = ref(false)
const error = computed(() => props.state.errors[props.name])
</script>

<template>
  <div class="field">
    <label :for="id">{{ label }}</label>
    <div :class="{ password: type === 'password' }">
      <input
        required
        v-bind="$attrs"
        :id="id"
        v-model="model"
        :name="name"
        :type="visible ? 'text' : type"
        :aria-invalid="error !== undefined"
        :aria-describedby="error || hint ? id + '-note' : undefined"
      />
      <button
        v-if="type === 'password'"
        type="button"
        :aria-label="'Show ' + label.toLowerCase()"
        :aria-pressed="visible"
        @click="visible = !visible"
      >
        {{ visible ? 'Hide' : 'Show' }}
      </button>
    </div>
    <span v-if="error" :id="id + '-note'" class="field-error">{{ error }}</span>
    <span v-else-if="hint" :id="id + '-note'" class="field-hint">{{ hint }}</span>
  </div>
</template>
`,
  'App.vue': String.raw`<script setup lang="ts">
import { RouterLink, RouterView, useRouter } from 'vue-router'

import { api } from './api'
import { APP_NAME } from './app-name'
import { notice, user } from './session'

const router = useRouter()

async function logOut() {
  try {
    await api('POST', '/api/logout')
    user.value = null
    await router.push('/')
  } catch (error) {
    notice.value = (error as Error).message
  }
}
</script>

<template>
  <a class="skip" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="wrap">
      <RouterLink class="brand" to="/">
        ${MARK}
        <span>{{ APP_NAME }}</span>
      </RouterLink>
      <nav class="site-nav" aria-label="Main">
        <template v-if="user">
          <RouterLink class="button" to="/dashboard">Dashboard</RouterLink>
          <button type="button" class="button button-outline" @click="logOut">Log out</button>
        </template>
        <template v-else>
          <RouterLink class="button" to="/login">Log in</RouterLink>
          <RouterLink class="button button-primary" to="/register">Sign up</RouterLink>
        </template>
      </nav>
    </div>
  </header>
  <main id="content">
    <div class="wrap">
      <div role="status">
        <p v-if="notice" class="notice">{{ notice }}</p>
      </div>
      <RouterView />
    </div>
  </main>
  <footer class="site-footer">
    <div class="wrap">
      <span>{{ APP_NAME }}</span>
      <nav aria-label="Plinth">
        <a href="https://plinthjs.vercel.app">Plinth docs</a>
        <a href="https://github.com/anilkumarthakur60/plinthjs">GitHub</a>
      </nav>
    </div>
  </footer>
</template>
`,
  'pages/home.vue': String.raw`<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { api } from '../api'
import { APP_NAME } from '../app-name'

const reply = ref('Waiting for the server…')

onMounted(async () => {
  try {
    const { message } = await api<{ message: string }>('GET', '/api/message')
    reply.value = message
  } catch {
    reply.value = 'No reply. Check that the server is running with npm run dev, then reload.'
  }
})
</script>

<template>
  <section class="intro intro-split">
    <div>
      <h1>{{ APP_NAME }} is up and running</h1>
      <p class="lead">
        This is your new Plinth app with a Vue frontend. Sign up to see the account pages, or start
        changing this one.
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
          <dd aria-live="polite">{{ reply }}</dd>
        </div>
      </dl>
    </section>
  </section>
  <h2 class="steps-title">Where to go next</h2>
  <ol class="steps">${spaSteps('src/resources/js/pages/home.vue').replaceAll('\n    ', '\n')}
  </ol>
</template>
`,
  'pages/not-found.vue': String.raw`<template>
  <div class="narrow">
    <h1>Page not found</h1>
    <p>There is nothing at this address.</p>
    <p class="form-foot"><RouterLink to="/">Go to the home page</RouterLink></p>
  </div>
</template>
`,
  'pages/login.vue': String.raw`<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import { api, type User } from '../api'
import { APP_NAME } from '../app-name'
import AppField from '../components/app-field.vue'
import AppForm from '../components/app-form.vue'
import { useForm } from '../form'
import { user } from '../session'

const router = useRouter()
// Set once the password was right, for an account with two-factor authentication.
const accepted = ref<Record<string, string> | null>(null)

const form = useForm(async (values) => {
  const answer = await api<{ user?: User; two_factor?: boolean }>('POST', '/api/login', {
    ...accepted.value,
    ...values,
  })
  if (answer.user === undefined) {
    accepted.value = values
    return
  }
  user.value = answer.user
  await router.push('/dashboard')
})
</script>

<template>
  <div v-if="accepted" key="code" class="narrow">
    <h1>Enter your code</h1>
    <p>Open your authenticator app and type the code it shows, or use a recovery code.</p>
    <AppForm :state="form" button="Log in" wide>
      <AppField :state="form" name="code" label="Code" autocomplete="one-time-code" autofocus />
    </AppForm>
    <p class="form-foot">
      <button type="button" class="link" @click="accepted = null">Start over</button>
    </p>
  </div>
  <div v-else key="password" class="narrow">
    <h1>Log in</h1>
    <p>Welcome back to {{ APP_NAME }}.</p>
    <AppForm :state="form" button="Log in" wide>
      <AppField :state="form" name="email" label="Email" type="email" autocomplete="email" autofocus />
      <AppField
        :state="form"
        name="password"
        label="Password"
        type="password"
        autocomplete="current-password"
      />
      <div class="form-row">
        <label class="check">
          <input type="checkbox" name="remember" value="1" /> Keep me logged in
        </label>
        <RouterLink to="/forgot-password">Forgot your password?</RouterLink>
      </div>
    </AppForm>
    <p class="form-foot">No account yet? <RouterLink to="/register">Sign up</RouterLink></p>
  </div>
</template>
`,
  'pages/register.vue': String.raw`<script setup lang="ts">
import { useRouter } from 'vue-router'

import { api, type User } from '../api'
import AppField from '../components/app-field.vue'
import AppForm from '../components/app-form.vue'
import { useForm } from '../form'
import { user } from '../session'

const router = useRouter()
const form = useForm(async (values) => {
  const answer = await api<{ user: User }>('POST', '/api/register', values)
  user.value = answer.user
  await router.push('/dashboard')
})
</script>

<template>
  <div class="narrow">
    <h1>Create your account</h1>
    <p>It takes less than a minute.</p>
    <AppForm :state="form" button="Sign up" wide>
      <AppField :state="form" name="name" label="Name" autocomplete="name" maxlength="255" autofocus />
      <AppField :state="form" name="email" label="Email" type="email" autocomplete="email" />
      <AppField
        :state="form"
        name="password"
        label="Password"
        type="password"
        autocomplete="new-password"
        minlength="8"
        hint="At least 8 characters."
      />
      <AppField
        :state="form"
        name="password_confirmation"
        label="Confirm password"
        type="password"
        autocomplete="new-password"
        minlength="8"
      />
    </AppForm>
    <p class="form-foot">Already have an account? <RouterLink to="/login">Log in</RouterLink></p>
  </div>
</template>
`,
  'pages/forgot-password.vue': String.raw`<script setup lang="ts">
import { api } from '../api'
import AppField from '../components/app-field.vue'
import AppForm from '../components/app-form.vue'
import { useForm } from '../form'
import { notice } from '../session'

const form = useForm(async (values) => {
  const { message } = await api<{ message: string }>('POST', '/api/forgot-password', values)
  notice.value = message
})
</script>

<template>
  <div class="narrow">
    <h1>Forgot your password?</h1>
    <p>Enter your email and we will send you a link to choose a new one.</p>
    <AppForm :state="form" button="Send the link" wide>
      <AppField :state="form" name="email" label="Email" type="email" autocomplete="email" autofocus />
    </AppForm>
    <p class="form-foot"><RouterLink to="/login">Back to log in</RouterLink></p>
  </div>
</template>
`,
  'pages/reset-password.vue': String.raw`<script setup lang="ts">
/** The page the emailed link opens. */
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { api } from '../api'
import AppField from '../components/app-field.vue'
import AppForm from '../components/app-form.vue'
import { useForm } from '../form'
import { notice, user } from '../session'

const route = useRoute()
const router = useRouter()
const email = ref(String(route.query['email'] ?? ''))
const state = ref<'checking' | 'valid' | 'expired'>('checking')

onMounted(async () => {
  try {
    const { valid } = await api<{ valid: boolean }>('POST', '/api/reset-password/check', {
      token: route.params['token'],
      email: email.value,
    })
    state.value = valid ? 'valid' : 'expired'
  } catch {
    // Could not tell: show the form, which checks the link again.
    state.value = 'valid'
  }
})

const form = useForm(async (values) => {
  const { message } = await api<{ message: string }>('POST', '/api/reset-password', {
    ...values,
    token: route.params['token'],
  })
  // The change logged out every session, this one too.
  user.value = null
  await router.push('/login')
  notice.value = message
})
</script>

<template>
  <div v-if="state === 'expired'" class="narrow">
    <h1>This link no longer works</h1>
    <p>It has expired or was already used.</p>
    <p><RouterLink to="/forgot-password">Ask for a new link</RouterLink></p>
  </div>
  <div v-else-if="state === 'valid'" class="narrow">
    <h1>Choose a new password</h1>
    <p>You will be logged out everywhere else.</p>
    <AppForm :state="form" button="Change password" wide>
      <AppField
        v-model="email"
        :state="form"
        name="email"
        label="Email"
        type="email"
        autocomplete="email"
      />
      <AppField
        :state="form"
        name="password"
        label="New password"
        type="password"
        autocomplete="new-password"
        minlength="8"
        hint="At least 8 characters."
      />
      <AppField
        :state="form"
        name="password_confirmation"
        label="Confirm new password"
        type="password"
        autocomplete="new-password"
        minlength="8"
      />
    </AppForm>
    <p class="form-foot"><RouterLink to="/forgot-password">Ask for a new link</RouterLink></p>
  </div>
</template>
`,
  'pages/dashboard.vue': String.raw`<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { api } from '../api'
import { notice, user } from '../session'

const route = useRoute()
const router = useRouter()

// The link in the confirmation email ends here.
onMounted(async () => {
  const verified = route.query['verified']
  if (verified === undefined) return
  await router.replace('/dashboard')
  notice.value =
    verified === 'yes'
      ? 'Your email address is confirmed.'
      : 'That link has expired or is for another address. Ask for a new one.'
})

async function sendAgain() {
  try {
    const { message } = await api<{ message: string }>('POST', '/api/verify-email')
    notice.value = message
  } catch (error) {
    notice.value = (error as Error).message
  }
}
</script>

<template>
  <div v-if="user">
    <div class="page-title">
      <h1>Hello, {{ user.name }}</h1>
      <p>Only people who are logged in can see this page.</p>
    </div>
    <div v-if="user.email_verified_at === null" class="notice notice-action">
      <span>Confirm your email address with the link we sent to {{ user.email }}.</span>
      <button type="button" class="button button-outline" @click="sendAgain">Send it again</button>
    </div>
    <div class="columns">
      <section class="panel" aria-labelledby="account">
        <h2 id="account">Your account</h2>
        <dl class="facts">
          <div>
            <dt>Name</dt>
            <dd>{{ user.name }}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>
              {{ user.email }}
              <small>{{ user.email_verified_at ? 'Verified' : 'Not verified' }}</small>
            </dd>
          </div>
          <div>
            <dt>Member since</dt>
            <dd>{{ user.created_at && new Date(user.created_at).toLocaleDateString() }}</dd>
          </div>
        </dl>
        <RouterLink class="button button-outline panel-action" to="/settings">
          Account settings
        </RouterLink>
      </section>
      <section class="panel" aria-labelledby="build">
        <h2 id="build">Build on this page</h2>
        <dl class="facts">
          <div>
            <dt>Page</dt>
            <dd><code>src/resources/js/pages/dashboard.vue</code></dd>
          </div>
          <div>
            <dt>API</dt>
            <dd><code>src/controllers/account-controller.ts</code></dd>
          </div>
        </dl>
      </section>
    </div>
  </div>
</template>
`,
  'pages/settings.vue': String.raw`<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import { api, type User } from '../api'
import AppField from '../components/app-field.vue'
import AppForm from '../components/app-form.vue'
import { useForm } from '../form'
import { notice, user } from '../session'

const router = useRouter()
const name = ref(user.value?.name ?? '')
const email = ref(user.value?.email ?? '')

const profile = useForm(async (values) => {
  const answer = await api<{ user: User; message: string }>('PUT', '/api/user', values)
  user.value = answer.user
  notice.value = answer.message
})

// Counted up to empty the form once it was sent.
const passwordForm = ref(0)
const password = useForm(async (values) => {
  const answer = await api<{ user: User }>('PUT', '/api/user/password', values)
  user.value = answer.user
  notice.value = 'Your password is changed. Every other device is logged out.'
  passwordForm.value += 1
})

const setup = ref<{ key: string; url: string; qr: string } | null>(null)
const codes = ref<string[]>([])
const enable = useForm(async (values) => {
  setup.value = await api('POST', '/api/user/two-factor', values)
})
const confirm = useForm(async (values) => {
  const answer = await api<{ recovery_codes: string[] }>(
    'POST',
    '/api/user/two-factor/confirm',
    values,
  )
  setup.value = null
  codes.value = answer.recovery_codes
  if (user.value) user.value.two_factor = true
  notice.value = 'Two-factor authentication is on.'
})
const disable = useForm(async (values) => {
  const { message } = await api<{ message: string }>('DELETE', '/api/user/two-factor', values)
  codes.value = []
  if (user.value) user.value.two_factor = false
  notice.value = message
})

const remove = useForm(async (values) => {
  await api('DELETE', '/api/user', values)
  user.value = null
  await router.push('/')
  notice.value = 'Your account is deleted.'
})
</script>

<template>
  <div v-if="user">
    <div class="page-title">
      <h1>Settings</h1>
      <p>Your profile and how you log in.</p>
    </div>
    <div class="columns">
      <section class="panel" aria-labelledby="profile">
        <h2 id="profile">Profile</h2>
        <AppForm :state="profile" button="Save profile">
          <AppField v-model="name" :state="profile" name="name" label="Name" autocomplete="name" />
          <AppField
            v-model="email"
            :state="profile"
            name="email"
            label="Email"
            type="email"
            autocomplete="email"
          />
          <AppField
            v-if="email !== user.email"
            :state="profile"
            name="current_password"
            label="Current password"
            type="password"
            autocomplete="current-password"
            hint="Needed to change your email address."
          />
        </AppForm>
      </section>
      <section class="panel" aria-labelledby="password-title">
        <h2 id="password-title">Password</h2>
        <AppForm :key="passwordForm" :state="password" button="Change password">
          <AppField
            :state="password"
            name="current_password"
            label="Current password"
            type="password"
            autocomplete="current-password"
          />
          <AppField
            :state="password"
            name="password"
            label="New password"
            type="password"
            autocomplete="new-password"
            minlength="8"
            hint="At least 8 characters."
          />
          <AppField
            :state="password"
            name="password_confirmation"
            label="Confirm new password"
            type="password"
            autocomplete="new-password"
            minlength="8"
          />
        </AppForm>
      </section>
      <section class="panel" aria-labelledby="two-factor">
        <h2 id="two-factor">Two-factor authentication</h2>
        <template v-if="codes.length > 0">
          <p>
            Save these recovery codes. Each one logs you in once if you lose your phone, and they are
            shown only now.
          </p>
          <pre>{{ codes.join('\n') }}</pre>
        </template>
        <template v-if="user.two_factor">
          <p>On. Logging in takes your password and a code from your phone.</p>
          <AppForm key="disable" :state="disable" button="Turn off" kind="outline">
            <AppField
              :state="disable"
              name="current_password"
              label="Current password"
              type="password"
              autocomplete="current-password"
            />
          </AppForm>
        </template>
        <template v-else-if="setup">
          <p>Scan this with your authenticator app, then enter the code it shows.</p>
          <div class="qr" v-html="setup.qr" />
          <p>On your phone? <a :href="setup.url">Open the app</a>, or type this key into it:</p>
          <pre>{{ setup.key }}</pre>
          <AppForm key="confirm" :state="confirm" button="Turn on">
            <AppField
              :state="confirm"
              name="code"
              label="Code"
              autocomplete="one-time-code"
              inputmode="numeric"
            />
          </AppForm>
        </template>
        <template v-else>
          <p>Off. Add a code from your phone to your password when you log in.</p>
          <AppForm key="enable" :state="enable" button="Set up">
            <AppField
              :state="enable"
              name="current_password"
              label="Current password"
              type="password"
              autocomplete="current-password"
            />
          </AppForm>
        </template>
      </section>
      <section class="panel" aria-labelledby="delete">
        <h2 id="delete">Delete account</h2>
        <p>This removes your account for good.</p>
        <AppForm :state="remove" button="Delete my account" kind="danger">
          <AppField
            :state="remove"
            name="current_password"
            label="Current password"
            type="password"
            autocomplete="current-password"
          />
        </AppForm>
      </section>
    </div>
  </div>
</template>
`,
}

export const appNameModule = `/** APP_NAME of .env, which the server writes into the page. */
export const APP_NAME = document.querySelector<HTMLElement>('#app')?.dataset['name'] ?? ''
`

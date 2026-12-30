/* eslint-disable @typescript-eslint/no-inferrable-types -- isolatedDeclarations needs the type on interpolated templates */
/** What a generated app uses during development: the processes of `npm run dev`, and the test setup. */

const devConfig = (extra: string): string => String.raw`/**
 * What "npm run dev" starts, by name: a shell command, or null to leave it out. Add your own, such as
 * schedule: 'plinth schedule watch'. For one run, use --only or --without:
 * npm run dev -- --without=jobs
 */
import { env } from '@plinthjs/core'

export default {
  processes: {
    server: 'tsx watch src/server.ts',
${extra}    // The queue worker. With QUEUE_CONNECTION=sync, jobs run at once and need none.
    jobs: env('QUEUE_CONNECTION', 'sync') === 'sync' ? null : 'tsx watch src/console.ts jobs run',
  },
}
`

export const configDev: string = devConfig('')
export const configDevSpa: string = devConfig(
  "    // Builds the frontend and updates the page while you edit it.\n    vite: 'vite',\n",
)

export const vitestConfig: string = String.raw`import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The settings of every test. They win over .env, so tests cannot reach your database, send email
    // or share a queue with the app.
    env: {
      APP_ENV: 'testing',
      APP_KEY: 'base64:dGVzdC1rZXktdGVzdC1rZXktdGVzdC1rZXktdGVzdDE=',
      APP_DEBUG: 'true',
      APP_URL: 'http://localhost',
      DB_CONNECTION: 'sqlite',
      DB_DATABASE: ':memory:',
      CACHE_STORE: 'array',
      MAIL_MAILER: 'array',
      QUEUE_CONNECTION: 'sync',
      SESSION_DRIVER: 'database',
      HASH_COST: '1024',
    },
    // The framework opens your commands, migrations and seeders by their path. Running it through
    // Vite as well lets those files import the rest of your app in a test.
    server: { deps: { inline: [/@plinthjs\//] } },
  },
})
`

const testAppStart = String.raw`/**
 * The application, for a test: with an empty database in memory, and without a server.
 *
 *   const { client, createUser, actingAs } = await startApp()
 *   const page = await client().get('/login')
 *   page.assertOk().assertSee('Log in')
 */
`

const testAppCore = String.raw`import { loadMigrations, Migrator } from '@plinthjs/database'
import { TestClient } from '@plinthjs/http'

import { createApplication } from '../src/bootstrap/app.js'
import { createKernel } from '../src/bootstrap/kernel.js'
import { makeUser } from '../src/database/factories/user-factory.js'
`

const testAppBody = String.raw`
export interface TestUser {
  id: number
  name: string
  email: string
  /** The password, to log in with. */
  password: string
}

export interface TestApp {
  app: Application
  db: Connection
  /** A visitor who is not logged in. */
  client: () => TestClient
  /** Add a user. Give any column to change it, such as { email_verified_at: null }. */
  createUser: (columns?: Partial<Row>) => Promise<TestUser>
  /** A visitor who is logged in as the user. */
  actingAs: (user: TestUser) => Promise<TestClient>
}

export async function startApp(): Promise<TestApp> {
  await closeDatabase() // The one of an earlier startApp().
  const app = await createApplication()
  setApplication(app)
  limiter.flush() // The login attempts of an earlier test do not count.
  await new Migrator(db()).run(await loadMigrations('src/database/migrations'))
  const kernel = createKernel(app)
`

const createUserSource = String.raw`
  async function createUser(columns: Partial<Row> = {}): Promise<TestUser> {
    const row = makeUser({ email_verified_at: new Date().toISOString(), ...columns })
    const password = String(row['password'])
    const hashed = app.make<Hasher>(HASHER).make(password)
    const id = await db().table('users').insertGetId({ ...row, password: hashed })
    return { id: Number(id), name: String(row['name']), email: String(row['email']), password }
  }
`

/** tests/app.ts of the apps that sign in with a session cookie. */
export const testAppSession: string = `${testAppStart}import { SessionGuard } from '@plinthjs/auth'
${testAppCore}import { closeDatabase } from '../src/providers/app-service-provider.js'
import { HASHER, SESSION_MANAGER, USER_PROVIDER } from '../src/providers/auth-service-provider.js'
import { db, setApplication } from '../src/support/container.js'
import { limiter } from '../src/support/http.js'

import type { UserProvider } from '@plinthjs/auth'
import type { Application } from '@plinthjs/core'
import type { Connection, Row } from '@plinthjs/database'
import type { Hasher } from '@plinthjs/encryption'
import type { SessionManager } from '@plinthjs/session'
${testAppBody}  const sessions = app.make<SessionManager>(SESSION_MANAGER)
  const cookie = app.config.string('session.cookie')

  const client = (): TestClient => new TestClient(kernel, { csrfToken })

  /** The token a form of this visitor would hold. A new visitor gets a session first. */
  async function csrfToken(visitor: TestClient): Promise<string> {
    const session = await sessions.start(visitor.cookie(cookie))
    const token = session.token()
    if (visitor.cookie(cookie) !== session.getId()) {
      await sessions.save(session)
      visitor.withCookie(cookie, session.getId())
    }
    return token
  }
${createUserSource}
  async function actingAs(user: TestUser): Promise<TestClient> {
    const provider = app.make<UserProvider>(USER_PROVIDER)
    const account = await provider.retrieveById(user.id)
    if (account === null) throw new Error(\`There is no user \${String(user.id)}.\`)
    const session = await sessions.start()
    new SessionGuard(provider, session).login(account)
    session.token()
    await sessions.save(session)
    return client().withCookie(cookie, session.getId())
  }

  return { app, db: db(), client, createUser, actingAs }
}
`

/** tests/app.ts of the API, which signs in with an access token. */
export const testAppToken: string = `${testAppStart.replace("client().get('/login')\n *   page.assertOk().assertSee('Log in')", "client().getJson('/api/health')\n *   page.assertOk()")}import { createToken } from '@plinthjs/api-tokens'
${testAppCore}import { closeDatabase } from '../src/providers/app-service-provider.js'
import { ACCESS_TOKENS, HASHER } from '../src/providers/auth-service-provider.js'
import { db, setApplication } from '../src/support/container.js'
import { limiter } from '../src/support/http.js'

import type { DatabaseTokenStore } from '@plinthjs/api-tokens'
import type { Application } from '@plinthjs/core'
import type { Connection, Row } from '@plinthjs/database'
import type { Hasher } from '@plinthjs/encryption'
${testAppBody}
  const client = (): TestClient => new TestClient(kernel)
${createUserSource}
  async function actingAs(user: TestUser): Promise<TestClient> {
    const { plainTextToken } = await createToken(app.make<DatabaseTokenStore>(ACCESS_TOKENS), {
      name: 'test',
      tokenableId: user.id,
    })
    return client().withToken(plainTextToken)
  }

  return { app, db: db(), client, createUser, actingAs }
}
`

/** tests/feature/example.test.ts of the HTML starter. */
export const pagesTest: string = String.raw`import { beforeEach, describe, expect, it } from 'vitest'

import { MAIL } from '../../src/providers/mail-service-provider.js'
import { startApp } from '../app.js'

import type { MailManager } from '@plinthjs/mail'
import type { TestApp } from '../app.js'

let app: TestApp

beforeEach(async () => {
  app = await startApp()
})

describe('pages', () => {
  it('shows the log in page', async () => {
    const page = await app.client().get('/login')
    page.assertOk().assertSee('Log in')
  })

  it('shows the dashboard to a user, and the log in page to anyone else', async () => {
    const guest = await app.client().get('/dashboard')
    guest.assertRedirect('/login')

    const user = await app.createUser({ name: 'Ada & Bob' })
    const visitor = await app.actingAs(user)
    const page = await visitor.get('/dashboard')
    page.assertOk().assertSee('Ada & Bob')
  })
})

describe('accounts', () => {
  it('logs in with the right password only', async () => {
    const user = await app.createUser()
    const visitor = app.client()

    const refused = await visitor.post('/login', { email: user.email, password: 'wrong' })
    refused.assertInvalid('email')

    const accepted = await visitor.post('/login', { email: user.email, password: user.password })
    accepted.assertRedirect('/dashboard')
  })

  it('emails a new user', async () => {
    const answer = await app.client().post('/register', {
      name: 'Ada',
      email: 'ada@example.com',
      password: 'a long password',
      password_confirmation: 'a long password',
    })
    answer.assertRedirect()
    const [email] = app.app.make<MailManager>(MAIL).sent()
    expect(email?.to[0]?.email).toBe('ada@example.com')
  })
})
`

/** tests/feature/example.test.ts of the starters with a JSON API. */
export const accountsTest: string = String.raw`import { beforeEach, describe, it } from 'vitest'

import { startApp } from '../app.js'

import type { TestApp } from '../app.js'

let app: TestApp

beforeEach(async () => {
  app = await startApp()
})

describe('accounts', () => {
  it('logs in with the right password only', async () => {
    const user = await app.createUser()
    const visitor = app.client()

    const refused = await visitor.postJson('/api/login', { email: user.email, password: 'wrong' })
    refused.assertInvalid('email')

    const accepted = await visitor.postJson('/api/login', {
      email: user.email,
      password: user.password,
    })
    accepted.assertOk().assertJson({ user: { email: user.email } })
  })

  it('lets only a logged in user change their name', async () => {
    const user = await app.createUser()
    const changes = { name: 'Ada', email: user.email }

    const guest = await app.client().putJson('/api/user', changes)
    guest.assertStatus(401)

    const visitor = await app.actingAs(user)
    const answer = await visitor.putJson('/api/user', changes)
    answer.assertOk().assertJson({ user: { name: 'Ada' } })
  })
})
`

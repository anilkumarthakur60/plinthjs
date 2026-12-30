#!/usr/bin/env node
/**
 * End-to-end check of the product a user touches first: scaffold an application with
 * create-plinthjs-app, install it against the workspace packages, then typecheck it, migrate and
 * seed its database through the `plinth` CLI, run its tests, build it, boot it and request its `/up` health route.
 *
 * The apps are generated inside `apps/` (a workspace folder, git-ignored) so `workspace:*`
 * dependencies resolve. Build the packages first (`pnpm build`).
 *
 * Usage:
 *   node scripts/e2e-scaffold.mjs [web] [api] [react] [vue]     (default: all four)
 *   KEEP=1 node scripts/e2e-scaffold.mjs          keep apps/e2e-* afterwards
 *   E2E_REDIS=1 node scripts/e2e-scaffold.mjs     also check the cache and queue on a local Redis
 *   E2E_MYSQL=1 node scripts/e2e-scaffold.mjs     also check the web and API apps on a local MySQL (root, no
 *                                                 password), in a database it creates and drops
 *   E2E_POSTGRES=1 node scripts/e2e-scaffold.mjs  the same on PostgreSQL (postgres / postgres, port
 *                                                 5432 or E2E_POSTGRES_PORT)
 *   E2E_BROWSER=1 node scripts/e2e-scaffold.mjs   also click through the React and Vue pages in Chrome
 *   SKIP_BOOT=1 node scripts/e2e-scaffold.mjs     skip the step that starts the server
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

import { accountApiScenario, accountScenario, jobsPageScenario } from './e2e-accounts.mjs'
import { browserScenario } from './e2e-browser.mjs'

const STACKS = {
  web: ['--web'],
  api: ['--api'],
  react: ['--react'],
  vue: ['--vue'],
}
// Single page app starters also build their frontend with Vite.
const SPA = new Set(['react', 'vue'])
const selected = process.argv.slice(2).filter((name) => name in STACKS)
const names = selected.length > 0 ? selected : Object.keys(STACKS)
// Set when this script calls itself to check one app that is already scaffolded and installed.
const checking = process.env.E2E_CHECK_ONLY === '1'

// The generated apps join the workspace, which rewrites the lockfile; put it back afterwards.
const lockfile = existsSync('pnpm-lock.yaml') ? readFileSync('pnpm-lock.yaml', 'utf8') : undefined

const failures = []
const step = (label) => console.log(`\n== ${label}`)

function run(label, command, args, options = {}) {
  step(label)
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) {
    failures.push(label)
    return false
  }
  return true
}

async function boot(app, port, page) {
  step(`${app}: boot and request /up${page ? ` and ${page}` : ''}`)
  const child = spawn('node', ['dist/server.js'], {
    cwd: `apps/${app}`,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
    process.stdout.write(chunk)
  })
  let status = 0
  for (let attempt = 0; attempt < 60 && status === 0; attempt += 1) {
    await sleep(500)
    try {
      status = (await fetch(`http://127.0.0.1:${port}/up`)).status
    } catch {
      // not listening yet
    }
  }
  // The web starters render a page: prove it arrives complete.
  let pageOk = true
  if (page !== undefined && status === 200) {
    const response = await fetch(`http://127.0.0.1:${port}${page}`)
    const body = await response.text()
    pageOk = response.status === 200 && body.toLowerCase().includes('<html')
    // A single-page app is blank unless its page loads the built script.
    const script = /<script[^>]*src="([^"]+)"/.exec(body)?.[1]
    if (SPA.has(app.replace('e2e-', ''))) {
      pageOk &&= script !== undefined
      if (pageOk) pageOk = (await fetch(new URL(script, `http://127.0.0.1:${port}`))).status === 200
    }
    console.log(`GET ${page} -> ${response.status}${pageOk ? '' : ' (not a complete page)'}`)
  }
  child.kill('SIGTERM')
  await new Promise((resolve) => child.once('close', resolve))
  if (status === 200 && !/GET +200 .* \/up$/m.test(output)) {
    console.error('The terminal did not show the request.')
    failures.push(`${app}: request log`)
  }
  if (status === 200 && pageOk) {
    console.log(`GET /up -> ${status}`)
    return
  }
  console.error(`GET /up -> ${status === 0 ? 'no response' : status}`)
  failures.push(`${app}: boot`)
}

/** `npm run dev` starts the server, the worker and Vite together, shows errors, and stops them all. */
async function devScenario(app, cwd, port, name) {
  step(`${app}: npm run dev`)
  const routes = `${cwd}/src/routes/${name === 'api' ? 'api' : 'web'}.ts`
  const source = readFileSync(routes, 'utf8')
  writeFileSync(
    routes,
    source.replace(
      "  router.get('/up'",
      "  router.get('/broken', () => {\n    throw new Error('The <kettle> is empty')\n  })\n  router.get('/up'",
    ),
  )
  const child = spawn('pnpm', ['run', 'dev'], {
    cwd,
    env: { ...process.env, PORT: String(port), QUEUE_CONNECTION: 'database', LOG_LEVEL: 'debug' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => (output += part))
  const closed = new Promise((resolve) => child.once('close', resolve))
  const url = `http://127.0.0.1:${port}`
  const labels = ['server', 'jobs', ...(SPA.has(name) ? ['vite'] : [])]
  const ready = () => labels.every((label) => new RegExp(`^${label} *\\| .*\\S`, 'm').test(output))
  let up = false
  for (let attempt = 0; attempt < 60 && !(up && ready()); attempt += 1) {
    await sleep(500)
    up = await fetch(`${url}/up`).then(
      (response) => response.ok,
      () => false,
    )
  }
  const page = up
    ? await fetch(`${url}/broken`, { headers: { accept: 'text/html' } }).then((r) => r.text())
    : ''
  await sleep(300)
  process.kill(-child.pid, 'SIGINT') // what Ctrl+C does
  const stopped = await Promise.race([closed.then(() => true), sleep(9000).then(() => false)])
  const portFree = await fetch(`${url}/up`).then(
    () => false,
    () => true,
  )
  if (!stopped) process.kill(-child.pid, 'SIGKILL')
  writeFileSync(routes, source)
  console.log(output)
  const checks = {
    'the server answers': up,
    [`${labels.join(', ')} are running`]: ready(),
    'the terminal shows the error and its line':
      /\| +> \d+ \| +throw new Error\('The <kettle>/.test(output),
    'the page shows the error':
      page.includes(name === 'api' ? 'The <kettle> is empty' : 'The &lt;kettle&gt; is empty') &&
      page.includes('src/routes/'),
    'Ctrl+C stops everything': stopped && portFree,
  }
  for (const [label, ok] of Object.entries(checks)) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
    if (!ok) failures.push(`${app}: npm run dev: ${label}`)
  }
}

const scaffolder = fileURLToPath(new URL('../create-plinthjs-app/dist/index.js', import.meta.url))
mkdirSync('apps', { recursive: true })
/** Run plinth in `cwd` with extra environment variables; returns the exit code and all output. */
function plinthQuietly(cwd, args, env = {}) {
  const result = spawnSync('pnpm', ['exec', 'plinth', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { code: result.status, output: `${result.stdout}${result.stderr}` }
}

function sharedDatabaseScenario(app, cwd) {
  step(`${app}: a migrations table made by another tool`)
  const database = `${cwd}/storage/database.sqlite`
  rmSync(database, { force: true })
  const seed = spawnSync(
    'node',
    [
      '-e',
      `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(${JSON.stringify(database)}); db.exec('create table migrations (id integer primary key, migration text, batch integer)'); db.exec("insert into migrations (migration, batch) values ('2020_01_01_000000_create_accounts', 1)"); db.close()`,
    ],
    { encoding: 'utf8' },
  )
  if (seed.status !== 0) {
    failures.push(`${app}: could not create the foreign migrations table: ${seed.stderr}`)
    return
  }
  const refused = plinthQuietly(cwd, ['db', 'migrate'])
  if (refused.code === 0 || !refused.output.includes('not created by Plinth')) {
    failures.push(`${app}: migrate should refuse a migrations table it did not create`)
    console.error(refused.output)
  } else {
    console.log('refused with a clear message')
  }
  const shared = { DB_MIGRATIONS_TABLE: 'plinth_migrations' }
  for (const args of [
    ['db', 'migrate'],
    ['db', 'redo', '--seed', '--force'],
    ['db', 'status'],
  ]) {
    const result = plinthQuietly(cwd, args, shared)
    if (result.code !== 0) {
      failures.push(`${app}: plinth ${args.join(' ')} with DB_MIGRATIONS_TABLE failed`)
      console.error(result.output)
    }
  }
  rmSync(database, { force: true })
}

/**
 * The mail and cache settings in `config/` must reach the framework. Boot the generated app with
 * `MAIL_MAILER=smtp` pointed at a local SMTP server, send a message, and check that the server
 * received it from the configured sender; then store and read a value through the cache.
 */
function mailAndCacheScenario(app, cwd) {
  const script = `${cwd}/wiring-check.ts`
  writeFileSync(
    script,
    `import net from 'node:net'

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'

import { Attachment, Mailable, MessageSending } from '@plinthjs/mail'

let received = ''
const server = net.createServer((socket) => {
  let data = false
  let buffer = ''
  socket.write('220 test ESMTP\\r\\n')
  socket.on('data', (chunk) => {
    buffer += chunk.toString()
    if (data) {
      if (!buffer.includes('\\r\\n.\\r\\n')) return
      received = buffer
      data = false
      buffer = ''
      socket.write('250 queued\\r\\n')
      return
    }
    for (const line of buffer.split('\\r\\n').filter(Boolean)) {
      if (/^EHLO/i.test(line)) socket.write('250 test\\r\\n')
      else if (/^(MAIL|RCPT)/i.test(line)) socket.write('250 ok\\r\\n')
      else if (/^DATA/i.test(line)) {
        data = true
        socket.write('354 go\\r\\n')
      } else if (/^QUIT/i.test(line)) socket.end('221 bye\\r\\n')
    }
    if (!data) buffer = ''
  })
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address() as net.AddressInfo
process.env['MAIL_MAILER'] = 'smtp'
process.env['MAIL_HOST'] = '127.0.0.1'
process.env['MAIL_PORT'] = String(port)
process.env['MAIL_ENCRYPTION'] = 'none'
process.env['MAIL_FROM_ADDRESS'] = 'sender@example.test'
process.env['CACHE_STORE'] = 'file'
process.env['CACHE_PREFIX'] = 'plinth_e2e_' + process.pid + '_'

// The config files read the environment when they load, so import the app only now.
const { createApplication } = await import('./src/bootstrap/app.js')
const { CACHE } = await import('./src/providers/cache-service-provider.js')
const { MAIL } = await import('./src/providers/mail-service-provider.js')
const { closeDatabase } = await import('./src/providers/app-service-provider.js')
const app = await createApplication({ runningInConsole: true })
await app.make<any>(MAIL).mailer().send(new Mailable().to('to@example.test').subject('Wired').text('Hello'))
const wired = received

// A view in another language, an image inside it, a file from a disk and a listener, through the queue.
const { EVENTS } = await import('./src/providers/event-service-provider.js')
const { QUEUE } = await import('./src/providers/queue-service-provider.js')
const { mail, sendActionEmail } = await import('./src/support/mail.js')
const { disk } = await import('./src/support/storage.js')
const { setApplication } = await import('./src/support/container.js')
setApplication(app)
app.make<any>(EVENTS).listen(MessageSending, ({ message }: any) => {
  message.headers = { ...message.headers, 'X-Listener': 'ran' }
})
mkdirSync('src/resources/mail/fr', { recursive: true })
writeFileSync('src/resources/mail/fr/e2e.html', '<p>Bonjour {{ who }} {{ locale }}</p><img src="cid:dot">')
writeFileSync('src/resources/mail/e2e.html', 'wrong language')
await disk().put('e2e.txt', 'from-the-disk')
const waiting = process.env['QUEUE_CONNECTION'] === 'database'
received = ''
try {
  await mail().to({ email: 'to@example.test', locale: 'fr' }).queue(
    new Mailable()
      .subject('Queued')
      .view('e2e', { who: '<Ada>' })
      .embed(Attachment.fromData(new Uint8Array([1, 2, 3]), 'dot.png'), 'dot')
      .attach(Attachment.fromStorage(disk(), 'e2e.txt')),
  )
  if (waiting) {
    if (received !== '') throw new Error('Queued mail was sent before a worker ran.')
    const { processed, failed } = await app.make<any>(QUEUE).work()
    if (processed !== 1 || failed !== 0) throw new Error('A worker did not send the queued mail.')
  }
  for (const part of ['Subject: Queued', 'Bonjour &lt;Ada&gt; fr', 'Content-ID: <dot>', 'AQID', btoa('from-the-disk'), 'X-Listener: ran']) {
    if (!received.includes(part)) throw new Error('The queued mail lacks ' + part + ':\\n' + received)
  }
} finally {
  rmSync('src/resources/mail/fr', { recursive: true })
  rmSync('src/resources/mail/e2e.html')
  await disk().delete('e2e.txt')
}
received = ''
await sendActionEmail({
  to: 'to@example.test', subject: 'Action', heading: 'Confirm', text: 'Hi [x](https://evil.test)',
  button: 'Go', url: 'https://example.test/a_b_c?d=1&e=2', footnote: 'Bye',
})
const action = received.replaceAll('=\\r\\n', '').replaceAll('=3D', '=')
for (const part of ['<!doctype html>', 'href="https://example.test/a_b_c?d=1&amp;e=2"', 'Go: https://example.test/a_b_c?d=1&e=2']) {
  if (!action.includes(part)) throw new Error('The account email lacks ' + part + ':\\n' + action)
}
if (action.includes('href="https://evil.test')) throw new Error('A name became a link in an email.')
console.log(waiting ? 'queued mail waits for a worker' : 'queued mail works')
received = wired
const cache = app.make<any>(CACHE).store()
await cache.put('answer', 42, 60)
const answer = await cache.get('answer')
server.close()
if (!received.includes('From: ') || !received.includes('sender@example.test')) {
  throw new Error('The SMTP server did not receive a message from the configured sender.')
}
if (!received.includes('Subject: Wired')) throw new Error('The SMTP server got the wrong message.')
if (answer !== 42) throw new Error('The cache did not return the stored value.')
if (process.env['E2E_REDIS'] === '1') {
  const redis = app.make<any>(CACHE).store('redis')
  await redis.put('answer', 7, 60)
  const fromRedis = await redis.get('answer')
  await redis.forget('answer')
  if (fromRedis !== 7) throw new Error('The redis cache did not return the stored value.')
  console.log('redis cache store works')
}
console.log('mail and cache are wired to config')
await closeDatabase()
// A connection left open would keep the process alive: fail instead of hanging.
setTimeout(() => {
  console.error('The process did not exit after closeDatabase().')
  process.exit(1)
}, 5000).unref()
`,
  )
  try {
    const check = ['exec', 'tsx', 'wiring-check.ts']
    run(`${app}: mail and cache wiring`, 'pnpm', check, { cwd })
    run(`${app}: mail through the database queue`, 'pnpm', check, {
      cwd,
      env: { ...process.env, QUEUE_CONNECTION: 'database' },
    })
  } finally {
    rmSync(script, { force: true })
  }
}

/**
 * A job pushed on a stored queue must reach a separate worker process, a failing one must end up in
 * `failed_jobs`, and `jobs retry` must put it back.
 */
function queueScenario(app, cwd, connection, database = {}) {
  const jobFile = `${cwd}/src/jobs/e2e-job.ts`
  const registry = `${cwd}/src/bootstrap/jobs.ts`
  const original = readFileSync(registry, 'utf8')
  const marker = `${cwd}/storage/e2e-job.txt`
  const env = { ...process.env, ...database, QUEUE_CONNECTION: connection }
  mkdirSync(`${cwd}/src/jobs`, { recursive: true })
  writeFileSync(
    jobFile,
    `import { appendFileSync } from 'node:fs'

import { Job } from '@plinthjs/queue'

export class E2eJob extends Job {
  constructor(readonly label: string) {
    super()
  }

  override handle(): void {
    if (this.label === 'broken') throw new Error('broken on purpose')
    appendFileSync('storage/e2e-job.txt', this.label + ' ')
  }
}
`,
  )
  writeFileSync(
    registry,
    `import { E2eJob } from '../jobs/e2e-job.js'\n${original.replace('JobClass[] = [', 'JobClass[] = [E2eJob, ')}`,
  )
  writeFileSync(
    `${cwd}/dispatch-check.ts`,
    `import { createApplication } from './src/bootstrap/app.js'
import { E2eJob } from './src/jobs/e2e-job.js'
import { closeDatabase } from './src/providers/app-service-provider.js'
import { FAILED_JOBS } from './src/providers/queue-service-provider.js'
import { setApplication } from './src/support/container.js'
import { dispatch, dispatchChain } from './src/support/queue.js'

const app = await createApplication({ runningInConsole: true })
setApplication(app)
await app.make<any>(FAILED_JOBS).flush()
await dispatchChain([new E2eJob('one'), new E2eJob('two')])
await dispatch(new E2eJob('broken'))
await closeDatabase()
`,
  )
  const label = `${app}: ${connection} queue${database.DB_CONNECTION ? ` on ${database.DB_CONNECTION}` : ''}`
  const plinth = (args) =>
    spawnSync('pnpm', ['exec', 'plinth', ...args], { cwd, env, encoding: 'utf8', timeout: 60_000 })
  const expectOutput = (args, wanted) => {
    const result = plinth(args)
    if (!result.stdout?.includes(wanted)) {
      failures.push(`${label}: ${args.join(' ')} should print "${wanted}"`)
      console.log(result.stdout, result.stderr)
    }
  }
  try {
    run(`${label}: dispatch`, 'pnpm', ['exec', 'tsx', 'dispatch-check.ts'], { cwd, env })
    step(`${label}: work, fail and retry`)
    if (existsSync(marker)) failures.push(`${label}: a job ran before a worker started`)
    expectOutput(['jobs', 'run', '--stop-when-empty'], 'Processed 2, failed 1.')
    const ran = existsSync(marker) ? readFileSync(marker, 'utf8') : ''
    if (ran !== 'one two ') failures.push(`${label}: jobs ran as "${ran}"`)
    expectOutput(['jobs', 'failed'], 'broken on purpose')
    expectOutput(['jobs', 'retry', 'all'], '1 job put back on the queue.')
    expectOutput(['jobs', 'failed'], 'No failed jobs.')
    expectOutput(['jobs', 'run', '--stop-when-empty'], 'Processed 0, failed 1.')
  } finally {
    writeFileSync(registry, original)
    for (const file of [jobFile, `${cwd}/dispatch-check.ts`, marker]) rmSync(file, { force: true })
  }
}

async function checkApp(name, port) {
  const app = `e2e-${name}`
  if (!existsSync(`apps/${app}`)) return
  const cwd = `apps/${app}`
  run(`${app}: typecheck`, 'pnpm', ['run', 'typecheck'], { cwd })
  // The generators write into the new folders and import from their neighbours: compile the result.
  const generate = (args) =>
    run(`${app}: plinth ${args.join(' ')}`, 'pnpm', ['exec', 'plinth', ...args], { cwd })
  generate(['add', 'controller', 'PostController', '--resource'])
  generate(['add', 'middleware', 'EnsureAdmin'])
  generate(['add', 'model', 'Post'])
  generate(['add', 'seeder', 'PostSeeder'])
  generate(['add', 'job', 'PublishPost'])
  generate(['add', 'model', 'BlogEntry', '--all'])
  generate(['add', 'controller', 'admin/Report'])
  generate(['add', 'command', 'PostsPrune'])
  for (const [kind, thing] of [
    ['event', 'PostPublished'],
    ['listener', 'NotifyFollowers'],
    ['mail', 'PostDigest'],
    ['policy', 'Post'],
    ['provider', 'Search'],
    ['request', 'StorePost'],
    ['test', 'Posts'],
    ['class', 'Slugger'],
    ['config', 'Payments'],
    ['enum', 'PostStatus'],
    ['error', 'PostLocked'],
    ['resource', 'Post'],
    ['type', 'PostSummary'],
    ['rule', 'NotReserved'],
  ]) {
    generate(['add', kind, thing])
  }
  if (name === 'web') generate(['add', 'view', 'posts.index'])
  for (const args of [
    ['posts', 'prune'],
    ['cache', 'clear'],
    ['schedule', 'list'],
    ['schedule', 'tick'],
    ['app', 'config', 'app'],
    ['app', 'logs'],
    ['jobs', 'pause'],
    ['jobs', 'resume'],
    ['jobs', 'restart'],
    ['hello', 'Ada'],
    ['help', 'db', 'migrate'],
    ['mail', 'try', 'you@example.com'],
  ])
    generate(args)
  for (const file of [
    'src/controllers/post-controller.ts',
    'src/middleware/ensure-admin.ts',
    'src/models/post.ts',
    'src/database/seeders/post-seeder.ts',
    'src/jobs/publish-post.ts',
    'src/controllers/admin/report-controller.ts',
    'src/database/factories/blog-entry-factory.ts',
    'src/commands/posts-prune-command.ts',
  ]) {
    step(`${app}: generated ${file}`)
    if (!existsSync(`${cwd}/${file}`)) failures.push(`${app}: ${file} was not generated`)
  }
  run(`${app}: typecheck the generated code`, 'pnpm', ['run', 'typecheck'], { cwd })
  // A database that another tool already uses has its own `migrations` table. Plinth must say so
  // plainly and change nothing; then DB_MIGRATIONS_TABLE lets the two share the database.
  if (name === 'web') sharedDatabaseScenario(app, cwd)
  run(`${app}: plinth db migrate`, 'pnpm', ['exec', 'plinth', 'db', 'migrate'], { cwd })
  run(
    `${app}: plinth db redo --seed`,
    'pnpm',
    ['exec', 'plinth', 'db', 'redo', '--seed', '--force'],
    { cwd },
  )
  run(`${app}: plinth db seed`, 'pnpm', ['exec', 'plinth', 'db', 'seed'], { cwd })
  run(
    `${app}: plinth db seed --class=PostSeeder`,
    'pnpm',
    ['exec', 'plinth', 'db', 'seed', '--class=PostSeeder'],
    { cwd },
  )
  mailAndCacheScenario(app, cwd)
  queueScenario(app, cwd, 'database')
  if (process.env.E2E_REDIS === '1') queueScenario(app, cwd, 'redis')
  for (const args of [
    ['db', 'tables'],
    ['db', 'query', 'select count(*) as total from migrations'],
    ['app', 'clean'],
    ['db', 'describe', 'users'],
    ['db', 'status'],
    ['db', 'rebuild', '--seed', '--force'],
  ])
    run(`${app}: plinth ${args.join(' ')}`, 'pnpm', ['exec', 'plinth', ...args], { cwd })
  run(`${app}: plinth app routes`, 'pnpm', ['exec', 'plinth', 'app', 'routes'], { cwd })
  // The example console test loads every command, so this one proves they can use the rest of the app.
  writeFileSync(
    `${cwd}/src/commands/users-count-command.ts`,
    `import { Command } from '@plinthjs/console'

import { db } from '../support/container.js'

export class UsersCountCommand extends Command {
  static override signature = 'users count'

  override async handle(): Promise<number> {
    this.info(String(await db().table('users').count()))
    return 0
  }
}
`,
  )
  run(`${app}: plinth users count`, 'pnpm', ['exec', 'plinth', 'users', 'count'], { cwd })
  run(`${app}: test`, 'pnpm', ['test'], { cwd })
  run(`${app}: build`, 'pnpm', ['run', 'build'], { cwd })
  if (SPA.has(name)) run(`${app}: frontend build`, 'pnpm', ['run', 'frontend:build'], { cwd })
  if (name !== 'web' && process.env.SKIP_BOOT !== '1') {
    step(`${app}: accounts`)
    for (const problem of await accountApiScenario(cwd, port + 10, name === 'api')) {
      failures.push(`${app}: accounts: ${problem}`)
    }
    if (SPA.has(name) && process.env.E2E_BROWSER === '1') {
      step(`${app}: account pages in a browser`)
      for (const problem of await browserScenario(cwd, port + 20)) {
        failures.push(`${app}: browser: ${problem}`)
      }
    }
  }
  if (name === 'web' && process.env.SKIP_BOOT !== '1') {
    step(`${app}: accounts`)
    for (const problem of await accountScenario(cwd, port + 10)) {
      failures.push(`${app}: accounts: ${problem}`)
    }
    const queues = ['database', ...(process.env.E2E_REDIS === '1' ? ['redis'] : [])]
    for (const connection of queues) {
      step(`${app}: jobs page on the ${connection} queue`)
      const env = { QUEUE_CONNECTION: connection }
      run(`${app}: plinth db rebuild`, 'pnpm', ['exec', 'plinth', 'db', 'rebuild', '--force'], {
        cwd,
      })
      for (const problem of await jobsPageScenario(cwd, port + 11, env)) {
        failures.push(`${app}: ${connection}: ${problem}`)
      }
    }
  }
  if (['web', 'api'].includes(name) && process.env.SKIP_BOOT !== '1') {
    if (process.env.E2E_MYSQL === '1') await serverScenario('mysql', name, app, cwd, port + 20)
    if (process.env.E2E_POSTGRES === '1') await serverScenario('pgsql', name, app, cwd, port + 30)
  }
  if (process.env.SKIP_BOOT !== '1') await boot(app, port, name === 'api' ? undefined : '/')
  if (process.env.SKIP_BOOT !== '1') await devScenario(app, cwd, port, name)
}

/** Database servers the generated apps are checked on, and how to make a database on each. */
const SERVERS = {
  mysql: {
    port: 3306,
    user: 'root',
    password: '',
    async admin(load, settings) {
      const connection = await load('mysql2/promise').createConnection(settings)
      return { run: (sql) => connection.query(sql), end: () => connection.end() }
    },
  },
  pgsql: {
    port: Number(process.env.E2E_POSTGRES_PORT ?? 5432),
    user: 'postgres',
    password: 'postgres',
    async admin(load, settings) {
      const client = new (load('pg').Client)(settings)
      await client.connect()
      return { run: (sql) => client.query(sql), end: () => client.end() }
    },
  },
}

/** The migrations, transactions and account pages on a real database server. */
async function serverScenario(engine, name, app, cwd, port) {
  const { admin: connect, ...login } = SERVERS[engine]
  const settings = { host: '127.0.0.1', ...login }
  const database = `plinth_e2e_${process.pid}`
  const env = {
    DB_CONNECTION: engine,
    DB_HOST: settings.host,
    DB_PORT: String(settings.port),
    DB_DATABASE: database,
    DB_USERNAME: settings.user,
    DB_PASSWORD: settings.password,
  }
  const load = createRequire(new URL(`../${cwd}/package.json`, import.meta.url))
  const admin = await connect(load, settings)
  await admin.run(`create database ${database}`)
  try {
    const options = { cwd, env: { ...process.env, ...env } }
    for (const args of [
      ['db', 'migrate', '--seed'],
      ['db', 'redo', '--seed', '--force'],
      ['db', 'rebuild', '--seed', '--force'],
      ['db', 'tables'],
      ['db', 'describe', 'users'],
      ['db', 'status'],
      ['app', 'clean'],
    ])
      run(
        `${app}: ${engine}: plinth ${args.join(' ')}`,
        'pnpm',
        ['exec', 'plinth', ...args],
        options,
      )
    const file = `${cwd}/transactions-check.ts`
    writeFileSync(file, transactionsCheck)
    run(
      `${app}: ${engine}: transactions and dates`,
      'node',
      ['--import', 'tsx', 'transactions-check.ts'],
      { ...options, env: { ...options.env, TZ: 'Asia/Kathmandu' } },
    )
    rmSync(file)
    if (name === 'web') {
      queueScenario(app, cwd, 'database', env)
      cacheAndSessionScenario(app, cwd, engine, env)
    }
    step(`${app}: ${engine}: accounts`)
    const stored = { ...env, SESSION_DRIVER: 'database', CACHE_STORE: 'database' }
    const scenario =
      name === 'web'
        ? accountScenario(cwd, port, stored)
        : accountApiScenario(cwd, port, true, stored)
    for (const problem of await scenario) {
      failures.push(`${app}: ${engine}: accounts: ${problem}`)
    }
    if (name === 'web') {
      step(`${app}: ${engine}: jobs page`)
      for (const problem of await jobsPageScenario(cwd, port + 1, {
        ...stored,
        QUEUE_CONNECTION: 'database',
      })) {
        failures.push(`${app}: ${engine}: ${problem}`)
      }
    }
  } finally {
    await admin.run(`drop database ${database}`)
    await admin.end()
  }
}

/** The database cache store: values, counters, locks and expiry. */
function cacheAndSessionScenario(app, cwd, engine, env) {
  const file = `${cwd}/cache-check.ts`
  writeFileSync(
    file,
    `import { createApplication } from './src/bootstrap/app.js'
import { CACHE } from './src/providers/cache-service-provider.js'
import { closeDatabase } from './src/providers/app-service-provider.js'
import type { CacheManager } from '@plinthjs/cache'

const cache = (await createApplication({ runningInConsole: true })).make<CacheManager>(CACHE).store('database')
const seen = {
  put: [await cache.put('a', { n: 1 }, 60), await cache.get('a')],
  add: [await cache.add('b', 1, 60), await cache.add('b', 2, 60)],
  count: [await cache.increment('hits'), await cache.increment('hits', 4)],
  gone: [await cache.forget('a'), await cache.get('a')],
}
const wanted = { put: [true, { n: 1 }], add: [true, false], count: [1, 5], gone: [true, null] }
await closeDatabase()
if (JSON.stringify(seen) !== JSON.stringify(wanted)) throw new Error(JSON.stringify(seen))
console.log('The cache table works.')
`,
  )
  run(`${app}: ${engine}: cache`, 'node', ['--import', 'tsx', 'cache-check.ts'], {
    cwd,
    env: { ...process.env, ...env },
  })
  rmSync(file)
}

/** Runs inside the app: many transactions at once, half of which fail. */
const transactionsCheck = `
import { setTimeout as pause } from 'node:timers/promises'
import { createApplication } from './src/bootstrap/app.js'
import { DB } from './src/providers/app-service-provider.js'
import type { Connection } from '@plinthjs/database'

setTimeout(() => {
  throw new Error('The transactions did not finish.')
}, 20_000).unref()

const db = (await createApplication()).make<Connection>(DB)
await db.statement('create table tx_check (id int)')
await Promise.allSettled(
  Array.from({ length: 40 }, async (_, id) => {
    await pause(id % 7)
    await db.transaction(async (tx) => {
      await tx.table('tx_check').insert({ id })
      await pause(id % 5)
      await tx.table('tx_check').insert({ id: id + 100 })
      if (id % 2 === 1) throw new Error('undo')
    })
  }),
)
const kept = (await db.select('select id from tx_check')).map((row) => Number(row['id']))
await db.statement('drop table tx_check')
const saved = '2026-01-02T03:04:05.000Z'
await db.table('users').where('id', 1).update({ email_verified_at: saved })
const read = (await db.table('users').where('id', 1).first())?.['email_verified_at']
if (new Date(read as string | Date).toISOString() !== saved) throw new Error('Date changed: ' + String(read))
await db.statement('create table day_check (day date)')
await db.table('day_check').insert({ day: '2026-05-06' })
const day = (await db.table('day_check').first())?.['day']
if (new Date(day as string | Date).toISOString().slice(0, 10) !== '2026-05-06') throw new Error('Day changed: ' + String(day))
await db.statement('drop table day_check')
await db.close()
if (kept.length !== 40 || kept.some((id) => id % 2 === 1)) throw new Error('Kept: ' + kept.join(' '))
console.log('40 transactions, 20 rolled back: only the others were kept.')
`

/** Check one app in a process of its own, printing its output in one piece when it is done. */
function checkInOwnProcess(name) {
  return new Promise((resolve) => {
    const child = spawn('node', [fileURLToPath(import.meta.url), name], {
      env: { ...process.env, E2E_CHECK_ONLY: '1', KEEP: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.once('close', (code) => {
      console.log(output)
      if (code !== 0) failures.push(`${name} (see its output above)`)
      resolve()
    })
  })
}

if (checking) {
  for (const name of names) await checkApp(name, 3901 + Object.keys(STACKS).indexOf(name))
} else {
  for (const name of names) rmSync(`apps/e2e-${name}`, { recursive: true, force: true })

  for (const name of names) {
    run(
      `scaffold ${name}`,
      'node',
      [scaffolder, `e2e-${name}`, ...STACKS[name], '--link', '--no-git', '--no-install'],
      { cwd: 'apps' },
    )
  }

  run('install', 'pnpm', ['install', '--no-frozen-lockfile'])
  // The apps share nothing once installed, so check them side by side.
  await Promise.all(names.map((name) => checkInOwnProcess(name)))
}

if (process.env.KEEP !== '1') {
  for (const name of names) rmSync(`apps/e2e-${name}`, { recursive: true, force: true })
  // Put the lockfile back and realign node_modules with it.
  if (lockfile !== undefined) writeFileSync('pnpm-lock.yaml', lockfile)
  spawnSync('pnpm', ['install', '--frozen-lockfile', '--silent'], { stdio: 'ignore' })
}

if (failures.length > 0) {
  console.error(`\nFailed steps (${failures.length}):\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log('\nScaffold end-to-end check passed.')

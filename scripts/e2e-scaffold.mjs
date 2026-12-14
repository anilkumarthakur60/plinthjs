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
 *   SKIP_BOOT=1 node scripts/e2e-scaffold.mjs     skip the step that starts the server
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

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
  const child = spawn('node', ['--import', 'tsx', 'src/server.ts'], {
    cwd: `apps/${app}`,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'inherit', 'inherit'],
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
  // The web starter renders its welcome page from a view file: prove the loader finds it.
  let pageOk = true
  if (page !== undefined && status === 200) {
    const response = await fetch(`http://127.0.0.1:${port}${page}`)
    const body = await response.text()
    pageOk = response.status === 200 && body.toLowerCase().includes('<html')
    console.log(`GET ${page} -> ${response.status}${pageOk ? '' : ' (not rendered HTML)'}`)
  }
  child.kill('SIGTERM')
  await new Promise((resolve) => child.once('close', resolve))
  if (status === 200 && pageOk) {
    console.log(`GET /up -> ${status}`)
    return
  }
  console.error(`GET /up -> ${status === 0 ? 'no response' : status}`)
  failures.push(`${app}: boot`)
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
  const refused = plinthQuietly(cwd, ['migrate'])
  if (refused.code === 0 || !refused.output.includes('not created by Plinth')) {
    failures.push(`${app}: migrate should refuse a migrations table it did not create`)
    console.error(refused.output)
  } else {
    console.log('refused with a clear message')
  }
  const shared = { DB_MIGRATIONS_TABLE: 'plinth_migrations' }
  for (const args of [['migrate'], ['migrate:refresh', '--seed'], ['migrate:status']]) {
    const result = plinthQuietly(cwd, args, shared)
    if (result.code !== 0) {
      failures.push(`${app}: plinth ${args.join(' ')} with DB_MIGRATIONS_TABLE failed`)
      console.error(result.output)
    }
  }
  rmSync(database, { force: true })
}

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

import { Mailable } from '@plinthjs/mail'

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
    run(`${app}: mail and cache wiring`, 'pnpm', ['exec', 'tsx', 'wiring-check.ts'], { cwd })
  } finally {
    rmSync(script, { force: true })
  }
}

let port = 3900
for (const name of names) {
  const app = `e2e-${name}`
  if (!existsSync(`apps/${app}`)) continue
  const cwd = `apps/${app}`
  run(`${app}: typecheck`, 'pnpm', ['exec', 'tsc', '--noEmit'], { cwd })
  // The generators write into the new folders and import from their neighbours: compile the result.
  const generate = (args) =>
    run(`${app}: plinth ${args.join(' ')}`, 'pnpm', ['exec', 'plinth', ...args], { cwd })
  generate(['make:controller', 'PostController', '--resource'])
  generate(['make:middleware', 'EnsureAdmin'])
  generate(['make:model', 'Post'])
  generate(['make:seeder', 'PostSeeder'])
  for (const file of [
    'src/controllers/post-controller.ts',
    'src/middleware/ensure-admin.ts',
    'src/models/post.ts',
    'src/database/seeders/post-seeder.ts',
  ]) {
    step(`${app}: generated ${file}`)
    if (!existsSync(`${cwd}/${file}`)) failures.push(`${app}: ${file} was not generated`)
  }
  run(`${app}: typecheck the generated code`, 'pnpm', ['exec', 'tsc', '--noEmit'], { cwd })
  // A database that another tool already uses has its own `migrations` table. Plinth must say so
  // plainly and change nothing; then DB_MIGRATIONS_TABLE lets the two share the database.
  if (name === 'web') sharedDatabaseScenario(app, cwd)
  run(`${app}: plinth migrate`, 'pnpm', ['exec', 'plinth', 'migrate'], { cwd })
  run(
    `${app}: plinth migrate:refresh --seed`,
    'pnpm',
    ['exec', 'plinth', 'migrate:refresh', '--seed'],
    { cwd },
  )
  run(`${app}: plinth db:seed`, 'pnpm', ['exec', 'plinth', 'db:seed'], { cwd })
  run(
    `${app}: plinth db:seed --class=PostSeeder`,
    'pnpm',
    ['exec', 'plinth', 'db:seed', '--class=PostSeeder'],
    { cwd },
  )
  mailAndCacheScenario(app, cwd)
  run(`${app}: plinth route:list`, 'pnpm', ['exec', 'plinth', 'route:list'], { cwd })
  run(`${app}: test`, 'pnpm', ['test'], { cwd })
  run(`${app}: build`, 'pnpm', ['run', 'build'], { cwd })
  if (SPA.has(name)) run(`${app}: frontend build`, 'pnpm', ['run', 'frontend:build'], { cwd })
  if (process.env.SKIP_BOOT !== '1') await boot(app, (port += 1), name === 'web' ? '/' : undefined)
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

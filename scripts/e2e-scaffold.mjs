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

async function boot(app, port) {
  step(`${app}: boot and request /up`)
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
  child.kill('SIGTERM')
  await new Promise((resolve) => child.once('close', resolve))
  if (status === 200) {
    console.log(`GET /up -> ${status}`)
    return
  }
  console.error(`GET /up -> ${status === 0 ? 'no response' : status}`)
  failures.push(`${app}: boot`)
}

const scaffolder = fileURLToPath(new URL('../create-plinthjs-app/dist/index.js', import.meta.url))
mkdirSync('apps', { recursive: true })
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
  run(`${app}: plinth migrate`, 'pnpm', ['exec', 'plinth', 'migrate'], { cwd })
  run(`${app}: plinth db:seed`, 'pnpm', ['exec', 'plinth', 'db:seed'], { cwd })
  run(
    `${app}: plinth db:seed --class=PostSeeder`,
    'pnpm',
    ['exec', 'plinth', 'db:seed', '--class=PostSeeder'],
    { cwd },
  )
  run(`${app}: plinth route:list`, 'pnpm', ['exec', 'plinth', 'route:list'], { cwd })
  run(`${app}: test`, 'pnpm', ['test'], { cwd })
  run(`${app}: build`, 'pnpm', ['run', 'build'], { cwd })
  if (SPA.has(name)) run(`${app}: frontend build`, 'pnpm', ['run', 'frontend:build'], { cwd })
  if (process.env.SKIP_BOOT !== '1') await boot(app, (port += 1))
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

/**
 * The benchmark driver: boots each contender in a child process, warms it up, runs autocannon
 * against every scenario, and prints a req/s comparison table. Servers run sequentially so they
 * never compete for cores.
 *
 *   pnpm --filter @plinthjs/benchmarks bench            # all servers
 *   pnpm --filter @plinthjs/benchmarks bench plinth      # one server
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

import autocannon from 'autocannon'

import { PORTS } from './servers/shared.js'

import type { ServerName } from './servers/shared.js'

interface Scenario {
  name: string
  method?: 'GET' | 'POST'
  path: string
  body?: string
  headers?: Record<string, string>
}

const SCENARIOS: Scenario[] = [
  { name: 'hello', path: '/hello' },
  { name: 'params(50 routes)', path: '/r25/12345' },
  { name: 'middleware(5)', path: '/mw' },
  {
    name: 'post-echo',
    method: 'POST',
    path: '/echo',
    body: JSON.stringify({ name: 'plinth', n: 42 }),
    headers: { 'content-type': 'application/json' },
  },
]

const DURATION = Number(process.env['BENCH_DURATION'] ?? 8)
const CONNECTIONS = Number(process.env['BENCH_CONNECTIONS'] ?? 100)

async function waitForReady(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${String(port)}/hello`)
      return
    } catch {
      await sleep(150)
    }
  }
  throw new Error(`server on :${String(port)} never became ready`)
}

async function bench(server: ServerName): Promise<Record<string, number>> {
  const port = PORTS[server]
  // Spawn the tsx CLI directly (an `npx` wrapper would be the killed process, orphaning the
  // actual server) in its own process group so kill(-pid) reliably tears the whole tree down.
  const tsxCli = new URL(
    'node_modules/tsx/dist/cli.mjs',
    `${import.meta.url.slice(0, import.meta.url.lastIndexOf('/'))}/`,
  ).pathname
  const child = spawn(process.execPath, [tsxCli, `servers/${server}.ts`], {
    cwd: import.meta.dirname,
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: true,
  })
  child.stderr?.on('data', (chunk: Buffer) =>
    process.stderr.write(`[${server}] ${chunk.toString()}`),
  )
  try {
    await waitForReady(port)
    // Warm-up pass so JIT tiers settle before the measured run.
    await autocannon({
      url: `http://127.0.0.1:${String(port)}/hello`,
      duration: 2,
      connections: 16,
    })

    const results: Record<string, number> = {}
    for (const scenario of SCENARIOS) {
      const result = await autocannon({
        url: `http://127.0.0.1:${String(port)}${scenario.path}`,
        method: scenario.method ?? 'GET',
        duration: DURATION,
        connections: CONNECTIONS,
        ...(scenario.body === undefined ? {} : { body: scenario.body }),
        ...(scenario.headers === undefined ? {} : { headers: scenario.headers }),
      })
      const errors = result.errors + result.timeouts + (result.non2xx ?? 0)
      if (errors > 0) {
        console.error(`  !! ${server}/${scenario.name}: ${String(errors)} errors/non-2xx`)
      }
      results[scenario.name] = Math.round(result.requests.average)
      console.log(
        `  ${server.padEnd(8)} ${scenario.name.padEnd(18)} ${String(Math.round(result.requests.average)).padStart(8)} req/s  p99 ${String(result.latency.p99)}ms`,
      )
    }
    return results
  } finally {
    if (child.pid !== undefined) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
    await once(child, 'exit').catch(() => undefined)
  }
}

const only = process.argv[2] as ServerName | undefined
const servers: ServerName[] = only ? [only] : ['plinth', 'fastify', 'express']

const all: Record<string, Record<string, number>> = {}
for (const server of servers) {
  console.log(`\n── ${server} ──`)
  all[server] = await bench(server)
}

if (servers.length > 1) {
  console.log('\n=== req/s comparison ===')
  const names = SCENARIOS.map((s) => s.name)
  console.log(['scenario'.padEnd(20), ...servers.map((s) => s.padStart(10))].join(''))
  for (const name of names) {
    console.log(
      [name.padEnd(20), ...servers.map((s) => String(all[s]?.[name] ?? '-').padStart(10))].join(''),
    )
  }
}

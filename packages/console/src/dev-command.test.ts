import { setTimeout as sleep } from 'node:timers/promises'

import { describe, expect, it, vi } from 'vitest'

import { devCommand } from './dev-command'
import { Kernel } from './kernel'
import { BufferedOutput } from './output'

import type { DevProcesses } from './dev-command'

/** Run `app dev` with `processes`. `stop` ends it like Ctrl+C. */
function start(
  processes: DevProcesses,
  ...options: string[]
): { done: Promise<number>; printed: () => string; stop: () => void } {
  const out = new BufferedOutput()
  const controller = new AbortController()
  let text = ''
  const write = (part: string): void => {
    text += part
  }
  const kernel = new Kernel().register(
    devCommand(() => processes, { write, signal: controller.signal }),
  )
  return {
    done: kernel.run(['app', 'dev', ...options], out),
    printed: () => text + out.lines.join('\n'),
    stop: () => {
      controller.abort()
    },
  }
}

/** A command that prints `text` and its process id, then waits. */
const waits = (text: string): string =>
  `node -e "console.log('${text} ' + process.pid); setInterval(() => {}, 1000)"`

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('app dev', () => {
  it('runs everything, labels the lines and stops it all', async () => {
    const dev = start({ server: waits('listening'), jobs: waits('working'), vite: null })
    await vi.waitFor(
      () => {
        expect(dev.printed()).toMatch(/^server \| listening \d+$/m)
        expect(dev.printed()).toMatch(/^jobs {3}\| working \d+$/m)
      },
      { timeout: 4000 },
    )
    const pids = [...dev.printed().matchAll(/(?:listening|working) (\d+)/g)].map((m) =>
      Number(m[1]),
    )
    dev.stop()
    expect(await dev.done).toBe(0)
    await sleep(50)
    expect(pids.map((pid) => isRunning(pid))).toEqual([false, false])
    expect(dev.printed()).not.toContain('vite')
  })

  it('stops the others when one ends, and passes on its exit code', async () => {
    const dev = start({ server: 'node -e "process.exit(3)"', jobs: waits('working') })
    expect(await dev.done).toBe(3)
    expect(dev.printed()).toContain('server | stopped (exit code 3)')
  })

  it('starts only what is asked for, without a label for one', async () => {
    const processes = { server: 'echo serving', jobs: 'echo working' }
    const only = start(processes, '--only=jobs')
    await only.done
    expect(only.printed()).toMatch(/^working$/m)
    expect(only.printed()).not.toContain('serving')
    const without = start(processes, '--without=jobs')
    await without.done
    expect(without.printed()).not.toContain('working')
  })

  it('refuses an unknown name, and nothing at all', async () => {
    const unknown = start({ server: 'echo a' }, '--only=nope')
    expect(await unknown.done).toBe(1)
    expect(unknown.printed()).toContain('There is no process [nope]. Choose from server.')
    const nothing = start({ server: null })
    expect(await nothing.done).toBe(1)
    expect(nothing.printed()).toContain('There is nothing to start.')
  })
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { BufferedOutput, Kernel } from '@plinthjs/console'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { httpCommands } from './commands'
import { HttpKernel } from './kernel'
import { maintenanceMode } from './maintenance'
import { Request } from './request'
import { Response } from './response'
import { Router } from './router'

const original = process.cwd()
let root: string
let out: BufferedOutput
let router: Router
let commands: Kernel

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'plinth-http-'))
  process.chdir(root)
  out = new BufferedOutput()
  router = new Router()
  router.get('/up', () => Response.text('OK'))
  router.get('/posts', () => Response.text('posts')).name('posts.index')
  router.post('/posts', () => Response.text('stored'))
  commands = new Kernel().registerAll(httpCommands(() => router))
})

afterEach(() => {
  process.chdir(original)
  rmSync(root, { recursive: true, force: true })
})

describe('down and up', () => {
  it('answers 503 while down, except for the excluded paths', async () => {
    const kernel = new HttpKernel(router, { middleware: [maintenanceMode({ except: ['up'] })] })
    const get = (url: string): Promise<Response> =>
      kernel.handle(new Request({ method: 'GET', url }))
    const status = async (url: string): Promise<number> => {
      const response = await get(url)
      return response.status
    }

    expect(await status('/posts')).toBe(200)
    expect(await commands.run(['app', 'pause', '--retry=30'], out)).toBe(0)
    const down = await get('/posts')
    expect(down.status).toBe(503)
    expect(down.headers).toMatchObject({ 'Retry-After': '30' })
    expect(await status('/up')).toBe(200)

    await commands.run(['app', 'resume'], out)
    expect(await status('/posts')).toBe(200)
  })

  it('refuses a --retry that is not a number', async () => {
    expect(await commands.run(['app', 'pause', '--retry=soon'], out)).toBe(1)
  })
})

describe('app routes', () => {
  it('filters by method and path', async () => {
    await commands.run(['app', 'routes', '--method=get', '--path=posts'], out)
    expect(out.lines.join('\n')).toContain('posts.index')
    expect(out.lines.join('\n')).not.toMatch(/POST|\/up/)
  })
})

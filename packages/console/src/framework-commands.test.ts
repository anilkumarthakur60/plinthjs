import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { appCommands } from './app-commands'
import { Command } from './command'
import { InMemoryFilesystem } from './filesystem'
import { Kernel } from './kernel'
import { loadCommands } from './load-commands'
import { generatorCommands } from './make-commands'
import { BufferedOutput } from './output'

let kernel: Kernel
let files: InMemoryFilesystem
let out: BufferedOutput
const run = (...argv: string[]): Promise<number> => kernel.run(argv, out)
const printed = (): string => out.lines.join('\n')

beforeEach(() => {
  files = new InMemoryFilesystem()
  out = new BufferedOutput()
  kernel = new Kernel({ files }).registerAll(generatorCommands())
})

describe('help', () => {
  class Greet extends Command {
    static override signature = 'greet {name : Who to greet} {--times=1 : How often} {--loud}'
    static override description = 'Say hello'
    override handle(): void {
      throw new Error('it broke')
    }
  }

  it.each([[['greet', '--help']], [['greet', '-h']], [['help', 'greet']]])(
    'describes a command for %j without running it',
    async (argv) => {
      kernel.register(Greet)
      expect(await run(...argv)).toBe(0)
      expect(printed()).toContain('plinth greet <name> [options]')
      expect(printed()).toMatch(/name {2}Who to greet/)
      expect(printed()).toMatch(/--times=<value> {2}How often \[default: 1\]/)
    },
  )

  it('prints a failure as one line, and the stack with --verbose', async () => {
    kernel.register(Greet)
    expect(await run('greet', 'Ada')).toBe(1)
    expect(printed()).toContain('it broke')
    expect(printed()).not.toContain('framework-commands.test')
    expect(await run('greet', 'Ada', '--verbose')).toBe(1)
    expect(printed()).toContain('framework-commands.test')
  })

  it('suggests by prefix, by last part and by typo', async () => {
    await run('make:contr')
    expect(printed()).toContain('Did you mean make:controller?')
    await run('policy')
    expect(printed()).toContain('Did you mean make:policy?')
    await run('mkae:job')
    expect(printed()).toContain('Did you mean make:job')
    out.clear()
    await run('zzzzzzzz')
    expect(printed()).not.toContain('Did you mean')
  })

  it('lists one group', async () => {
    kernel.register(Greet)
    await run('list', 'make')
    expect(printed()).toContain('make:model')
    expect(printed()).not.toContain('greet')
  })
})

describe('generatorCommands', () => {
  it('adds the suffix once and nests folders', async () => {
    await run('make:controller', 'Post')
    await run('make:controller', 'Admin/UserController')
    expect(files.get('src/controllers/post-controller.ts')).toContain('class PostController')
    const nested = files.get('src/controllers/admin/user-controller.ts')
    expect(nested).toContain('class UserController')
    expect(nested).toContain("from '../controller.js'")
  })

  it('make:model --all creates its companions', async () => {
    const made: string[][] = []
    for (const name of ['make:migration', 'make:seeder']) {
      kernel.register(
        class extends Command {
          static override signature = `${name} {name}`
          override handle(): void {
            made.push([name, String(this.argument('name'))])
          }
        },
      )
    }
    expect(await run('make:model', 'BlogPost', '--all')).toBe(0)
    expect(files.get('src/models/blog-post.ts')).toContain("BLOG_POST_TABLE = 'blog_posts'")
    expect(files.get('src/controllers/blog-post-controller.ts')).toContain('destroy(')
    expect(files.get('src/database/factories/blog-post-factory.ts')).toContain('blogPostFactory')
    expect(made).toEqual([
      ['make:migration', 'create_blog_posts_table'],
      ['make:seeder', 'BlogPostSeeder'],
    ])
  })

  it('places tests, views and commands', async () => {
    await run('make:test', 'Posts', '--unit')
    await run('make:view', 'posts.index')
    await run('make:command', 'PostsPrune')
    expect(files.exists('tests/unit/posts.test.ts')).toBe(true)
    expect(files.exists('src/resources/views/posts/index.html')).toBe(true)
    expect(files.get('src/commands/posts-prune-command.ts')).toContain("signature = 'posts:prune'")
  })

  it('leaves no placeholder behind and refuses names that leave the folder', async () => {
    for (const { name } of kernel.registrations()) {
      if (!name.startsWith('make:')) continue
      await run(name, 'Sample')
    }
    expect(files.paths()).toHaveLength(15)
    for (const file of files.paths()) expect(files.get(file)).not.toMatch(/\{\{/)
    expect(await run('make:job', '../../etc')).toBe(1)
    expect(printed()).toContain('is not a usable name')
  })
})

describe('commands that use the working folder', () => {
  const original = process.cwd()
  let root: string

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'plinth-console-'))
    process.chdir(root)
  })
  afterEach(() => {
    process.chdir(original)
    rmSync(root, { recursive: true, force: true })
  })

  it('key:generate replaces the key in .env', async () => {
    kernel.registerAll(appCommands(() => ({ all: () => ({}), get: () => null })))
    expect(await run('key:generate')).toBe(1)
    writeFileSync('.env', 'A=1\nAPP_KEY=\nB=2\n')
    expect(await run('key:generate')).toBe(0)
    expect(readFileSync('.env', 'utf8')).toMatch(/^A=1\nAPP_KEY=base64:.{44}\nB=2\n$/)
  })

  it('config:show hides secrets', async () => {
    const config = {
      app: { name: 'Blog', key: 'k3y', previousKeys: ['k3y-old'] },
      mail: { password: 'hunter2', port: 25 },
      redis: { url: 'redis://me:hunter2@cache:6379' },
    }
    kernel.registerAll(appCommands(() => ({ all: () => config, get: () => null })))
    await run('config:show')
    expect(printed()).toContain("'Blog'")
    expect(printed()).toContain('25')
    expect(printed()).toContain('redis://me:(hidden)@cache:6379')
    expect(printed()).not.toMatch(/k3y|hunter2/)
    expect(await run('config:show', 'nope')).toBe(1)
  })

  it('loadCommands finds command classes and accepts a missing folder', async () => {
    expect(await loadCommands('commands')).toEqual([])
    mkdirSync('commands')
    writeFileSync('commands/helper.js', 'export const helper = () => 1\n')
    expect(await loadCommands('commands')).toEqual([])
  })
})

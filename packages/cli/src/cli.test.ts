import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CLI_VERSION, resolveLaunch, runCli } from './cli.js'
import { declaredPlinthPackages, findProject } from './project.js'
import { chooseRunner } from './runner.js'

import type { CliContext, Spawner } from './cli.js'

interface Call {
  command: string
  args: readonly string[]
  cwd: string
}

function makeContext(
  cwd: string,
  exitCode = 0,
): { context: CliContext; out: string[]; err: string[]; calls: Call[] } {
  const out: string[] = []
  const err: string[] = []
  const calls: Call[] = []
  const spawner: Spawner = {
    run(command, args, runCwd) {
      calls.push({ command, args, cwd: runCwd })
      return Promise.resolve(exitCode)
    },
  }
  return {
    context: {
      cwd,
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      spawner,
      nodeVersion: 'v24.0.0',
      nodePath: '/usr/bin/node',
      hasTsx: () => false,
    },
    out,
    err,
    calls,
  }
}

let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'plinth-cli-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function makeProject(entry = 'src/console.ts'): string {
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'blog',
      dependencies: { '@plinthjs/core': '^0.1.1' },
      devDependencies: { '@plinthjs/cli': '^0.1.1' },
    }),
  )
  const file = path.join(root, entry)
  mkdirSync(path.join(file, '..'), { recursive: true })
  writeFileSync(file, '')
  return file
}

describe('findProject', () => {
  it('finds the project from its root and from a nested folder', () => {
    const entry = makeProject()
    const nested = path.join(root, 'src', 'app', 'Http')
    mkdirSync(nested, { recursive: true })
    expect(findProject(root)).toEqual({ root, entry })
    expect(findProject(nested)).toEqual({ root, entry })
  })

  it('needs both a package.json and a console entry', () => {
    mkdirSync(path.join(root, 'src'))
    writeFileSync(path.join(root, 'src', 'console.ts'), '')
    expect(findProject(root)).toBeNull()
  })

  it('returns null outside any project', () => {
    expect(findProject(root)).toBeNull()
  })

  it('accepts a plain JavaScript entry', () => {
    const entry = makeProject('src/console.js')
    expect(findProject(root)?.entry).toBe(entry)
  })
})

describe('declaredPlinthPackages', () => {
  it('lists dependencies and devDependencies in the plinth scope only', () => {
    makeProject()
    expect(declaredPlinthPackages(root)).toEqual({
      '@plinthjs/core': '^0.1.1',
      '@plinthjs/cli': '^0.1.1',
    })
  })
})

describe('chooseRunner', () => {
  it('runs JavaScript entries directly', () => {
    expect(chooseRunner(root, '/app/src/console.js', false)).toEqual({
      kind: 'node',
      args: ['/app/src/console.js'],
    })
  })

  it('uses tsx for TypeScript entries when it is available', () => {
    expect(chooseRunner(root, '/app/src/console.ts', true)).toEqual({
      kind: 'tsx',
      args: ['--import', 'tsx', '/app/src/console.ts'],
    })
  })

  it('reports a missing tsx for TypeScript entries', () => {
    expect(chooseRunner(root, '/app/src/console.ts', false)).toEqual({ kind: 'missing-tsx' })
  })
})

describe('runCli', () => {
  it('prints the version', async () => {
    const { context, out } = makeContext(root)
    expect(await runCli(['--version'], context)).toBe(0)
    expect(out).toEqual([`plinth ${CLI_VERSION}`])
  })

  it('prints help outside a project, for help and --help', async () => {
    for (const args of [[], ['help'], ['--help'], ['-h']]) {
      const { context, out } = makeContext(root)
      expect(await runCli(args, context)).toBe(0)
      expect(out.join('\n')).toContain('Usage:')
      expect(out.join('\n')).toContain('new [name]')
    }
  })

  it('lists the application commands when run bare inside a project', async () => {
    makeProject('src/console.js')
    const { context, calls } = makeContext(root)
    await runCli([], context)
    expect(calls).toEqual([
      { command: '/usr/bin/node', args: [path.join(root, 'src/console.js'), 'list'], cwd: root },
    ])
  })

  it('hands every other command to the application console in the project root', async () => {
    makeProject('src/console.js')
    const nested = path.join(root, 'src')
    const { context, calls } = makeContext(nested, 3)
    const code = await runCli(['migrate', '--seed'], context)
    expect(code).toBe(3)
    expect(calls).toEqual([
      {
        command: '/usr/bin/node',
        args: [path.join(root, 'src/console.js'), 'migrate', '--seed'],
        cwd: root,
      },
    ])
  })

  it('fails with a hint when there is no project', async () => {
    const { context, err, calls } = makeContext(root)
    expect(await runCli(['migrate'], context)).toBe(1)
    expect(err.join('\n')).toContain('no Plinth project found')
    expect(err.join('\n')).toContain('plinth new')
    expect(calls).toEqual([])
  })

  it('fails with an install hint when a TypeScript entry has no tsx', async () => {
    makeProject()
    const { context, err, calls } = makeContext(root)
    expect(await runCli(['migrate'], context)).toBe(1)
    expect(err.join('\n')).toContain('"tsx" is not installed')
    expect(calls).toEqual([])
  })

  it('delegates "new" to create-plinthjs-app with the remaining arguments', async () => {
    const { context, calls } = makeContext(root)
    await runCli(['new', 'blog', '--api'], context)
    expect(calls).toEqual([
      {
        command: 'npm',
        args: ['exec', '--yes', '--', 'create-plinthjs-app@latest', 'blog', '--api'],
        cwd: root,
      },
    ])
  })

  it('reports project details with "about"', async () => {
    makeProject()
    const { context, out } = makeContext(root)
    expect(await runCli(['about'], context)).toBe(0)
    const text = out.join('\n')
    expect(text).toContain(`Plinth CLI   ${CLI_VERSION}`)
    expect(text).toContain('Project      blog')
    expect(text).toContain(`Root         ${root}`)
    expect(text).toContain('@plinthjs/cli  ^0.1.1')
    expect(text).toContain('@plinthjs/core  ^0.1.1')
  })

  it('says so when "about" runs outside a project', async () => {
    const { context, out } = makeContext(root)
    await runCli(['about'], context)
    expect(out.join('\n')).toContain('none found')
  })
})

describe('resolveLaunch', () => {
  it('starts npm through its .cmd shim and a shell on Windows', () => {
    expect(resolveLaunch('npm', 'win32')).toEqual({ command: 'npm.cmd', shell: true })
  })

  it('starts npm directly on macOS and Linux', () => {
    expect(resolveLaunch('npm', 'darwin')).toEqual({ command: 'npm', shell: false })
    expect(resolveLaunch('npm', 'linux')).toEqual({ command: 'npm', shell: false })
  })

  it('always starts node directly, even on Windows', () => {
    expect(resolveLaunch(String.raw`C:\Program Files\nodejs\node.exe`, 'win32')).toEqual({
      command: String.raw`C:\Program Files\nodejs\node.exe`,
      shell: false,
    })
  })
})

function withScripts(scripts: Record<string, string>): void {
  makeProject()
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'blog', scripts }))
}

describe('project commands', () => {
  it('dev also starts the frontend when there is one', async () => {
    withScripts({ dev: 'x', 'frontend:dev': 'y' })
    const { context, calls } = makeContext(root)
    expect(await runCli(['dev'], context)).toBe(0)
    expect(calls.map((call) => call.args.at(-1))).toEqual(['dev', 'frontend:dev'])
  })

  it('passes options on, and stops at the first failure', async () => {
    withScripts({ test: 'x', build: 'x', 'frontend:build': 'y' })
    const { context, calls } = makeContext(root, 3)
    expect(await runCli(['test', '--watch'], context)).toBe(3)
    expect(calls[0]?.args).toEqual(['run', '--silent', 'test', '--', '--watch'])
    expect(await runCli(['build'], context)).toBe(3)
    expect(calls).toHaveLength(2)
  })

  it('start asks for a build when there is none', async () => {
    withScripts({ start: 'node dist/server.js' })
    const { context, err, calls } = makeContext(root)
    expect(await runCli(['start'], context)).toBe(1)
    expect(err.join('\n')).toContain('plinth build')
    mkdirSync(path.join(root, 'dist'))
    writeFileSync(path.join(root, 'dist/server.js'), '')
    expect(await runCli(['start'], context)).toBe(0)
    expect(calls).toHaveLength(1)
  })

  it('says which script is missing', async () => {
    withScripts({})
    const { context, err } = makeContext(root)
    expect(await runCli(['start'], context)).toBe(1)
    expect(err.join('\n')).toContain('no "start" script')
  })
})

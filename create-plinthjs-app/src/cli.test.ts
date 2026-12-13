import { describe, expect, it } from 'vitest'

import { detectPackageManager, helpText, parseArgs, scaffold, VERSION } from '.'

describe('parseArgs', () => {
  it('parses a name with the --api and --no-install flags', () => {
    const args = parseArgs(['blog', '--api', '--no-install'])
    expect(args.name).toBe('blog')
    expect(args.stack).toBe('api')
    expect(args.install).toBe(false)
    // git defaults on; help/version off.
    expect(args.git).toBe(true)
    expect(args.help).toBe(false)
  })

  it('parses --stack=web and --no-git and --link', () => {
    const args = parseArgs(['shop', '--stack=web', '--no-git', '--link'])
    expect(args.stack).toBe('web')
    expect(args.git).toBe(false)
    expect(args.link).toBe(true)
    expect(args.install).toBe(true)
  })

  it('recognises --help and --version (including short forms)', () => {
    expect(parseArgs(['--help']).help).toBe(true)
    expect(parseArgs(['-h']).help).toBe(true)
    expect(parseArgs(['--version']).version).toBe(true)
    expect(parseArgs(['-v']).version).toBe(true)
  })

  it('defaults name, stack, and frontend to undefined when omitted', () => {
    const args = parseArgs([])
    expect(args.name).toBeUndefined()
    expect(args.stack).toBeUndefined()
    expect(args.frontend).toBeUndefined()
    expect(args.git).toBe(true)
    expect(args.install).toBe(true)
    expect(args.dryRun).toBe(false)
  })

  it('parses --dry-run', () => {
    expect(parseArgs(['blog', '--dry-run']).dryRun).toBe(true)
    expect(parseArgs(['blog']).dryRun).toBe(false)
  })

  it('parses frontend flags (long + shorthand) and ignores unknown values', () => {
    expect(parseArgs(['app', '--react']).frontend).toBe('react')
    expect(parseArgs(['app', '--vue']).frontend).toBe('vue')
    expect(parseArgs(['app', '--html']).frontend).toBe('html')
    expect(parseArgs(['app', '--plinth']).frontend).toBe('html')
    expect(parseArgs(['app', '--frontend=plinth']).frontend).toBe('html')
    expect(parseArgs(['app', '--frontend=react']).frontend).toBe('react')
    expect(parseArgs(['app', '--frontend=bogus']).frontend).toBeUndefined()
  })

  it('takes the first non-flag token as the name and ignores unknown flags', () => {
    const args = parseArgs(['--unknown', 'first', 'second'])
    expect(args.name).toBe('first')
    // An unrecognised --stack value leaves stack undefined.
    expect(parseArgs(['x', '--stack=bogus']).stack).toBeUndefined()
  })
})

describe('detectPackageManager', () => {
  it('detects pnpm and yarn from the user agent', () => {
    expect(detectPackageManager('pnpm/10.0.0 npm/? node/v22').name).toBe('pnpm')
    expect(detectPackageManager('yarn/4.0.0 npm/? node/v22').name).toBe('yarn')
  })

  it('defaults to npm when unknown or absent', () => {
    expect(detectPackageManager('npm/10.0.0 node/v22').name).toBe('npm')
    expect(detectPackageManager().name).toBe('npm')
    expect(detectPackageManager('').install).toBe('install')
  })
})

describe('helpText / VERSION', () => {
  it('describes the usage and every flag', () => {
    const help = helpText()
    expect(help).toContain('create-plinthjs-app')
    expect(help).toContain('--stack=<web|api>')
    expect(help).toContain('--vue')
    expect(help).toContain('--react')
    expect(help).toContain('--no-install')
    expect(help).toContain('--dry-run')
    expect(help).toContain('Examples:')
  })

  it('re-exports scaffold and a version string', () => {
    expect(typeof scaffold).toBe('function')
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

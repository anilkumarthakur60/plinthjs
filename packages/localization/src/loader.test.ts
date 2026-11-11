import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FileLoader, JSON_GROUP } from './loader'
import { Translator } from './translator'

/**
 * Build a translation tree under a fresh temp directory. Each entry's key is a relative file path
 * (e.g. `'en/auth.json'`) and the value is the object serialised into it; intermediate directories
 * are created as needed. Returns the root.
 */
function seed(files: Record<string, unknown>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'plinth-localization-'))
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, relative)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(contents), 'utf8')
  }
  return root
}

describe('FileLoader', () => {
  let roots: string[] = []

  /** Seed under a tracked root so every temp directory is cleaned up after the test. */
  function tree(files: Record<string, unknown>): string {
    const root = seed(files)
    roots.push(root)
    return root
  }

  beforeEach(() => {
    roots = []
  })

  afterEach(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true })
  })

  describe('load - grouped files', () => {
    it('reads <dir>/<locale>/<group>.json into a nested bag', () => {
      const root = tree({ 'en/auth.json': { failed: 'These credentials do not match.' } })
      const loader = new FileLoader({ directory: root })
      const bag = loader.load('en', 'auth')
      expect(bag).toEqual({ failed: 'These credentials do not match.' })
      expect(bag?.['failed']).toBe('These credentials do not match.')
    })

    it('returns undefined for a missing locale or group', () => {
      const root = tree({ 'en/auth.json': { failed: 'x' } })
      const loader = new FileLoader({ directory: root })
      expect(loader.load('fr', 'auth')).toBeUndefined()
      expect(loader.load('en', 'pagination')).toBeUndefined()
    })

    it('returns undefined when constructed without a base directory', () => {
      const loader = new FileLoader()
      expect(loader.load('en', 'auth')).toBeUndefined()
      expect(loader.load('en', 'pagination')).toBeUndefined()
    })
  })

  describe('load - JSON string-key files', () => {
    it('reads <dir>/<locale>.json under the reserved JSON group', () => {
      const root = tree({ 'fr.json': { Hello: 'Bonjour', 'Welcome, :name': 'Bienvenue, :name' } })
      const loader = new FileLoader({ directory: root })
      const bag = loader.load('fr', JSON_GROUP)
      expect(bag?.['Hello']).toBe('Bonjour')
      expect(bag?.['Welcome, :name']).toBe('Bienvenue, :name')
    })

    it('merges multiple JSON paths in registration order (later wins)', () => {
      const base = tree({ 'en.json': { Hello: 'Hello', Bye: 'Bye' } })
      const vendor = tree({ 'en.json': { Hello: 'Howdy' } })
      const loader = new FileLoader({ directory: base }).addJsonPath(vendor)
      const bag = loader.load('en', JSON_GROUP)
      expect(bag?.['Hello']).toBe('Howdy')
      expect(bag?.['Bye']).toBe('Bye')
    })
  })

  describe('addNamespace', () => {
    it('resolves a namespaced group from its registered directory', () => {
      const vendor = tree({ 'en/messages.json': { welcome: 'Welcome from the package' } })
      const loader = new FileLoader().addNamespace('package', vendor)
      const bag = loader.load('en', 'messages', 'package')
      expect(bag).toEqual({ welcome: 'Welcome from the package' })
      expect(bag?.['welcome']).toBe('Welcome from the package')
    })

    it('returns undefined for an unregistered namespace', () => {
      const vendor = tree({ 'en/messages.json': { welcome: 'hi' } })
      const loader = new FileLoader().addNamespace('package', vendor)
      expect(loader.load('en', 'messages', 'unknown')).toBeUndefined()
      expect(loader.load('en', 'missing', 'package')).toBeUndefined()
    })
  })
})

describe('Translator + FileLoader integration', () => {
  let roots: string[] = []

  function tree(files: Record<string, unknown>): string {
    const root = seed(files)
    roots.push(root)
    return root
  }

  beforeEach(() => {
    roots = []
  })

  afterEach(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true })
  })

  describe('addPath - grouped resolution', () => {
    it('resolves a dot-path key by lazily loading the group file', () => {
      const root = tree({ 'en/auth.json': { failed: 'These credentials do not match.' } })
      const t = new Translator({ locale: 'en', fallback: 'en' }).addPath(root)
      expect(t.get('auth.failed')).toBe('These credentials do not match.')
      expect(t.has('auth.failed')).toBe(true)
    })

    it('interpolates replacements on a disk-loaded line', () => {
      const root = tree({ 'en/mail.json': { greeting: 'Hello :name' } })
      const t = new Translator({ locale: 'en', fallback: 'en' }).addPath(root)
      expect(t.get('mail.greeting', { name: 'Sam' })).toBe('Hello Sam')
      expect(t.get('mail.greeting', { name: 'Pat' })).toBe('Hello Pat')
    })

    it('returns the key for a group/key absent on disk', () => {
      const root = tree({ 'en/auth.json': { failed: 'x' } })
      const t = new Translator({ locale: 'en', fallback: 'en' }).addPath(root)
      expect(t.get('auth.missing')).toBe('auth.missing')
      expect(t.get('nope.gone')).toBe('nope.gone')
    })

    it('falls back to another locale loaded from disk', () => {
      const root = tree({
        'en/auth.json': { failed: 'These credentials do not match.' },
        'fr/auth.json': {},
      })
      const t = new Translator({ locale: 'fr', fallback: 'en' }).addPath(root)
      expect(t.get('auth.failed')).toBe('These credentials do not match.')
      expect(t.hasForLocale('auth.failed', 'en')).toBe(true)
    })
  })

  describe('addNamespace - vendor :: resolution', () => {
    it('resolves namespace::group.key from disk', () => {
      const vendor = tree({ 'en/messages.json': { welcome: 'Welcome from the package' } })
      const t = new Translator({ locale: 'en', fallback: 'en' }).addNamespace('package', vendor)
      expect(t.get('package::messages.welcome')).toBe('Welcome from the package')
      expect(t.has('package::messages.welcome')).toBe(true)
    })

    it('resolves a deeply nested namespaced key and misses cleanly', () => {
      const vendor = tree({ 'en/messages.json': { nested: { deep: 'value' } } })
      const t = new Translator({ locale: 'en', fallback: 'en' }).addNamespace('package', vendor)
      expect(t.get('package::messages.nested.deep')).toBe('value')
      expect(t.get('package::messages.nested.missing')).toBe('package::messages.nested.missing')
    })
  })

  describe('addJsonPath - string-key resolution', () => {
    it('resolves a literal sentence key from disk', () => {
      const root = tree({ 'fr.json': { Hello: 'Bonjour' } })
      const t = new Translator({ locale: 'fr', fallback: 'fr' }).addJsonPath(root)
      expect(t.get('Hello')).toBe('Bonjour')
      expect(t.has('Hello')).toBe(true)
    })

    it('returns the key itself (the message) when no JSON translation exists', () => {
      const root = tree({ 'fr.json': { Hello: 'Bonjour' } })
      const t = new Translator({ locale: 'fr', fallback: 'fr' }).addJsonPath(root)
      expect(t.get('Goodbye')).toBe('Goodbye')
      expect(t.has('Goodbye')).toBe(false)
    })

    it('interpolates :name placeholders in a JSON line', () => {
      const root = tree({ 'fr.json': { 'Welcome, :name': 'Bienvenue, :name' } })
      const t = new Translator({ locale: 'fr', fallback: 'fr' }).addJsonPath(root)
      expect(t.get('Welcome, :name', { name: 'Élise' })).toBe('Bienvenue, Élise')
      expect(t.get('Welcome, :name', { name: 'Marc' })).toBe('Bienvenue, Marc')
    })
  })

  describe('setLoader / getLoader', () => {
    it('uses an explicitly installed custom loader on a cache-miss, then caches', () => {
      const calls: string[] = []
      const t = new Translator({ locale: 'en', fallback: 'en' }).setLoader({
        load(locale, group) {
          calls.push(`${locale}:${group}`)
          return group === 'auth' ? { failed: 'nope' } : undefined
        },
      })
      expect(t.get('auth.failed')).toBe('nope')
      // First get probes the JSON group ('*') then the addressed group; both are negative-cached.
      expect(calls).toEqual(['en:*', 'en:auth'])

      expect(t.get('auth.failed')).toBe('nope') // fully cached: loader not consulted again
      expect(calls).toEqual(['en:*', 'en:auth'])
    })

    it('returns the installed loader and the lazily created FileLoader', () => {
      const custom = { load: (): undefined => undefined }
      const withCustom = new Translator({ locale: 'en', fallback: 'en' }).setLoader(custom)
      expect(withCustom.getLoader()).toBe(custom)

      const root = tree({ 'en/auth.json': { failed: 'x' } })
      const withFile = new Translator({ locale: 'en', fallback: 'en' }).addPath(root)
      expect(withFile.getLoader()).toBeInstanceOf(FileLoader)
    })
  })

  describe('in-memory messages keep working alongside a loader', () => {
    it('prefers in-memory additions and still loads groups from disk', () => {
      const root = tree({ 'en/auth.json': { failed: 'from disk' } })
      const t = new Translator({ locale: 'en', fallback: 'en' }).addPath(root)
      t.addMessages('en', { greeting: 'Hi' })
      expect(t.get('greeting')).toBe('Hi')
      expect(t.get('auth.failed')).toBe('from disk')
    })
  })
})

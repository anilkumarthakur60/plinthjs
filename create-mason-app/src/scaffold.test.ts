import { describe, expect, it } from 'vitest'

import { assertValidName, scaffold, ScaffoldError } from './scaffold.js'

import type { FsSeam } from './scaffold.js'

/** An in-memory {@link FsSeam} recording created dirs + written files, for assertions. */
class MemoryFs implements FsSeam {
  readonly dirs = new Set<string>()
  readonly files = new Map<string, string>()
  /** Paths that should report as already-existing non-empty directories. */
  readonly nonEmpty = new Set<string>()

  mkdir(dir: string): void {
    this.dirs.add(dir)
  }

  writeFile(path: string, contents: string): void {
    this.files.set(path, contents)
  }

  isNonEmptyDir(path: string): boolean {
    return this.nonEmpty.has(path)
  }
}

/** Collect the values of every written file into one string for placeholder scanning. */
function allContents(fs: MemoryFs): string {
  return [...fs.files.values()].join('\n')
}

describe('scaffold', () => {
  it('writes the web stack with the project name and no leftover placeholders', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'my-blog', stack: 'web', targetDir: '/out', fs })

    // Returns relative paths, web-specific files present.
    expect(written).toContain('src/main.ts')
    expect(written).toContain('resources/views/home.mason')
    expect(written).toContain('src/controllers/HomeController.ts')

    // package.json carries the name and the published @mason range (not workspace).
    const pkg = JSON.parse(fs.files.get('/out/package.json') ?? '{}') as {
      name: string
      dependencies: Record<string, string>
    }
    expect(pkg.name).toBe('my-blog')
    expect(pkg.dependencies['@mason/view']).toBe('^0.1.0')

    // No template placeholders survive anywhere.
    expect(allContents(fs)).not.toContain('{{')
  })

  it('writes the api stack with a JSON controller and no view files', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'my-api', stack: 'api', targetDir: '/api', fs })

    expect(written).toContain('src/controllers/HealthController.ts')
    expect(written).toContain('src/routes/api.ts')
    // API stack has no views and no session/view deps.
    expect(written).not.toContain('resources/views/home.mason')

    const controller = fs.files.get('/api/src/controllers/HealthController.ts') ?? ''
    expect(controller).toContain('Response.json')

    const pkg = JSON.parse(fs.files.get('/api/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@mason/validation']).toBe('^0.1.0')
    expect(pkg.dependencies['@mason/view']).toBeUndefined()
    expect(allContents(fs)).not.toContain('{{')
  })

  it('emits workspace:* ranges when link is set', () => {
    const fs = new MemoryFs()
    scaffold({ name: 'linked', stack: 'web', targetDir: '/l', fs, link: true })

    const pkg = JSON.parse(fs.files.get('/l/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@mason/core']).toBe('workspace:*')
    expect(pkg.dependencies['@mason/http']).toBe('workspace:*')
  })

  it('throws a ScaffoldError when the target directory is non-empty', () => {
    const fs = new MemoryFs()
    fs.nonEmpty.add('/taken')
    expect(() => scaffold({ name: 'app', stack: 'web', targetDir: '/taken', fs })).toThrow(
      ScaffoldError,
    )
  })

  it('rejects invalid project names', () => {
    const fs = new MemoryFs()
    expect(() => scaffold({ name: '', stack: 'web', targetDir: '/x', fs })).toThrow(ScaffoldError)
    expect(() => scaffold({ name: 'Has Spaces', stack: 'web', targetDir: '/x', fs })).toThrow(
      ScaffoldError,
    )
  })
})

describe('assertValidName', () => {
  it('accepts npm-style names', () => {
    expect(() => {
      assertValidName('my-app')
    }).not.toThrow()
    expect(() => {
      assertValidName('app123')
    }).not.toThrow()
  })

  it('rejects empty, upper-case, and dot/underscore-leading names', () => {
    expect(() => {
      assertValidName('')
    }).toThrow(ScaffoldError)
    expect(() => {
      assertValidName('MyApp')
    }).toThrow(ScaffoldError)
    expect(() => {
      assertValidName('.hidden')
    }).toThrow(ScaffoldError)
  })
})

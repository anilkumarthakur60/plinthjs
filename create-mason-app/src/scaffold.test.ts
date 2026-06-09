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
  it('writes the web stack with the Laravel layout under src/ and no leftover placeholders', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'my-blog', stack: 'web', targetDir: '/out', fs })

    // The Laravel skeleton, rooted under src/, plus the top-level entries.
    expect(written).toContain('public/index.ts')
    expect(written).toContain('artisan')
    expect(written).toContain('src/bootstrap/app.ts')
    expect(written).toContain('src/app/Http/Controllers/Controller.ts')
    expect(written).toContain('src/app/Http/Controllers/HomeController.ts')
    expect(written).toContain('src/app/Providers/AppServiceProvider.ts')
    expect(written).toContain('src/database/migrations/0001_01_01_000000_create_users_table.ts')
    expect(written).toContain('resources/views/welcome.mason')
    expect(written).toContain('storage/logs/.gitkeep')
    expect(written).toContain('tests/Feature/ExampleTest.ts')

    // package.json carries the name and the published @mason range (not workspace).
    const pkg = JSON.parse(fs.files.get('/out/package.json') ?? '{}') as {
      name: string
      dependencies: Record<string, string>
    }
    expect(pkg.name).toBe('my-blog')
    expect(pkg.dependencies['@mason/view']).toBe('^0.1.0')
    expect(pkg.dependencies['@mason/database']).toBe('^0.1.0')

    // No template placeholders survive anywhere.
    expect(allContents(fs)).not.toContain('{{name}}')
    expect(allContents(fs)).not.toContain('{{masonVersion}}')
  })

  it('writes the api stack with a JSON controller and no view files', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'my-api', stack: 'api', targetDir: '/api', fs })

    expect(written).toContain('src/app/Http/Controllers/HealthController.ts')
    expect(written).toContain('src/routes/api.ts')
    // API stack has no views and no view dependency.
    expect(written).not.toContain('resources/views/welcome.mason')

    const controller = fs.files.get('/api/src/app/Http/Controllers/HealthController.ts') ?? ''
    expect(controller).toContain('Response.json')

    const pkg = JSON.parse(fs.files.get('/api/package.json') ?? '{}') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['@mason/validation']).toBe('^0.1.0')
    expect(pkg.dependencies['@mason/view']).toBeUndefined()
    expect(allContents(fs)).not.toContain('{{name}}')
  })

  it('defaults the web stack to the mason frontend (server-rendered views)', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'srv', stack: 'web', targetDir: '/s', fs })
    expect(written).toContain('resources/views/welcome.mason')
    expect(written).not.toContain('vite.config.ts')
  })

  it('writes the React frontend with Vite + React wiring', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'rapp', stack: 'web', frontend: 'react', targetDir: '/r', fs })

    expect(written).toContain('vite.config.ts')
    expect(written).toContain('resources/js/app.tsx')
    expect(written).not.toContain('resources/views/welcome.mason')

    const pkg = JSON.parse(fs.files.get('/r/package.json') ?? '{}') as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    expect(pkg.dependencies['react']).toBeDefined()
    expect(pkg.dependencies['@mason/vite']).toBe('^0.1.0')
    expect(pkg.devDependencies['@vitejs/plugin-react']).toBeDefined()

    // The React controller emits the Fast Refresh preamble; the Vue one does not.
    const controller = fs.files.get('/r/src/app/Http/Controllers/HomeController.ts') ?? ''
    expect(controller).toContain('reactRefresh')
    expect(allContents(fs)).not.toContain('{{name}}')
  })

  it('writes the Vue frontend with Vite + Vue wiring', () => {
    const fs = new MemoryFs()
    const written = scaffold({ name: 'vapp', stack: 'web', frontend: 'vue', targetDir: '/v', fs })

    expect(written).toContain('vite.config.ts')
    expect(written).toContain('resources/js/app.ts')
    expect(written).toContain('resources/js/App.vue')
    expect(written).not.toContain('resources/views/welcome.mason')

    const pkg = JSON.parse(fs.files.get('/v/package.json') ?? '{}') as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    expect(pkg.dependencies['vue']).toBeDefined()
    expect(pkg.devDependencies['@vitejs/plugin-vue']).toBeDefined()
    // The project name is substituted; only the Vue {{ message }} interpolation remains.
    expect(allContents(fs)).not.toContain('{{name}}')
  })

  it('ignores the frontend for the api stack', () => {
    const fs = new MemoryFs()
    const written = scaffold({
      name: 'api2',
      stack: 'api',
      frontend: 'react',
      targetDir: '/a2',
      fs,
    })
    expect(written).toContain('src/app/Http/Controllers/HealthController.ts')
    expect(written).not.toContain('vite.config.ts')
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

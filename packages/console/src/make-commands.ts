/**
 * The `add *` generators for an application's own classes. Each kind of file is one entry in
 * {@link GENERATORS}: where it goes, what its class is called and what it starts with.
 */
import { existsSync, readFileSync } from 'node:fs'

import { Str } from '@plinthjs/support'

import { GeneratorCommand } from './generator-command'

import type { CommandClass } from './command'

/** The parts of a generated file's name that a stub or path may use. */
interface Names {
  /** Class name, with the kind's suffix: `PostController`. */
  class: string
  /** Class name in camelCase: `postController`. */
  camel: string
  /** The path to the file without its extension, in kebab-case: `admin/post-controller`. */
  file: string
  /** `./`, or `../` for every folder the name is nested in. */
  up: string
  /** The table name for a model or factory: `blog_posts`. */
  table: string
  /** The plural in camelCase: `blogPosts`. */
  plural: string
  /** The name in upper snake case: `BLOG_POST`. */
  constant: string
  /** The name without its suffix, in kebab-case with a space after the first word: `posts prune`. */
  command: string
  /** The name as words: `Blog post`. */
  title: string
  /** The view name with dots: `posts.index`. */
  view: string
}

interface Generator {
  /** The command is `add <kind>`. */
  kind: string
  description: string
  /** Added to the class name when the given name lacks it. */
  suffix?: string
  /** Extra option tokens for the signature. */
  options?: string
  path: (names: Names, option: (name: string) => boolean) => string
  stub: string | ((option: (name: string) => boolean) => string)
  /** The package the file imports from, when a new application does not include it. */
  needs?: string
  /** What is left to do by hand. */
  next?: string | ((option: (name: string) => boolean, names: Names) => string | undefined)
}

const CONTROLLER_HEAD = `import { Response } from '@plinthjs/http'

import { Controller } from '{{ up }}controller.js'

import type { Request } from '@plinthjs/http'

export class {{ class }} extends Controller {
`

const GENERATORS: readonly Generator[] = [
  {
    kind: 'class',
    description: 'Create a new class',
    path: ({ file }) => `support/${file}.ts`,
    stub: `export class {{ class }} {
  // ...
}
`,
  },
  {
    kind: 'config',
    description: 'Create a new configuration file',
    next: 'Import it in src/bootstrap/app.ts and add it to the list there.',
    path: ({ file }) => `config/${file}.ts`,
    stub: `import { env } from '@plinthjs/core'

export default {
  enabled: env('{{ constant }}_ENABLED', true),
}
`,
  },
  {
    kind: 'enum',
    description: 'Create a new set of named values',
    path: ({ file }) => `enums/${file}.ts`,
    stub: `/** The possible values, usable as \`{{ class }}.Active\` and as the type \`{{ class }}\`. */
export const {{ class }} = {
  Active: 'active',
  Inactive: 'inactive',
} as const

export type {{ class }} = (typeof {{ class }})[keyof typeof {{ class }}]
`,
  },
  {
    kind: 'error',
    description: 'Create a new error class',
    suffix: 'Error',
    path: ({ file }) => `errors/${file}.ts`,
    stub: `import { HttpException } from '@plinthjs/http'

/** Throw it anywhere in a request: the visitor gets this status and message. */
export class {{ class }} extends HttpException {
  constructor(message = '{{ title }}') {
    super(400, message)
    this.name = '{{ class }}'
  }
}
`,
  },
  {
    kind: 'resource',
    description: 'Create a new API resource, which shapes a record for JSON',
    suffix: 'Resource',
    path: ({ file }) => `resources/api/${file}.ts`,
    stub: `/** The fields of a record that the API returns. */
export function {{ camel }}(record: Record<string, unknown>): Record<string, unknown> {
  return {
    id: record['id'],
    created_at: record['created_at'],
  }
}
`,
  },
  {
    kind: 'rule',
    description: 'Create a new validation rule',
    path: ({ file }) => `rules/${file}.ts`,
    stub: `import type { ClosureRule } from '@plinthjs/validation'

/** Use it in a list of rules: \`{ title: ['required', {{ camel }}] }\`. */
export const {{ camel }}: ClosureRule = (value) =>
  typeof value === 'string' && value !== '' ? true : 'This value is not allowed.'
`,
  },
  {
    kind: 'type',
    description: 'Create a new TypeScript interface',
    path: ({ file }) => `types/${file}.ts`,
    stub: `export interface {{ class }} {
  id: number
}
`,
  },
  {
    kind: 'command',
    description: 'Create a new console command',
    suffix: 'Command',
    path: ({ file }) => `commands/${file}.ts`,
    stub: `import { Command } from '@plinthjs/console'

export class {{ class }} extends Command {
  static override signature = '{{ command }}'
  static override description = 'Describe what the command does'

  override async handle(): Promise<number> {
    this.info('Done.')
    return 0
  }
}
`,
    next: 'It is available right away: files in src/commands are loaded for you.',
  },
  {
    kind: 'controller',
    description: 'Create a new controller class',
    suffix: 'Controller',
    options: '{--resource : Add index, store, show, update and destroy}',
    path: ({ file }) => `controllers/${file}.ts`,
    stub: (option) =>
      option('resource')
        ? `${CONTROLLER_HEAD}  index(_request: Request): Response {
    return Response.json({ data: [] })
  }

  store(_request: Request): Response {
    return Response.json({ created: true }, 201)
  }

  show(request: Request): Response {
    return Response.json({ id: request.param('id') })
  }

  update(request: Request): Response {
    return Response.json({ updated: request.param('id') })
  }

  destroy(request: Request): Response {
    return Response.json({ deleted: request.param('id') })
  }
}
`
        : `${CONTROLLER_HEAD}  index(_request: Request): Response {
    return Response.json({ message: 'Hello from {{ class }}' })
  }
}
`,
    next: 'Point a URL at it in src/routes.',
  },
  {
    kind: 'event',
    description: 'Create a new event class',
    path: ({ file }) => `events/${file}.ts`,
    stub: `/** Something that happened, with the details a listener needs. */
export class {{ class }} {
  constructor(readonly id: number) {}
}
`,
  },
  {
    kind: 'factory',
    description: 'Create a new factory for test and seed data',
    suffix: 'Factory',
    path: ({ file }) => `database/factories/${file}.ts`,
    stub: `/** Column values for one row. Pass overrides for the ones a test cares about. */
export function {{ camel }}(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = new Date().toISOString()
  return { created_at: now, updated_at: now, ...overrides }
}
`,
  },
  {
    kind: 'job',
    description: 'Create a new queued job class',
    path: ({ file }) => `jobs/${file}.ts`,
    stub: `import { Job } from '@plinthjs/queue'

export class {{ class }} extends Job {
  override tries = 3

  // Pass ids and other plain values: a queued job is stored as JSON.
  // constructor(readonly userId: number) {
  //   super()
  // }

  override async handle(): Promise<void> {
    // ...
  }
}
`,
    next: 'Add it to the list in src/bootstrap/jobs.ts so a worker can run it.',
  },
  {
    kind: 'listener',
    description: 'Create a new event listener class',
    next: 'Register it in src/bootstrap/listeners.ts.',
    needs: '@plinthjs/events',
    path: ({ file }) => `listeners/${file}.ts`,
    stub: `export class {{ class }} {
  async handle(event: object): Promise<void> {
    // ...
  }
}
`,
  },
  {
    kind: 'mail',
    description: 'Create a new email class',
    options: '{--view : Write the message as an HTML file instead of Markdown}',
    next: (option, { view }) =>
      option('view')
        ? `Write the message in src/resources/mail/${view.replaceAll('.', '/')}.html.`
        : undefined,
    path: ({ file }) => `mail/${file}.ts`,
    stub: (option) => `import { Content, Envelope, Mailable } from '@plinthjs/mail'

export class {{ class }} extends Mailable {
  // Pass what the message needs: constructor(private readonly name: string) { super() }

  override envelope(): Envelope {
    return new Envelope({ subject: '{{ title }}' })
  }

  override content(): Content {
    return new Content({
${
  option('view')
    ? "      view: '{{ view }}',\n      with: {},"
    : '      markdown: `\n        # {{ title }}\n\n        Write the message here.\n      `,'
}
    })
  }
}
`,
  },
  {
    kind: 'middleware',
    description: 'Create a new middleware',
    path: ({ file }) => `middleware/${file}.ts`,
    stub: `import type { Middleware } from '@plinthjs/http'

/** The {{ class }} middleware. */
export function {{ camel }}(): Middleware {
  return async (request, next) => {
    // ... before
    const response = await next(request)
    // ... after
    return response
  }
}
`,
  },
  {
    kind: 'model',
    description: 'Create a new model',
    options:
      '{--migration : Also create a migration for its table} {--controller : Also create a resource controller} {--factory : Also create a factory} {--seeder : Also create a seeder} {--all : Create all of these}',
    path: ({ file }) => `models/${file}.ts`,
    stub: `import type { Connection, QueryBuilder } from '@plinthjs/database'

/** The shape of a row in the \`{{ table }}\` table. */
export interface {{ class }} {
  id: number
  created_at: string | null
  updated_at: string | null
}

/** The table backing the {{ class }} model. */
export const {{ constant }}_TABLE = '{{ table }}'

/** A query builder scoped to the {{ table }} table. */
export function {{ plural }}(db: Connection): QueryBuilder {
  return db.table({{ constant }}_TABLE)
}
`,
  },
  {
    kind: 'notification',
    description: 'Create a new notification class',
    path: ({ file }) => `notifications/${file}.ts`,
    stub: `import { MailMessage, Notification } from '@plinthjs/notifications'

export class {{ class }} extends Notification {
  override via(): string[] {
    return ['mail']
  }

  toMail(): MailMessage {
    return new MailMessage().subject('{{ title }}').line('Write the message here.')
  }
}
`,
    needs: '@plinthjs/notifications',
  },
  {
    kind: 'policy',
    description: 'Create a new authorization policy class',
    suffix: 'Policy',
    path: ({ file }) => `policies/${file}.ts`,
    stub: `/** Who may do what. Each method takes the user and the record, and returns whether it is allowed. */
export class {{ class }} {
  view(_user: { id: number }, _record: { user_id: number }): boolean {
    return true
  }

  update(user: { id: number }, record: { user_id: number }): boolean {
    return user.id === record.user_id
  }

  delete(user: { id: number }, record: { user_id: number }): boolean {
    return user.id === record.user_id
  }
}
`,
  },
  {
    kind: 'provider',
    description: 'Create a new service provider class',
    suffix: 'ServiceProvider',
    path: ({ file }) => `providers/${file}.ts`,
    stub: `import { ServiceProvider } from '@plinthjs/core'

export class {{ class }} extends ServiceProvider {
  /** Bind things into the container. */
  override register(): void {
    // this.app.singleton('name', () => ...)
  }

  /** Runs once every provider has registered. */
  override boot(): void {
    // ...
  }
}
`,
    next: 'Add it to the list in src/bootstrap/providers.ts.',
  },
  {
    kind: 'request',
    description: 'Create a new form request class',
    suffix: 'Request',
    path: ({ file }) => `requests/${file}.ts`,
    stub: `import { FormRequest } from '@plinthjs/validation'

import type { RulesMap } from '@plinthjs/validation'

export class {{ class }} extends FormRequest {
  override authorize(): boolean {
    return true
  }

  override rules(): RulesMap {
    return {
      // title: 'required|string|max:255',
    }
  }
}
`,
  },
  {
    kind: 'test',
    description: 'Create a new test',
    options: '{--unit : Put it in tests/unit instead of tests/feature}',
    path: ({ file }, option) =>
      `../tests/${option('unit') ? 'unit' : 'feature'}/${file.replace(/-test$/, '')}.test.ts`,
    stub: `import { describe, expect, it } from 'vitest'

describe('{{ title }}', () => {
  it('works', () => {
    expect(true).toBe(true)
  })
})
`,
  },
  {
    kind: 'view',
    description: 'Create a new view',
    path: ({ view }) => `resources/views/${view.replaceAll('.', '/')}.html`,
    stub: `@extends('layouts.app')

@section('title', '{{ title }}')

@section('content')
  <h1>{{ title }}</h1>
@endsection
`,
  },
]

/** Options for {@link generatorCommands}. */
export interface GeneratorCommandsOptions {
  /** The folder the application's code lives in. Defaults to `src`. */
  root?: string
}

/**
 * The `add` commands, one for each entry in {@link GENERATORS}. The names may include folders
 * (`add controller admin/Post`).
 */
export function generatorCommands(options: GeneratorCommandsOptions = {}): CommandClass[] {
  const root = options.root ?? 'src'
  return GENERATORS.map((generator) => makeGenerator(generator, root))
}

function makeGenerator(generator: Generator, root: string): CommandClass {
  return class extends GeneratorCommand {
    static override signature = `add ${generator.kind} {name : Its name; may include folders, as in admin/Post} ${generator.options ?? ''} {--force : Overwrite the file if it exists}`
    static override description = generator.description

    private readonly flag = (name: string): boolean =>
      this.hasOption(name) && (this.option(name) === true || this.option('all') === true)

    override async handle(): Promise<number> {
      const code = this.generate()
      if (code !== 0) return code
      const next =
        typeof generator.next === 'function'
          ? generator.next(this.flag, namesFor(String(this.argument('name')), generator.suffix))
          : generator.next
      if (next !== undefined) this.line(next)
      if (generator.needs !== undefined && !isDependency(generator.needs)) {
        this.warn(`It uses ${generator.needs}, which is not in package.json yet: install it first.`)
      }
      return generator.kind === 'model' ? this.companions() : 0
    }

    /** The files `add model` creates next to the model. */
    private async companions(): Promise<number> {
      const name = String(this.argument('name'))
      const base = name.split('/').at(-1)!
      const wanted: [string, string, string[]][] = [
        ['migration', 'add migration', [`create_${tableOf(base)}_table`]],
        ['controller', 'add controller', [name, '--resource']],
        ['factory', 'add factory', [name]],
        ['seeder', 'add seeder', [`${Str.studly(base)}Seeder`]],
      ]
      let failed = 0
      for (const [option, command, args] of wanted) {
        if (this.flag(option)) failed = Math.max(failed, await this.call(command, args))
      }
      return failed
    }

    protected override stub(): string {
      return typeof generator.stub === 'string' ? generator.stub : generator.stub(this.flag)
    }

    protected override getPath(name: string): string {
      const file = generator.path(namesFor(name, generator.suffix), this.flag)
      return file.startsWith('../') ? file.slice(3) : `${root}/${file}`
    }

    protected override replacements(name: string): Record<string, string> {
      return { ...namesFor(name, generator.suffix) }
    }

    protected override type(): string {
      return Str.studly(generator.kind)
    }
  }
}

function tableOf(base: string): string {
  return Str.snake(Str.plural(Str.studly(base)))
}

function namesFor(input: string, suffix = ''): Names {
  const parts = input
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part !== '')
  if (parts.length === 0 || parts.some((part) => /^\.+$/.test(part))) {
    throw new Error(`"${input}" is not a usable name.`)
  }
  const folders = parts.slice(0, -1).map((part) => Str.kebab(Str.studly(part)))
  const last = parts.at(-1)!
  const studly = Str.studly(last.replaceAll('.', '-'))
  if (!/^[A-Za-z_]\w*$/.test(studly)) throw new Error(`"${input}" is not a usable name.`)
  const base = suffix !== '' && studly.endsWith(suffix) ? studly.slice(0, -suffix.length) : studly
  const className = `${base === '' ? studly : base}${suffix}`
  const words = Str.kebab(base === '' ? studly : base)
  return {
    class: className,
    camel: Str.camel(className),
    file: [...folders, Str.kebab(className)].join('/'),
    up: folders.length === 0 ? './' : '../'.repeat(folders.length),
    table: tableOf(base),
    plural: Str.camel(Str.plural(base)),
    constant: Str.snake(base).toUpperCase(),
    command: words.replace('-', ' '),
    title: words.charAt(0).toUpperCase() + words.slice(1).replaceAll('-', ' '),
    view: [...folders, ...last.split('.').map((part) => Str.kebab(Str.studly(part)))].join('.'),
  }
}

/** Whether the application in the working folder lists `name` as a dependency. */
function isDependency(name: string): boolean {
  if (!existsSync('package.json')) return true
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
    dependencies?: Record<string, string>
  }
  return manifest.dependencies?.[name] !== undefined
}

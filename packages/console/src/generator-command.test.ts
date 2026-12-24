import { describe, expect, it } from 'vitest'

import { InMemoryFilesystem } from './filesystem'
import { GeneratorCommand, renderStub } from './generator-command'
import { BufferedOutput } from './output'

import type { BoundInput } from './signature'

/** A minimal generator used to exercise the base end to end. */
class MakeWidgetCommand extends GeneratorCommand {
  static override signature = 'make:widget {name} {--force}'
  static override description = 'Create a widget'

  protected override stub(): string {
    return 'widget {{ name }} at {{ path }}'
  }

  protected override getPath(name: string): string {
    return `widgets/${name}.txt`
  }

  protected override replacements(name: string): Record<string, string> {
    return { name, path: this.getPath(name) }
  }

  protected override type(): string {
    return 'Widget'
  }
}

/** A generator that keeps the default `type()` derivation (constructor name minus `Command`). */
class GadgetCommand extends GeneratorCommand {
  static override signature = 'make:gadget {name}'
  static override description = ''

  protected override stub(): string {
    return '{{ name }}'
  }

  protected override getPath(name: string): string {
    return `${name}.txt`
  }

  protected override replacements(name: string): Record<string, string> {
    return { name }
  }
}

const input = (
  args: Record<string, string | string[]>,
  opts: Record<string, string | boolean>,
): BoundInput => ({
  arguments: args,
  options: opts,
})

describe('renderStub', () => {
  it('substitutes a single placeholder', () => {
    expect(renderStub('hello {{ name }}', { name: 'world' })).toBe('hello world')
  })

  it('ignores whitespace inside the braces', () => {
    expect(renderStub('a {{name}} b {{  name  }}', { name: 'X' })).toBe('a X b X')
  })

  it('replaces every occurrence of a placeholder', () => {
    expect(renderStub('{{ x }}-{{ x }}', { x: '1' })).toBe('1-1')
  })

  it('leaves unknown placeholders untouched', () => {
    expect(renderStub('{{ known }} {{ unknown }}', { known: 'k' })).toBe('k {{ unknown }}')
  })

  it('returns the stub unchanged when there are no placeholders', () => {
    expect(renderStub('plain text', { name: 'x' })).toBe('plain text')
  })
})

describe('GeneratorCommand', () => {
  it('renders the stub and writes it to the resolved path', () => {
    const fs = new InMemoryFilesystem()
    const out = new BufferedOutput()
    const code = new MakeWidgetCommand()
      .usingFilesystem(fs)
      .bind(input({ name: 'Foo' }, { force: false }), out)
      .handle()

    expect(code).toBe(0)
    expect(fs.get('widgets/Foo.txt')).toBe('widget Foo at widgets/Foo.txt')
    expect(out.lines).toEqual(['Widget [widgets/Foo.txt] created successfully.'])
  })

  it('refuses to overwrite an existing file without --force', () => {
    const fs = new InMemoryFilesystem({ 'widgets/Foo.txt': 'existing' })
    const out = new BufferedOutput()
    const code = new MakeWidgetCommand()
      .usingFilesystem(fs)
      .bind(input({ name: 'Foo' }, { force: false }), out)
      .handle()

    expect(code).toBe(1)
    expect(fs.get('widgets/Foo.txt')).toBe('existing')
    expect(out.lines).toEqual(['Widget [widgets/Foo.txt] already exists.'])
  })

  it('overwrites an existing file when --force is set', () => {
    const fs = new InMemoryFilesystem({ 'widgets/Foo.txt': 'existing' })
    const out = new BufferedOutput()
    const code = new MakeWidgetCommand()
      .usingFilesystem(fs)
      .bind(input({ name: 'Foo' }, { force: true }), out)
      .handle()

    expect(code).toBe(0)
    expect(fs.get('widgets/Foo.txt')).toBe('widget Foo at widgets/Foo.txt')
    expect(out.lines).toEqual(['Widget [widgets/Foo.txt] created successfully.'])
  })

  it('throws when the name argument is missing or empty', () => {
    const fs = new InMemoryFilesystem()
    const cmd = new MakeWidgetCommand()
      .usingFilesystem(fs)
      .bind(input({}, { force: false }), new BufferedOutput())
    expect(() => cmd.handle()).toThrow(/non-empty "name" argument/)
  })

  it('derives a default type label from the constructor name', () => {
    const fs = new InMemoryFilesystem()
    const out = new BufferedOutput()
    void new GadgetCommand()
      .usingFilesystem(fs)
      .bind(input({ name: 'g' }, {}), out)
      .handle()
    expect(out.lines).toEqual(['Gadget [g.txt] created successfully.'])
  })

  it('usingFilesystem returns the command for chaining', () => {
    const cmd = new MakeWidgetCommand()
    expect(cmd.usingFilesystem(new InMemoryFilesystem())).toBe(cmd)
  })
})

import { describe, expect, it } from 'vitest'

import { InMemoryFilesystem } from './filesystem'
import { GeneratorCommand } from './generator-command'
import { createKernel } from './kernel'
import { BufferedOutput, Output, ProgressBar } from './output'
import { spinWith } from './prompts'

function liveOutput(isTTY: boolean): { output: Output; raw: string[]; lines: string[] } {
  const raw: string[] = []
  const lines: string[] = []
  const output = new Output({
    sink: (l) => lines.push(l),
    isTTY,
    live: (t) => raw.push(t),
  })
  return { output, raw, lines }
}

describe('in-place redraw on a TTY', () => {
  it('ProgressBar redraws one line and ends it with a newline', () => {
    const { output, raw, lines } = liveOutput(true)
    const bar = new ProgressBar(output, 2)
    bar.start()
    bar.advance()
    bar.finish()
    expect(lines).toEqual([])
    expect(raw.filter((t) => t.startsWith('\r'))).toHaveLength(3)
    expect(raw.at(-1)).toBe('\n')
  })

  it('keeps line output when not a TTY', () => {
    const { output, raw, lines } = liveOutput(false)
    const bar = new ProgressBar(output, 2)
    bar.start()
    bar.finish()
    expect(raw).toEqual([])
    expect(lines).toHaveLength(2)
  })

  it('spin replaces its line on a TTY and prints two lines otherwise', async () => {
    const tty = liveOutput(true)
    await spinWith(tty.output, () => 1, 'Working')
    expect(tty.lines).toEqual([])
    expect(tty.raw.join('')).toContain('✔ Working')
    const plain = new BufferedOutput()
    await spinWith(plain, () => 1, 'Working')
    expect(plain.lines).toEqual(['⠋ Working', '✔ Working'])
  })
})

describe('GeneratorCommand filesystem', () => {
  class MakeThing extends GeneratorCommand {
    static override signature = 'make:thing {name}'
    static override description = ''
    protected override stub(): string {
      return 'thing {{ name }}'
    }
    protected override getPath(name: string): string {
      return `things/${name}.txt`
    }
    protected override replacements(name: string): Record<string, string> {
      return { name }
    }
  }

  it('the kernel injects its filesystem without subclassing', async () => {
    const files = new InMemoryFilesystem()
    const kernel = createKernel([MakeThing], { files })
    expect(await kernel.call('make:thing', ['a'], new BufferedOutput())).toBe(0)
    expect(files.get('things/a.txt')).toBe('thing a')
  })

  it('a static default filesystem applies to new generators', async () => {
    const files = new InMemoryFilesystem()
    GeneratorCommand.defaultFilesystem = files
    try {
      await createKernel([MakeThing]).call('make:thing', ['b'], new BufferedOutput())
      expect(files.get('things/b.txt')).toBe('thing b')
    } finally {
      GeneratorCommand.defaultFilesystem = undefined
    }
  })
})

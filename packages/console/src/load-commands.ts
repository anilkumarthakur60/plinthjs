/** Load the application's own commands from a folder, so adding a file is all it takes. */
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { Command } from './command'

import type { CommandClass } from './command'

/**
 * Every {@link Command} class with a `signature` exported by the `.ts` and `.js` files directly in
 * `directory` (relative to the working folder), in file name order. A missing folder has none.
 */
export async function loadCommands(directory: string): Promise<CommandClass[]> {
  const root = path.resolve(directory)
  let files: string[]
  try {
    files = await readdir(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  files.sort((a, b) => a.localeCompare(b))

  const commands: CommandClass[] = []
  for (const file of files) {
    if (!/(?<!\.d|\.test)\.[jt]s$/.test(file)) continue
    const loaded = (await import(pathToFileURL(path.join(root, file)).href)) as Record<
      string,
      unknown
    >
    for (const value of new Set(Object.values(loaded))) {
      if (isCommandClass(value)) commands.push(value)
    }
  }
  return commands
}

function isCommandClass(value: unknown): value is CommandClass {
  return (
    typeof value === 'function' &&
    value.prototype instanceof Command &&
    (value as CommandClass).signature !== ''
  )
}

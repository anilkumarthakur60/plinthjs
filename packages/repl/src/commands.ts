/** The `repl` console command. */
import { Command } from '@plinthjs/console'

import { start } from './start'

import type { ReplContext } from './repl'
import type { CommandClass } from '@plinthjs/console'

/**
 * `repl`, ready to register: an interactive session where everything `context` returns is available by
 * name. `context` is called when the command runs.
 */
export function replCommands(
  context: () => ReplContext | Promise<ReplContext> = () => ({}),
): CommandClass[] {
  return [
    class extends Command {
      static override signature = 'app shell'
      static override description = 'Open an interactive session with the application loaded'

      override async handle(): Promise<number> {
        const values = await context()
        const names = Object.keys(values)
        if (names.length > 0) this.line(`Available: ${names.join(', ')}. Press Ctrl+D to leave.`)
        const server = start({ context: values })
        await new Promise<void>((resolve) => {
          server.once('exit', () => {
            resolve()
          })
        })
        return 0
      }
    },
  ]
}

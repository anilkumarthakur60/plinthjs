/**
 * `DatabaseCommand` - the base for every packaged command that talks to a {@link Connection}
 * (`db migrate` and its relatives, `db seed`). The console Kernel builds commands with a bare `new`, so the connection
 * cannot come through a constructor: it is bound with {@link usingConnection}, which the
 * {@link databaseCommands} factory does for you.
 */
import { Command } from '@plinthjs/console'

import type { Connection } from '../connection'

/** A connection, or a function that produces one when the command runs (lazy, may be async). */
export type ConnectionSource = Connection | (() => Connection | Promise<Connection>)

/** Whether the application runs in production: `APP_ENV` decides, else `NODE_ENV`. */
export function inProduction(): boolean {
  return (process.env['APP_ENV'] ?? process.env['NODE_ENV']) === 'production'
}

export abstract class DatabaseCommand extends Command {
  private connectionSource: ConnectionSource | undefined
  /** The connection once resolved; `undefined` until the command first needs it. */
  protected resolvedConnection: Connection | undefined

  /**
   * Bind the connection this command runs against, or a function that returns it when the command
   * runs. Use {@link databaseCommands} to get command classes with it already bound.
   */
  usingConnection(connection: ConnectionSource): this {
    this.connectionSource = connection
    this.resolvedConnection = undefined
    return this
  }

  /**
   * The bound {@link Connection} (resolving a lazy source on first use), or `undefined` (having
   * already printed an error) when none was bound, so the failure is a clean exit code instead of a
   * thrown "cannot read properties of undefined".
   */
  protected async requireConnection(): Promise<Connection | undefined> {
    if (this.resolvedConnection) return this.resolvedConnection
    if (!this.connectionSource) {
      this.error(
        'No database connection is configured for this command. Register it through ' +
          'databaseCommands(connection) or call usingConnection() before running it.',
      )
      return undefined
    }
    this.resolvedConnection =
      typeof this.connectionSource === 'function'
        ? await this.connectionSource()
        : this.connectionSource
    return this.resolvedConnection
  }

  /**
   * Confirm before running a destructive command - it always asks (a stray `db rebuild` is
   * destructive against any database), `--force` skips the prompt, and production (`APP_ENV`, else `NODE_ENV`)
   * refuses outright unless forced.
   */
  protected confirmToProceed(warning: string): boolean {
    if (this.option('force') === true) return true

    if (inProduction()) {
      this.error('Refusing to run a destructive command in production without --force.')
      return false
    }

    this.warn(warning)
    if (!this.confirm('Do you really wish to run this command?', false)) {
      this.warn('Command cancelled. Add --force to run it without this question.')
      return false
    }
    return true
  }
}

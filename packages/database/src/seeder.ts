/**
 * Seeding — the `Illuminate\Database\Seeder` equivalent. A {@link Seeder} populates the database
 * with records inside its {@link Seeder.run} method, and may delegate to child seeders via
 * {@link Seeder.call}. The {@link runSeeder} helper is the lightweight `db:seed` runner: it binds a
 * {@link Connection} to a seeder and invokes it.
 */
import type { Connection } from './connection'

/** A seeder class with a no-argument constructor — the `class FooSeeder extends Seeder` shape. */
export type SeederClass = new () => Seeder

/** A seeder reference accepted by {@link Seeder.call}: either an instance or its class. */
export type SeederRef = Seeder | SeederClass

/**
 * `Seeder` — implement {@link run} to insert records. The bound {@link Connection} is available as
 * {@link connection} while running, and {@link call} delegates to child seeders against that same
 * connection (the Laravel `Seeder::call()` equivalent).
 */
export abstract class Seeder {
  /** The connection bound for the duration of a run; set by {@link runSeeder}/{@link call}. */
  private boundConnection: Connection | null = null

  /** Populate the database. Receives the active {@link Connection}. */
  abstract run(connection: Connection): Promise<void>

  /** The connection bound while this seeder runs. */
  protected get connection(): Connection {
    if (this.boundConnection === null) {
      throw new Error('Seeder has no bound connection; run it via runSeeder or Seeder.call.')
    }
    return this.boundConnection
  }

  /** Bind a connection to this seeder (used by the runner before invoking {@link run}). */
  setConnection(connection: Connection): this {
    this.boundConnection = connection
    return this
  }

  /**
   * Run one or more child seeders against this seeder's connection — the `Seeder::call` equivalent.
   * Accepts seeder instances or classes (which are instantiated with no arguments).
   */
  protected async call(seeders: SeederRef | readonly SeederRef[]): Promise<void> {
    const list: readonly SeederRef[] = Array.isArray(seeders) ? seeders : [seeders]
    for (const seeder of list) {
      await runSeeder(this.connection, seeder)
    }
  }
}

/**
 * Run a seeder against a connection — the `db:seed` runner equivalent. Instantiates the seeder if a
 * class is given, binds the connection, and awaits its {@link Seeder.run}.
 */
export async function runSeeder(connection: Connection, seeder: SeederRef): Promise<void> {
  const instance = typeof seeder === 'function' ? new seeder() : seeder
  instance.setConnection(connection)
  await instance.run(connection)
}

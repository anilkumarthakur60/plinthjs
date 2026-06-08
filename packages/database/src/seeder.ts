/**
 * Seeding — the `Illuminate\Database\Seeder` equivalent. A {@link Seeder} populates the database
 * with records inside its {@link Seeder.run} method, and may delegate to child seeders via
 * {@link Seeder.call}. The {@link runSeeder} helper is the lightweight `db:seed` runner for a single
 * seeder; {@link runSeeders} (and the static {@link Seeder.call}) orchestrate a list of seeders,
 * with optional "once" de-duplication so a seeder is not run twice in one pass.
 */
import type { Connection } from './connection'

/** A seeder class with a no-argument constructor — the `class FooSeeder extends Seeder` shape. */
export type SeederClass = new () => Seeder

/** A seeder reference accepted by the runner: either an instance or its class. */
export type SeederRef = Seeder | SeederClass

/** Options for the seeder runner — the `--once`-style de-dup toggle. */
export interface RunSeederOptions {
  /**
   * When `true`, each distinct seeder *class* runs at most once across the whole pass (including
   * nested {@link Seeder.call}s). Re-encountering an already-run seeder is skipped. Defaults to
   * `false`, matching Laravel where calling the same seeder twice runs it twice.
   */
  once?: boolean
}

/**
 * The per-pass context threaded through a run: the shared "already run" registry and the `once`
 * flag. Created once per {@link runSeeders} / {@link Seeder.call} invocation and shared with every
 * nested {@link Seeder.call} so de-dup spans the whole tree.
 */
interface RunContext {
  once: boolean
  seen: Set<SeederClass>
}

/**
 * `Seeder` — implement {@link run} to insert records. The bound {@link Connection} is available as
 * {@link connection} while running, and {@link call} delegates to child seeders against that same
 * connection (the Laravel `Seeder::call()` equivalent).
 */
export abstract class Seeder {
  /** The connection bound for the duration of a run; set by {@link runSeeder}/{@link call}. */
  private boundConnection: Connection | null = null

  /** The run context shared with nested {@link call}s; `null` for a bare {@link runSeeder} call. */
  private boundContext: RunContext | null = null

  /** Populate the database. Receives the active {@link Connection}. */
  abstract run(connection: Connection): Promise<void>

  /**
   * Run one or more seeders against `connection` — the static `db:seed` entrypoint. Instantiates any
   * classes, then runs each in order. Pass `{ once: true }` to skip seeders already run in this pass
   * (de-dup spans nested {@link Seeder.call}s too).
   */
  static call(
    connection: Connection,
    seeders: SeederRef | readonly SeederRef[],
    options?: RunSeederOptions,
  ): Promise<void> {
    return runSeeders(connection, seeders, options)
  }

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

  /** Bind a run context to this seeder (used by the runner to share de-dup state with {@link call}). */
  setRunContext(context: RunContext): this {
    this.boundContext = context
    return this
  }

  /**
   * Run one or more child seeders against this seeder's connection — the `Seeder::call` equivalent.
   * Accepts seeder instances or classes (which are instantiated with no arguments). When this seeder
   * was started with `{ once: true }`, that de-dup applies to these children too.
   */
  protected async call(seeders: SeederRef | readonly SeederRef[]): Promise<void> {
    const list = toList(seeders)
    const context = this.boundContext
    for (const seeder of list) {
      // Reuse the shared context (so `once` de-dup spans the tree) when present, else a plain run.
      await (context === null
        ? runSeeder(this.connection, seeder)
        : runSeederWithContext(this.connection, seeder, context))
    }
  }
}

/**
 * Run a single seeder against a connection — the `db:seed` runner for one seeder. Instantiates the
 * seeder if a class is given, binds the connection, and awaits its {@link Seeder.run}. No de-dup is
 * applied (use {@link runSeeders} with `{ once: true }` for that).
 */
export async function runSeeder(connection: Connection, seeder: SeederRef): Promise<void> {
  const instance = instantiate(seeder)
  instance.setConnection(connection)
  await instance.run(connection)
}

/**
 * Run a list of seeders against a connection in order — the `DatabaseSeeder` orchestration. With
 * `{ once: true }`, each distinct seeder class runs at most once across the whole pass, including
 * the nested {@link Seeder.call}s those seeders make.
 */
export async function runSeeders(
  connection: Connection,
  seeders: SeederRef | readonly SeederRef[],
  options?: RunSeederOptions,
): Promise<void> {
  const context: RunContext = { once: options?.once ?? false, seen: new Set() }
  for (const seeder of toList(seeders)) {
    await runSeederWithContext(connection, seeder, context)
  }
}

/** Run one seeder under a shared {@link RunContext}, honouring its `once` de-dup. */
async function runSeederWithContext(
  connection: Connection,
  seeder: SeederRef,
  context: RunContext,
): Promise<void> {
  const instance = instantiate(seeder)
  const klass = instance.constructor as SeederClass
  if (context.once) {
    if (context.seen.has(klass)) return
    context.seen.add(klass)
  }
  instance.setConnection(connection)
  instance.setRunContext(context)
  await instance.run(connection)
}

/** Instantiate a {@link SeederRef}: construct a class, or pass an instance through unchanged. */
function instantiate(seeder: SeederRef): Seeder {
  return typeof seeder === 'function' ? new seeder() : seeder
}

/** Normalise a single ref or an array of refs to a readonly list. */
function toList(seeders: SeederRef | readonly SeederRef[]): readonly SeederRef[] {
  // `Array.isArray` doesn't narrow a `readonly` array out of the union, so test it directly: a
  // single `SeederRef` is a function (class) or a `Seeder` instance, never an array.
  return isRefArray(seeders) ? seeders : [seeders]
}

/** Type guard distinguishing a list of refs from a single ref (handles `readonly` arrays). */
function isRefArray(seeders: SeederRef | readonly SeederRef[]): seeders is readonly SeederRef[] {
  return Array.isArray(seeders)
}

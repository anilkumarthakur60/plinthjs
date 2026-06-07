/**
 * `Pipeline` — pass an object through a series of "pipes" to a destination, the Laravel
 * `Illuminate\Pipeline\Pipeline` equivalent. Async by default: pipes and the destination may
 * return promises (Node I/O is async).
 */

/** A pipe: receives the passable and a `next` continuation, returns the (possibly async) result. */
export type Pipe<T> = (passable: T, next: (passable: T) => Promise<T>) => T | Promise<T>

export class Pipeline<T> {
  private passable!: T
  private pipes: Pipe<T>[] = []

  /** Set the object being passed through the pipeline. */
  send(passable: T): this {
    this.passable = passable
    return this
  }

  /** The pipes to run, in order. */
  through(pipes: Pipe<T>[]): this {
    this.pipes = [...pipes]
    return this
  }

  /** Append a single pipe. */
  pipe(pipe: Pipe<T>): this {
    this.pipes.push(pipe)
    return this
  }

  /**
   * Run the pipeline and hand the result to `destination`.
   *
   * Named `then` for fidelity with Laravel's Pipeline DX. NB: this makes a `Pipeline` instance
   * superficially thenable — never `await` the pipeline object itself; always call `.then(fn)`
   * (or {@link Pipeline.thenReturn}) and await that result.
   */
  // eslint-disable-next-line unicorn/no-thenable -- `then` is the Laravel-faithful Pipeline API; see the note above.
  async then<R>(destination: (passable: T) => R | Promise<R>): Promise<R> {
    const run = this.pipes.reduceRight<(passable: T) => Promise<T>>(
      (next, pipe) => async (passable: T) => pipe(passable, next),
      async (passable: T) => passable,
    )
    const result = await run(this.passable)
    return destination(result)
  }

  /** Run the pipeline and return the passable unchanged by any missing destination. */
  thenReturn(): Promise<T> {
    return this.then((passable) => passable)
  }
}

/** Convenience factory mirroring how Laravel resolves a Pipeline from the container. */
export function pipeline<T>(): Pipeline<T> {
  return new Pipeline<T>()
}

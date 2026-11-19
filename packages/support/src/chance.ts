/**
 * `Chance` - run a callback some percentage of the time, modelled on the
 * Follows the usual conventions. `Chance.odds(1, 100).winner(...).loser(...).choose()` wins one
 * time in a hundred; `Chance.odds(0.01)` is the float-probability form.
 *
 * Results are determinable in tests: {@link Chance.forceResultWithSequence} fixes the upcoming
 * results, {@link Chance.alwaysWin} / {@link Chance.alwaysLose} force one outcome, and
 * {@link Chance.determineResultsNormally} restores real randomness.
 */
import { randomInt } from 'node:crypto'

/** A winner/loser callback; its return value is the result of the draw. */
export type ChanceCallback = (...args: unknown[]) => unknown

/** Decides a single draw: given the odds, return `true` for a win. */
export type ChanceResultFactory = (chances: number, outOf: number | null) => boolean

/** The real randomness: float probability, or `chances` in `outOf` via a crypto-grade integer. */
const defaultResultFactory: ChanceResultFactory = (chances, outOf) =>
  outOf === null ? Math.random() <= chances : randomInt(1, outOf + 1) <= chances

/** The active result factory (`null` → {@link defaultResultFactory}). */
let resultFactory: ChanceResultFactory | null = null

export class Chance {
  /** The number of expected wins. */
  private readonly chances: number

  /** The number of potential opportunities to win (`null` → `chances` is a 0-1 probability). */
  private readonly outOf: number | null

  /** The winning callback (defaults to `() => true`). */
  private winnerCallback: ChanceCallback | null = null

  /** The losing callback (defaults to `() => false`). */
  private loserCallback: ChanceCallback | null = null

  constructor(chances: number, outOf: number | null = null) {
    if (outOf === null && chances > 1) {
      throw new Error('Float must not be greater than 1.')
    }
    if (outOf !== null && outOf < 1) {
      throw new Error('Chance "out of" value must be greater than or equal to 1.')
    }

    this.chances = chances
    this.outOf = outOf
  }

  /** Create a new chance - `Chance.odds(1, 100)` or `Chance.odds(0.01)`. */
  static odds(chances: number, outOf: number | null = null): Chance {
    return new Chance(chances, outOf)
  }

  /** Set the winning callback. */
  winner(callback: ChanceCallback): this {
    this.winnerCallback = callback
    return this
  }

  /** Set the losing callback. */
  loser(callback: ChanceCallback): this {
    this.loserCallback = callback
    return this
  }

  /** Run the chance once (→ the draw's result) or `times` times (→ an array of results). */
  choose(): unknown
  choose(times: number): unknown[]
  choose(times?: number): unknown {
    if (times === undefined) {
      return this.runCallback()
    }

    const results: unknown[] = []
    for (let index = 0; index < times; index += 1) {
      results.push(this.runCallback())
    }
    return results
  }

  /** Run the winner or loser callback, randomly. */
  private runCallback(...args: unknown[]): unknown {
    return this.wins()
      ? (this.winnerCallback ?? (() => true))(...args)
      : (this.loserCallback ?? (() => false))(...args)
  }

  /** Determine whether this draw wins. */
  private wins(): boolean {
    return (resultFactory ?? defaultResultFactory)(this.chances, this.outOf)
  }

  /**
   * Force the chance to always win. With a callback, the forcing only applies for the callback's
   * duration and normal randomness is restored afterwards.
   */
  static alwaysWin(callback?: () => void): void {
    Chance.force(() => true, callback)
  }

  /** Force the chance to always lose (scoped to `callback` when given, like {@link alwaysWin}). */
  static alwaysLose(callback?: () => void): void {
    Chance.force(() => false, callback)
  }

  /** Set a forced factory; with a callback it is scoped, and restored even if the callback throws. */
  private static force(factory: ChanceResultFactory, callback?: () => void): void {
    const previous = resultFactory
    Chance.setResultFactory(factory)
    if (callback === undefined) return
    try {
      callback()
    } finally {
      Chance.setResultFactory(previous)
    }
  }

  /** Clear any forced result (`alwaysWin()`, `alwaysLose()`, `fix()`); alias of {@link determineResultsNormally}. */
  static reset(): void {
    Chance.determineResultsNormally()
  }

  /**
   * Fix the upcoming results: each draw consumes the next entry of `sequence` (`true` = win). A
   * `null`/`undefined` entry - or running past the end - defers to `whenMissing` (default: real
   * randomness). Mirrors `Chance::forceResultWithSequence`.
   */
  static forceResultWithSequence(
    sequence: readonly (boolean | null | undefined)[],
    whenMissing?: ChanceResultFactory,
  ): void {
    let next = 0

    const fallback: ChanceResultFactory =
      whenMissing ?? ((chances, outOf) => defaultResultFactory(chances, outOf))

    Chance.setResultFactory((chances, outOf) => {
      const entry = next < sequence.length ? sequence[next] : undefined
      next += 1
      return entry ?? fallback(chances, outOf)
    })
  }

  /** Alias of {@link forceResultWithSequence}. */
  static fix(
    sequence: readonly (boolean | null | undefined)[],
    whenMissing?: ChanceResultFactory,
  ): void {
    Chance.forceResultWithSequence(sequence, whenMissing)
  }

  /** Restore real randomness. */
  static determineResultsNormally(): void {
    resultFactory = null
  }

  /** Alias of {@link determineResultsNormally}. */
  static determineResultNormally(): void {
    Chance.determineResultsNormally()
  }

  /** Set the factory that decides draws (`null` restores the default). */
  static setResultFactory(factory: ChanceResultFactory | null): void {
    resultFactory = factory
  }
}

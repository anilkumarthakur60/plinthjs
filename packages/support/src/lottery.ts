/**
 * `Lottery` — run a callback some percentage of the time, mirroring Laravel's
 * `Illuminate\Support\Lottery`. `Lottery.odds(1, 100).winner(...).loser(...).choose()` wins one
 * time in a hundred; `Lottery.odds(0.01)` is the float-probability form.
 *
 * Results are determinable in tests: {@link Lottery.forceResultWithSequence} fixes the upcoming
 * results, {@link Lottery.alwaysWin} / {@link Lottery.alwaysLose} force one outcome, and
 * {@link Lottery.determineResultsNormally} restores real randomness.
 */
import { randomInt } from 'node:crypto'

/** A winner/loser callback; its return value is the result of the draw. */
export type LotteryCallback = (...args: unknown[]) => unknown

/** Decides a single draw: given the odds, return `true` for a win. */
export type LotteryResultFactory = (chances: number, outOf: number | null) => boolean

/** The real randomness: float probability, or `chances` in `outOf` via a crypto-grade integer. */
const defaultResultFactory: LotteryResultFactory = (chances, outOf) =>
  outOf === null ? Math.random() <= chances : randomInt(1, outOf + 1) <= chances

/** The active result factory (`null` → {@link defaultResultFactory}). */
let resultFactory: LotteryResultFactory | null = null

export class Lottery {
  /** The number of expected wins. */
  private readonly chances: number

  /** The number of potential opportunities to win (`null` → `chances` is a 0–1 probability). */
  private readonly outOf: number | null

  /** The winning callback (defaults to `() => true`). */
  private winnerCallback: LotteryCallback | null = null

  /** The losing callback (defaults to `() => false`). */
  private loserCallback: LotteryCallback | null = null

  constructor(chances: number, outOf: number | null = null) {
    if (outOf === null && chances > 1) {
      throw new Error('Float must not be greater than 1.')
    }
    if (outOf !== null && outOf < 1) {
      throw new Error('Lottery "out of" value must be greater than or equal to 1.')
    }

    this.chances = chances
    this.outOf = outOf
  }

  /** Create a new lottery — `Lottery.odds(1, 100)` or `Lottery.odds(0.01)`. */
  static odds(chances: number, outOf: number | null = null): Lottery {
    return new Lottery(chances, outOf)
  }

  /** Set the winning callback. */
  winner(callback: LotteryCallback): this {
    this.winnerCallback = callback
    return this
  }

  /** Set the losing callback. */
  loser(callback: LotteryCallback): this {
    this.loserCallback = callback
    return this
  }

  /** Run the lottery once (→ the draw's result) or `times` times (→ an array of results). */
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
   * Force the lottery to always win. With a callback, the forcing only applies for the callback's
   * duration and normal randomness is restored afterwards.
   */
  static alwaysWin(callback?: () => void): void {
    Lottery.setResultFactory(() => true)

    if (callback === undefined) return

    callback()
    Lottery.determineResultsNormally()
  }

  /** Force the lottery to always lose (scoped to `callback` when given, like {@link alwaysWin}). */
  static alwaysLose(callback?: () => void): void {
    Lottery.setResultFactory(() => false)

    if (callback === undefined) return

    callback()
    Lottery.determineResultsNormally()
  }

  /**
   * Fix the upcoming results: each draw consumes the next entry of `sequence` (`true` = win). A
   * `null`/`undefined` entry — or running past the end — defers to `whenMissing` (default: real
   * randomness). Mirrors `Lottery::forceResultWithSequence`.
   */
  static forceResultWithSequence(
    sequence: readonly (boolean | null | undefined)[],
    whenMissing?: LotteryResultFactory,
  ): void {
    let next = 0

    const fallback: LotteryResultFactory =
      whenMissing ?? ((chances, outOf) => defaultResultFactory(chances, outOf))

    Lottery.setResultFactory((chances, outOf) => {
      const entry = next < sequence.length ? sequence[next] : undefined
      next += 1
      return entry ?? fallback(chances, outOf)
    })
  }

  /** Alias of {@link forceResultWithSequence} (Laravel's `Lottery::fix`). */
  static fix(
    sequence: readonly (boolean | null | undefined)[],
    whenMissing?: LotteryResultFactory,
  ): void {
    Lottery.forceResultWithSequence(sequence, whenMissing)
  }

  /** Restore real randomness. */
  static determineResultsNormally(): void {
    resultFactory = null
  }

  /** Alias of {@link determineResultsNormally} (Laravel keeps both spellings). */
  static determineResultNormally(): void {
    Lottery.determineResultsNormally()
  }

  /** Set the factory that decides draws (`null` restores the default). */
  static setResultFactory(factory: LotteryResultFactory | null): void {
    resultFactory = factory
  }
}

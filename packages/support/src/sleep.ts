/**
 * `Sleep` — a testable, awaitable pause, mirroring Laravel's `Illuminate\Support\Sleep`.
 *
 * `Sleep.for(2).seconds()` returns a promise that resolves after the duration; `Sleep.until(date)`
 * resolves at the given moment. In tests, `Sleep.fake()` switches the whole module to a fake that
 * records each requested duration (in milliseconds) without waiting, after which
 * {@link Sleep.assertSlept} / {@link Sleep.assertSleptTimes} / {@link Sleep.assertNeverSlept} can
 * inspect what would have happened. `Sleep.restore()` returns to real sleeping.
 *
 * The actual waiting goes through a module-level timer seam ({@link Sleep.useTimer}), so even the
 * real path can be made deterministic in tests without monkey-patching `setTimeout`.
 */

/** An awaitable timer: resolves after the given number of milliseconds. */
export type SleepTimer = (milliseconds: number) => Promise<void>

/** The real timer — a `setTimeout`-backed promise. */
const defaultTimer: SleepTimer = (milliseconds) =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })

/** The active timer (swapped by {@link Sleep.useTimer}, reset by {@link Sleep.restore}). */
let activeTimer: SleepTimer = defaultTimer

/** Whether sleeping is currently faked. */
let faking = false

/** The durations (in milliseconds) requested while faking. */
let sequence: number[] = []

/** Record the duration (when faking) or actually wait for it. */
function engage(milliseconds: number): Promise<void> {
  const duration = Math.max(0, milliseconds)
  if (faking) {
    sequence.push(duration)
    return Promise.resolve()
  }
  return activeTimer(duration)
}

/**
 * A pending sleep with a magnitude awaiting its unit — the Laravel `Sleep` class. Build one via
 * {@link Sleep.for} and finish the chain with a unit method (`.seconds()`, `.milliseconds()`, …),
 * which returns the awaitable promise.
 */
export class Sleep {
  /** The unit-less magnitude captured by {@link Sleep.for}. */
  private readonly duration: number

  private constructor(duration: number) {
    this.duration = Math.max(0, duration)
  }

  /** Begin a sleep for the given (unit-less) duration — `Sleep.for(2).seconds()`. */
  static for(duration: number): Sleep {
    return new Sleep(duration)
  }

  /** Sleep until the given moment (a `Date` or an epoch-milliseconds timestamp). */
  static until(timestamp: Date | number): Promise<void> {
    const target = typeof timestamp === 'number' ? timestamp : timestamp.getTime()
    return engage(target - Date.now())
  }

  /** Sleep for the given number of seconds (Laravel's `Sleep::sleep`). */
  static sleep(seconds: number): Promise<void> {
    return Sleep.for(seconds).seconds()
  }

  /** Sleep for the given number of microseconds (Laravel's `Sleep::usleep`). */
  static usleep(microseconds: number): Promise<void> {
    return Sleep.for(microseconds).microseconds()
  }

  /** Interpret the duration as minutes and start sleeping. */
  minutes(): Promise<void> {
    return engage(this.duration * 60_000)
  }

  /** Alias of {@link minutes} for fluent single-unit reading: `Sleep.for(1).minute()`. */
  minute(): Promise<void> {
    return this.minutes()
  }

  /** Interpret the duration as seconds and start sleeping. */
  seconds(): Promise<void> {
    return engage(this.duration * 1000)
  }

  /** Alias of {@link seconds}: `Sleep.for(1).second()`. */
  second(): Promise<void> {
    return this.seconds()
  }

  /** Interpret the duration as milliseconds and start sleeping. */
  milliseconds(): Promise<void> {
    return engage(this.duration)
  }

  /** Alias of {@link milliseconds}: `Sleep.for(1).millisecond()`. */
  millisecond(): Promise<void> {
    return this.milliseconds()
  }

  /** Interpret the duration as microseconds and start sleeping. */
  microseconds(): Promise<void> {
    return engage(this.duration / 1000)
  }

  /** Alias of {@link microseconds}: `Sleep.for(1).microsecond()`. */
  microsecond(): Promise<void> {
    return this.microseconds()
  }

  /** Stay awake and record every requested duration instead of waiting (Laravel's `Sleep::fake`). */
  static fake(value = true): void {
    faking = value
    sequence = []
  }

  /** Return to real sleeping, clear the recorded sequence, and restore the default timer. */
  static restore(): void {
    faking = false
    sequence = []
    activeTimer = defaultTimer
  }

  /** Swap the timer implementation (the injectable seam used by the real sleep path). */
  static useTimer(timer: SleepTimer): void {
    activeTimer = timer
  }

  /**
   * Assert that a sleep matching `expected` (given the duration in milliseconds) was recorded
   * exactly `times` times while faking.
   */
  static assertSlept(expected: (milliseconds: number) => boolean, times = 1): void {
    const count = sequence.filter((milliseconds) => expected(milliseconds)).length
    if (count !== times) {
      throw new Error(`The expected sleep was found [${count}] times instead of [${times}].`)
    }
  }

  /** Assert that exactly `expected` sleeps were recorded while faking. */
  static assertSleptTimes(expected: number): void {
    const count = sequence.length
    if (count !== expected) {
      throw new Error(`Expected [${expected}] sleeps but found [${count}].`)
    }
  }

  /** Assert the exact recorded sequence of sleep durations (in milliseconds). */
  static assertSequence(milliseconds: readonly number[]): void {
    Sleep.assertSleptTimes(milliseconds.length)
    for (const [index, expected] of milliseconds.entries()) {
      const actual = sequence[index]!
      if (actual !== expected) {
        throw new Error(
          `Expected sleep duration of [${expected}ms] but actually slept for [${actual}ms].`,
        )
      }
    }
  }

  /** Assert that no sleeping was recorded while faking. */
  static assertNeverSlept(): void {
    Sleep.assertSleptTimes(0)
  }
}

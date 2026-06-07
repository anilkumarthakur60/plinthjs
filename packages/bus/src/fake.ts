/**
 * Testing helpers — a fake bus that records dispatched commands instead of running them, plus the
 * assertions to verify what was dispatched. The Laravel `Bus::fake()` /
 * `Illuminate\Support\Testing\Fakes\BusFake` equivalent.
 *
 * Substitute a {@link FakeBus} (via {@link fake}) for a real {@link Bus} in tests: every dispatch
 * variant records the command and resolves without invoking a handler, so the unit under test can
 * be checked with {@link FakeBus.assertDispatched}, {@link FakeBus.assertNotDispatched},
 * {@link FakeBus.assertDispatchedTimes} and {@link FakeBus.assertNothingDispatched}.
 */

import { PendingChain } from './chain'

import type { CommandClass, CommandQueue } from './bus'

/** A predicate narrowing which recorded commands of a class an assertion accepts. */
export type CommandPredicate<T> = (command: T) => boolean

/**
 * `FakeBus` — records dispatched commands without running their handlers, the Laravel `BusFake`
 * equivalent. Every `dispatch*` method appends to {@link FakeBus.dispatched} and returns a neutral
 * value (`undefined`), so no handler, middleware, or queue runs. Use the `assert*` methods to make
 * test expectations about what was dispatched.
 */
export class FakeBus {
  /** Every command seen by any dispatch variant, in order. The recorded-commands array. */
  readonly dispatched: object[] = []

  /**
   * Record `command` as dispatched and resolve without running a handler — the faked
   * `Bus::dispatch` / `dispatchNow`.
   */
  async dispatch<R = unknown>(command: object): Promise<R> {
    this.dispatched.push(command)
    return undefined as R
  }

  /** Record `command` as dispatched and resolve — the faked `Bus::dispatchNow`. */
  dispatchNow<R = unknown>(command: object): Promise<R> {
    return this.dispatch<R>(command)
  }

  /**
   * Record `command` as dispatched and return without running a handler — the faked
   * `Bus::dispatchSync`.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- R mirrors Bus.dispatchSync so the fake stays a drop-in replacement
  dispatchSync<R = unknown>(command: object): R {
    this.dispatched.push(command)
    return undefined as R
  }

  /** Record `command` as dispatched-to-queue and resolve — the faked `Bus::dispatchToQueue`. */
  async dispatchToQueue(command: object): Promise<void> {
    this.dispatched.push(command)
  }

  /**
   * Begin a command chain that, when dispatched, records each command through this fake in order —
   * the faked `Bus::chain([...])`. Lets chains be asserted with the same `assert*` methods.
   */
  chain(commands: readonly object[]): PendingChain {
    return new PendingChain(this, commands)
  }

  /** Accepted for drop-in parity with {@link Bus.useQueue}; the fake never pushes to a queue. */
  useQueue(_queue: CommandQueue): this {
    return this
  }

  /** All recorded commands that are instances of `type` and pass the optional `predicate`. */
  private matching<T extends object>(type: CommandClass<T>, predicate?: CommandPredicate<T>): T[] {
    const found = this.dispatched.filter((command): command is T => command instanceof type)
    return predicate ? found.filter((command) => predicate(command)) : found
  }

  /**
   * Assert at least one command of `type` (optionally matching `predicate`) was dispatched — the
   * `Bus::assertDispatched` equivalent. Throws when none matched.
   */
  assertDispatched<T extends object>(type: CommandClass<T>, predicate?: CommandPredicate<T>): void {
    const count = this.matching(type, predicate).length
    if (count === 0) {
      const suffix = predicate ? ' matching the given predicate' : ''
      throw new Error(`Expected [${type.name}]${suffix} to have been dispatched, but it was not.`)
    }
  }

  /**
   * Assert no command of `type` (optionally matching `predicate`) was dispatched — the
   * `Bus::assertNotDispatched` equivalent. Throws when one or more matched.
   */
  assertNotDispatched<T extends object>(
    type: CommandClass<T>,
    predicate?: CommandPredicate<T>,
  ): void {
    const count = this.matching(type, predicate).length
    if (count > 0) {
      const suffix = predicate ? ' matching the given predicate' : ''
      throw new Error(
        `Expected [${type.name}]${suffix} not to have been dispatched, but it was ${count} time(s).`,
      )
    }
  }

  /**
   * Assert exactly `times` commands of `type` were dispatched — the `Bus::assertDispatchedTimes`
   * equivalent. Throws when the count differs.
   */
  assertDispatchedTimes<T extends object>(type: CommandClass<T>, times: number): void {
    const count = this.matching(type).length
    if (count !== times) {
      throw new Error(
        `Expected [${type.name}] to have been dispatched ${times} time(s), but it was ${count} time(s).`,
      )
    }
  }

  /**
   * Assert no commands at all were dispatched — the `Bus::assertNothingDispatched` equivalent.
   * Throws when any command was recorded.
   */
  assertNothingDispatched(): void {
    if (this.dispatched.length > 0) {
      const names = this.dispatched.map((command) => command.constructor.name).join(', ')
      throw new Error(
        `Expected nothing to have been dispatched, but ${this.dispatched.length} command(s) were: [${names}].`,
      )
    }
  }
}

/** Create a {@link FakeBus} — the `Bus::fake()` convenience factory equivalent. */
export function fake(): FakeBus {
  return new FakeBus()
}

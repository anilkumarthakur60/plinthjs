/**
 * Command chaining — the Laravel `Bus::chain([...])` / `Illuminate\Bus\PendingChain` equivalent.
 *
 * A {@link PendingChain} holds an ordered list of commands and a dispatcher. Calling
 * {@link PendingChain.dispatch} runs each command through the dispatcher in order, awaiting one
 * before the next starts, and stops at the first throw — later commands do not run. The failing
 * command's error propagates (after any {@link PendingChain.catch} callback runs), matching how a
 * failed job halts a Laravel chain.
 */

/**
 * The slice of {@link Bus} a chain needs — just inline dispatch. Keeping this structural lets
 * `chain.ts` avoid a value import of `bus.ts` (and the module cycle that would create), while any
 * {@link Bus} still satisfies it.
 */
export interface ChainDispatcher {
  /** Dispatch a command to its handler inline and resolve with the result. */
  dispatch(command: object): Promise<unknown>
}

/** A callback invoked with the error that stopped the chain — the `chain()->catch()` equivalent. */
export type ChainCatchCallback = (error: unknown) => void | Promise<void>

/**
 * `PendingChain` — an ordered set of commands awaiting dispatch, the `Illuminate\Bus\PendingChain`
 * equivalent. Build it with {@link Bus.chain}; register an optional failure callback with
 * {@link PendingChain.catch}; then run it with {@link PendingChain.dispatch}.
 */
export class PendingChain {
  private readonly dispatcher: ChainDispatcher
  private readonly commands: readonly object[]
  private catchCallback?: ChainCatchCallback

  /**
   * @param dispatcher The bus each command is dispatched through.
   * @param commands   The commands to run, in order.
   */
  constructor(dispatcher: ChainDispatcher, commands: readonly object[]) {
    this.dispatcher = dispatcher
    this.commands = commands
  }

  /**
   * Register a callback to run if any command in the chain throws — the `chain()->catch()`
   * equivalent. The callback receives the error; the error still propagates from
   * {@link PendingChain.dispatch} afterwards. Chainable.
   */
  catch(callback: ChainCatchCallback): this {
    this.catchCallback = callback
    return this
  }

  /**
   * Run each command through the dispatcher in order, awaiting one before the next — the
   * `PendingChain::dispatch()` equivalent. Resolves with each command's result, in order, once the
   * whole chain completes. Stops at the first throw: later commands do not run, the registered
   * {@link PendingChain.catch} callback (if any) runs, and the error is rethrown.
   */
  async dispatch(): Promise<unknown[]> {
    const results: unknown[] = []
    for (const command of this.commands) {
      try {
        results.push(await this.dispatcher.dispatch(command))
      } catch (error) {
        if (this.catchCallback) await this.catchCallback(error)
        throw error
      }
    }
    return results
  }
}

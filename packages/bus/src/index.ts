/**
 * @plinthjs/bus — the Laravel `Illuminate\Bus` equivalent.
 *
 * A {@link Bus} dispatches command objects to handlers resolved by the command's constructor,
 * running each command through a middleware {@link Middleware} pipeline (reusing the
 * `Pipeline`-around-destination shape from @plinthjs/support) before the handler runs. Supports the
 * {@link SelfHandling} convention (a command's own `handle()` runs when nothing is registered),
 * per-command {@link HasMiddleware} pipes, synchronous dispatch, command chaining via
 * {@link PendingChain}, and an injectable {@link CommandQueue} seam. {@link FakeBus} records
 * dispatched commands for assertions in tests.
 */

import { Bus } from './bus'

/** The Plinth version this build of `bus` ships with. */
export const VERSION = '0.1.0'

/** Convenience factory mirroring how Laravel resolves the bus from the container. */
export function bus(): Bus {
  return new Bus()
}

export {
  Bus,
  type CommandClass,
  type CommandQueue,
  type Handler,
  type HasMiddleware,
  type Middleware,
  type SelfHandling,
} from './bus'
export { type ChainCatchCallback, type ChainDispatcher, PendingChain } from './chain'
export { type CommandPredicate, fake, FakeBus } from './fake'
// Batches live in @plinthjs/queue (one implementation, shared); re-exported here so `Bus::batch`
// callers can import everything batch-shaped from the bus package, like Laravel's Bus facade.
export {
  ArrayBatchRepository,
  Batch,
  type BatchCatchCallback,
  type BatchFinallyCallback,
  type BatchRepository,
  type BatchThenCallback,
} from '@plinthjs/queue'

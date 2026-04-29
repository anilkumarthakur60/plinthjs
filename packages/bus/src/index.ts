/**
 * @mason/bus — the Laravel `Illuminate\Bus` equivalent.
 *
 * A {@link Bus} dispatches command objects to handlers resolved by the command's constructor,
 * running each command through a middleware {@link Middleware} pipeline (reusing the
 * `Pipeline`-around-destination shape from @mason/support) before the handler runs. Supports the
 * {@link SelfHandling} convention (a command's own `handle()` runs when nothing is registered),
 * synchronous dispatch, and a queued stub that records commands for a future queue worker.
 */

import { Bus } from './bus'

/** The Mason version this build of `bus` ships with. */
export const VERSION = '0.1.0'

/** Convenience factory mirroring how Laravel resolves the bus from the container. */
export function bus(): Bus {
  return new Bus()
}

export {
  Bus,
  type CommandClass,
  type Handler,
  type Middleware,
  type SelfHandling,
} from './bus'

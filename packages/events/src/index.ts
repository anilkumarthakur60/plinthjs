/**
 * @mason/events — the event dispatcher.
 *
 * Listeners, one-shot listeners, wildcard event names, propagation halting, and self-registering
 * subscribers. The Laravel `Illuminate\Events` equivalent. Depends only on `@mason/support`.
 */

/** The Mason version this build of `events` ships with. */
export const VERSION = '0.1.0'

export {
  Dispatcher,
  type EventListener,
  type Listener,
  type Subscriber,
  type WildcardListener,
} from './dispatcher'

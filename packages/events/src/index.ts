/**
 * @plinthjs/events — the event dispatcher.
 *
 * Listeners, one-shot listeners, wildcard event names, propagation halting, self-registering
 * subscribers, deferred (`push`/`flush`) events, queued (`ShouldQueue`) listeners over an injectable
 * queue seam, and a recording fake for tests. The Laravel `Illuminate\Events` equivalent. Depends
 * only on `@plinthjs/support`.
 */

/** The Plinth version this build of `events` ships with. */
export const VERSION = '0.1.0'

export {
  Dispatcher,
  type EventListener,
  type Listener,
  type QueuedEventListener,
  type QueuedListenerJob,
  queued,
  type QueueSeam,
  runInlineQueue,
  SHOULD_QUEUE,
  type Subscriber,
  type WildcardListener,
} from './dispatcher'
export { type DispatchedPredicate, FakeDispatcher, type RecordedEvent } from './fake'

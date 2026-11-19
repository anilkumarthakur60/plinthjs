/**
 * @plinthjs/broadcasting.
 *
 * The event-broadcasting abstraction: the {@link Channel} family (public / {@link PrivateChannel} /
 * {@link PresenceChannel}, each with a wire {@link Channel.name}), the {@link ShouldBroadcast} /
 * {@link ShouldBroadcastNow} event contracts with the {@link eventName} / {@link eventPayload}
 * helpers, the {@link Broadcaster} drivers ({@link LogBroadcaster}, {@link NullBroadcaster}, and the
 * recording {@link BroadcastFake} / {@link ArrayBroadcaster} with assertions), the
 * {@link ChannelRegistry} that authorizes `{param}` channel patterns, the {@link BroadcastManager}
 * that resolves named drivers, and the {@link broadcast} orchestration that drives an event end to
 * end. Depends only on `@plinthjs/support`.
 */

/** The Plinth version this build of `broadcasting` ships with. */
export const VERSION = '0.1.0'

export {
  Channel,
  channel,
  PresenceChannel,
  presenceChannel,
  PrivateChannel,
  privateChannel,
  toChannelArray,
} from './channel'
export {
  ArrayBroadcaster,
  BroadcastFake,
  type Broadcaster,
  type BroadcastPredicate,
  type BroadcastSink,
  broadcastNow,
  eventChannels,
  eventName,
  eventPayload,
  type EventOrPredicate,
  isShouldBroadcast,
  isShouldBroadcastNow,
  LogBroadcaster,
  NullBroadcaster,
  type RecordedBroadcast,
  WebSocketBroadcaster,
  type WebSocketPublisher,
  SHOULD_BROADCAST_NOW,
  type ShouldBroadcast,
  type ShouldBroadcastNow,
} from './broadcaster'
export {
  type Authenticatable,
  type AuthorizationResult,
  broadcast,
  type BroadcastJob,
  type BroadcasterFactory,
  type BroadcastQueue,
  BroadcastManager,
  type BroadcastManagerOptions,
  type ChannelAuthCallback,
  type ChannelParameters,
  ChannelRegistry,
} from './manager'

/**
 * @plinthjs/redis - a dependency-free Redis client speaking RESP over `node:net`, the Plinth equivalent
 * of a conventional Redis integration.
 *
 * The package implements the Redis wire protocol itself: {@link encodeCommand}/{@link RespParser}
 * are the socket-free RESP codec; {@link RedisConnection} drives a single connection (over a
 * structural {@link SocketLike} seam so it is fully testable with a fake socket); and
 * {@link RedisManager} resolves named connections the way `Redis::connection()` does. The only
 * runtime dependencies are Node built-ins (`node:net`) and `@plinthjs/support`.
 */

/** The Plinth version this build of `redis` ships with. */
export const VERSION = '0.1.0'

export { encodeCommand, RedisError, RespParser, toText } from './resp'
export type { RedisReply, RespMap } from './resp'

export { asInteger, asRecord, asStringArray, asStringOrNull, RedisConnection } from './connection'
export type {
  GetExOptions,
  HscanPage,
  InsertPosition,
  ListDirection,
  LposOptions,
  MatchCountOptions,
  MessageHandler,
  PMessageHandler,
  RedisConnectionConfig,
  ScanOptions,
  ScanPage,
  ServerTime,
  SetOptions,
  SocketFactory,
  SocketLike,
  SscanPage,
  StreamEntry,
  StreamMessages,
  XReadOptions,
  ZAddEntry,
  ZAddOptions,
  ZMember,
  ZRangeByScoreOptions,
  ZRangeLimit,
  ZRangeOptions,
  ZscanPage,
  ZStoreOptions,
} from './connection'

export { RedisManager } from './manager'
export type { ConnectionFactory, RedisManagerOptions } from './manager'

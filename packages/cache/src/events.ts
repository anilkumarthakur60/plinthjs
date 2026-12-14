/**
 * Cache events. A {@link Repository} given an
 * {@link CacheEventDispatcher} announces every hit, miss, write, forget, and flush with these small
 * event classes, mirroring the conventional names and fields (`storeName`, `key`, `value`, `seconds`).
 * When no dispatcher is configured the repository skips event construction entirely, so the seam
 * adds zero overhead unless it is used.
 */

/**
 * The dispatcher seam a {@link Repository} announces cache events through - the, reduced to the single method caching needs.
 * `@plinthjs/events` satisfies it structurally; so does any `{ dispatch }` object.
 */
export interface CacheEventDispatcher {
  /** Deliver one cache event object to whatever listeners the host application wired up. */
  dispatch(event: object): void
}

/**
 * The base cache event. Carries the name of
 * the store the operation ran against (when known) and the key it touched.
 */
export abstract class CacheEvent {
  /**
   * @param storeName The configured name of the store (`'array'`, `'file'`, …), or `undefined`
   *                  when the repository was built outside a {@link CacheManager}.
   * @param key       The cache key the operation targeted.
   */
  constructor(
    readonly storeName: string | undefined,
    readonly key: string,
  ) {}
}

/** Fired when a `get` finds a live value. */
export class CacheHit extends CacheEvent {
  /**
   * @param storeName {@inheritDoc CacheEvent}
   * @param key       The key that was found.
   * @param value     The value that was retrieved.
   */
  constructor(
    storeName: string | undefined,
    key: string,
    readonly value: unknown,
  ) {
    super(storeName, key)
  }
}

/** Fired when a `get` misses (absent or expired) - the `CacheMissed` equivalent. */
export class CacheMissed extends CacheEvent {}

/** Fired when a value is stored successfully - the `KeyWritten` equivalent. */
export class KeyWritten extends CacheEvent {
  /**
   * @param storeName {@inheritDoc CacheEvent}
   * @param key       The key that was written.
   * @param value     The value that was written.
   * @param seconds   The TTL the key was stored with, or `undefined` for a forever write.
   */
  constructor(
    storeName: string | undefined,
    key: string,
    readonly value: unknown,
    readonly seconds?: number,
  ) {
    super(storeName, key)
  }
}

/** Fired when a store rejects a write - the `KeyWriteFailed` equivalent. */
export class KeyWriteFailed extends CacheEvent {
  /**
   * @param storeName {@inheritDoc CacheEvent}
   * @param key       The key that failed to write.
   * @param value     The value that would have been written.
   * @param seconds   The TTL the write was attempted with, or `undefined` for a forever write.
   */
  constructor(
    storeName: string | undefined,
    key: string,
    readonly value: unknown,
    readonly seconds?: number,
  ) {
    super(storeName, key)
  }
}

/** Fired when a key is removed - the `KeyForgotten` equivalent. */
export class KeyForgotten extends CacheEvent {}

/** Fired when the whole store is flushed - the `CacheFlushed` equivalent (no key applies). */
export class CacheFlushed {
  /** @param storeName The configured name of the store that was flushed, when known. */
  constructor(readonly storeName: string | undefined) {}
}

/** Fired just before a key is read - the `RetrievingKey` equivalent. */
export class RetrievingKey extends CacheEvent {}

/** Fired just before several keys are read at once - the `RetrievingManyKeys` equivalent. */
export class RetrievingManyKeys {
  /**
   * @param storeName The configured name of the store, when known.
   * @param keys      The keys about to be read.
   */
  constructor(
    readonly storeName: string | undefined,
    readonly keys: readonly string[],
  ) {}
}

/** Fired just before a value is written - the `WritingKey` equivalent. */
export class WritingKey extends CacheEvent {
  /**
   * @param storeName {@inheritDoc CacheEvent}
   * @param key       The key about to be written.
   * @param value     The value about to be written.
   * @param seconds   The TTL it will be stored with, or `undefined` for a forever write.
   */
  constructor(
    storeName: string | undefined,
    key: string,
    readonly value: unknown,
    readonly seconds?: number,
  ) {
    super(storeName, key)
  }
}

/** Fired just before several values are written at once - the `WritingManyKeys` equivalent. */
export class WritingManyKeys {
  /**
   * @param storeName The configured name of the store, when known.
   * @param keys      The keys about to be written.
   * @param values    The values about to be written, in the same order.
   * @param seconds   The TTL they will be stored with, or `undefined` for forever.
   */
  constructor(
    readonly storeName: string | undefined,
    readonly keys: readonly string[],
    readonly values: readonly unknown[],
    readonly seconds?: number,
  ) {}
}

/** Fired just before a key is removed - the `ForgettingKey` equivalent. */
export class ForgettingKey extends CacheEvent {}

/** Fired when removing a key did not remove anything - the `KeyForgetFailed` equivalent. */
export class KeyForgetFailed extends CacheEvent {}

/** Fired just before the whole store is flushed - the `CacheFlushing` equivalent. */
export class CacheFlushing {
  /** @param storeName The configured name of the store about to be flushed, when known. */
  constructor(readonly storeName: string | undefined) {}
}

/** Fired when a `failover` store skips a store that threw - the `CacheFailedOver` equivalent. */
export class CacheFailedOver {
  /**
   * @param storeName The name of the failover store, when known.
   * @param exception What the skipped store threw.
   */
  constructor(
    readonly storeName: string | undefined,
    readonly exception: unknown,
  ) {}
}

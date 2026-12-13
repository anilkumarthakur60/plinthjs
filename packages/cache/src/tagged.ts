/**
 * Tagged cache. Tagging lets a
 * group of entries be invalidated together without tracking every key: each tag carries an opaque
 * version id, the cache key for a tagged write is derived from the *current* versions of its tags,
 * and {@link TaggedCache.flush} simply re-versions the tags so every previously written key becomes
 * unreachable. Entries under other tag sets keep their own versions and are left untouched.
 *
 * {@link TaggedCache} extends {@link Repository}, so it inherits the full ergonomic surface
 * (`remember`, `pull`, `putMany`, `many`, …) for free - every helper routes through the overridden
 * key-namespacing primitives and is therefore automatically scoped to the tag set.
 */

import { createHash, randomBytes } from 'node:crypto'

import { Repository, setTaggedCacheFactory } from './repository'

import type { Store } from './store'

/**
 * `TagSet`. Owns the version id of each tag in a set and
 * computes the namespace those versions form. Resetting a tag mints a fresh id (stored `forever`),
 * which is how a tagged flush invalidates everything previously written under it.
 */
export class TagSet {
  /**
   * @param store The backing {@link Store} the tag version ids live in.
   * @param names The tag names in this set; their versions jointly form the namespace.
   */
  constructor(
    private readonly store: Store,
    private readonly names: string[],
  ) {}

  /** The tag names backing this set. The `TagSet::getNames` equivalent. */
  getNames(): string[] {
    return this.names
  }

  /**
   * Reset the version of every tag in the set - the `TagSet::reset` equivalent. Called by a tagged
   * flush: minting new ids leaves every previously derived cache key pointing at a stale namespace.
   */
  async reset(): Promise<void> {
    for (const name of this.names) {
      await this.resetTag(name)
    }
  }

  /**
   * Return the current version id for `name`, seeding a fresh one (stored forever) when the tag has
   * never been used. The `TagSet::tagId` equivalent.
   */
  async tagId(name: string): Promise<string> {
    const existing = await this.store.get<string>(this.tagKey(name))
    if (existing !== null) return existing
    return this.resetTag(name)
  }

  /** Mint and persist a brand-new version id for `name`. The `TagSet::resetTag` equivalent. */
  async resetTag(name: string): Promise<string> {
    const id = randomBytes(20).toString('hex')
    await this.store.forever(this.tagKey(name), id)
    return id
  }

  /** The current version ids of every tag in the set. The `TagSet::tagIds` equivalent. */
  async tagIds(): Promise<string[]> {
    const ids: string[] = []
    for (const name of this.names) {
      ids.push(await this.tagId(name))
    }
    return ids
  }

  /**
   * The namespace formed by joining the set's current tag versions - the `TagSet::getNamespace`
   * equivalent. Any change to a member tag's version yields a different namespace.
   */
  async getNamespace(): Promise<string> {
    const ids = await this.tagIds()
    return ids.join('|')
  }

  /** The store key a tag's version id is held under. The `TagSet::tagKey` equivalent. */
  tagKey(name: string): string {
    return `tag:${name}:key`
  }
}

/**
 * `TaggedCache`. A {@link Repository} whose key
 * primitives are namespaced by a {@link TagSet}: every read/write is rewritten through
 * {@link TaggedCache.taggedItemKey} so it only ever sees entries belonging to the tag set, and
 * {@link TaggedCache.flush} re-versions the tags instead of clearing the whole store.
 */
export class TaggedCache extends Repository {
  /**
   * @param store  The shared backing {@link Store}.
   * @param tagSet The {@link TagSet} every key is namespaced under.
   */
  constructor(
    store: Store,
    private readonly tagSet: TagSet,
  ) {
    super(store)
  }

  /** The {@link TagSet} this cache is scoped to. */
  getTags(): TagSet {
    return this.tagSet
  }

  /** Reads (including `remember` and `get`) are namespaced through the tag set. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- must match the base signature
  protected override async lookup<T>(
    key: string,
    announce = true,
  ): Promise<{ hit: boolean; value: T | null }> {
    return super.lookup<T>(await this.taggedItemKey(key), announce)
  }

  /** {@inheritDoc Repository.put} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  override async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return super.put(await this.taggedItemKey(key), value, ttlSeconds)
  }

  /** {@inheritDoc Repository.add} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  override async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return super.add(await this.taggedItemKey(key), value, ttlSeconds)
  }

  /** {@inheritDoc Repository.forever} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  override async forever<T>(key: string, value: T): Promise<boolean> {
    return super.forever(await this.taggedItemKey(key), value)
  }

  /** {@inheritDoc Repository.forget} */
  override async forget(key: string): Promise<boolean> {
    return super.forget(await this.taggedItemKey(key))
  }

  /** {@inheritDoc Repository.has} */
  override async has(key: string): Promise<boolean> {
    return super.has(await this.taggedItemKey(key))
  }

  /** {@inheritDoc Repository.increment} */
  override async increment(key: string, by = 1): Promise<number> {
    return super.increment(await this.taggedItemKey(key), by)
  }

  /** {@inheritDoc Repository.decrement} */
  override async decrement(key: string, by = 1): Promise<number> {
    return super.decrement(await this.taggedItemKey(key), by)
  }

  /** {@inheritDoc Repository.touch} */
  override async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    return super.touch(await this.taggedItemKey(key), ttlSeconds)
  }

  /**
   * Invalidate only the entries written under this tag set - the `TaggedCache::flush` equivalent.
   * Re-versions every member tag so all keys derived from the old namespace are orphaned; entries
   * under other tags (and untagged entries) are untouched.
   */
  override async flush(): Promise<boolean> {
    await this.tagSet.reset()
    return true
  }

  /**
   * Map a caller-facing key to its fully namespaced store key - the `TaggedCache::taggedItemKey`
   * equivalent. The tag set's current namespace is hashed (so the prefix stays a fixed length
   * regardless of how many tags participate) and prepended to the key.
   */
  async taggedItemKey(key: string): Promise<string> {
    const namespace = await this.tagSet.getNamespace()
    return `${createHash('sha1').update(namespace).digest('hex')}:${key}`
  }
}

// Break the runtime cycle: `repository.ts` keeps only a type-only reference to `TaggedCache` and
// receives the concrete factory here, so the sole runtime edge is `tagged → repository`.
setTaggedCacheFactory((store, names) => new TaggedCache(store, new TagSet(store, names)))

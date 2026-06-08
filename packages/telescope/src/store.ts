/**
 * The entry-store seam — the Laravel Telescope `EntriesRepository` equivalent. A store is where
 * recorded {@link Entry} objects live: the recorder ({@link Telescope}) writes batches to it with
 * {@link EntryStore.store}, and tooling reads them back with {@link EntryStore.get} /
 * {@link EntryStore.find}. Exposed as an interface so an in-memory array (the shipped
 * {@link ArrayEntryStore}), a database, or a test spy all satisfy it.
 *
 * The shipped {@link ArrayEntryStore} is the in-process `Illuminate\Telescope` array-repository
 * equivalent — synchronous, non-persistent, and the workhorse for tests and the array driver.
 */

import type { Entry, EntryFilter } from './entry'

/**
 * Persists and queries recorded {@link Entry} objects — the Laravel Telescope `EntriesRepository`
 * equivalent. The recorder appends batches via {@link store}; consumers read them back with
 * {@link get} / {@link find}; {@link prune} and {@link clear} reclaim space.
 */
export interface EntryStore {
  /**
   * Append `entries` to the store, in order. Called once per recorded entry (or batch of them) by
   * the recorder. The Laravel Telescope `EntriesRepository::store` equivalent.
   */
  store(entries: Entry[]): void
  /**
   * Return stored entries, most recent first, optionally narrowed by `filter`. With no filter every
   * entry is returned. The Laravel Telescope `EntriesRepository::get` equivalent.
   */
  get(filter?: EntryFilter): Entry[]
  /** Find a single entry by its {@link Entry.id}, or `undefined` when none matches. */
  find(id: string): Entry | undefined
  /**
   * Remove every entry recorded strictly before the `before` instant (epoch milliseconds), returning
   * how many were removed. The Laravel Telescope `EntriesRepository::prune` equivalent.
   */
  prune(before: number): number
  /** Remove every entry. The Laravel Telescope `telescope:clear` equivalent. */
  clear(): void
}

/**
 * `ArrayEntryStore` — the in-memory Laravel Telescope array-repository equivalent. Holds entries in a
 * plain array in insertion order and answers queries by scanning it. Purely in-process and
 * non-persistent, it is the default store for the recorder and the backbone of the test suite.
 */
export class ArrayEntryStore implements EntryStore {
  /** Every stored entry, in insertion (chronological) order. */
  private readonly entries: Entry[] = []

  /** {@inheritDoc EntryStore.store} */
  store(entries: Entry[]): void {
    this.entries.push(...entries)
  }

  /** {@inheritDoc EntryStore.get} */
  get(filter?: EntryFilter): Entry[] {
    // Walk newest-to-oldest so the result is reverse-chronological, matching Telescope's listing.
    let result: Entry[] = []
    for (let i = this.entries.length - 1; i >= 0; i--) {
      result.push(this.entries[i]!)
    }
    if (filter !== undefined) {
      result = result.filter((entry) => matches(entry, filter))
      if (filter.limit !== undefined) {
        result = result.slice(0, filter.limit)
      }
    }
    return result
  }

  /** {@inheritDoc EntryStore.find} */
  find(id: string): Entry | undefined {
    return this.entries.find((entry) => entry.id === id)
  }

  /** {@inheritDoc EntryStore.prune} */
  prune(before: number): number {
    let removed = 0
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i]!.createdAt < before) {
        this.entries.splice(i, 1)
        removed++
      }
    }
    return removed
  }

  /** {@inheritDoc EntryStore.clear} */
  clear(): void {
    this.entries.length = 0
  }
}

/** Whether `entry` satisfies every supplied (non-`limit`) criterion of `filter`. */
function matches(entry: Entry, filter: EntryFilter): boolean {
  if (filter.type !== undefined && entry.type !== filter.type) return false
  if (filter.batchId !== undefined && entry.batchId !== filter.batchId) return false
  if (filter.tag !== undefined && !entry.tags.includes(filter.tag)) return false
  return true
}

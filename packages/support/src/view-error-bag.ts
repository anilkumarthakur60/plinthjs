/**
 * `ViewErrorBag` — the named-bag container handed to views, mirroring Laravel's
 * `Illuminate\Support\ViewErrorBag`. Holds one {@link MessageBag} per name; {@link getBag} never
 * returns `undefined` (an absent name yields a fresh empty bag), and the message helpers
 * (`count`, `any`, `first`, `has`, `all`) proxy to the `default` bag.
 */
import { MessageBag } from './message-bag'

export class ViewErrorBag {
  /** The named view error bags. */
  private readonly bags: Record<string, MessageBag> = {}

  /** Determine whether a bag is registered under `key`. */
  hasBag(key = 'default'): boolean {
    return Object.hasOwn(this.bags, key)
  }

  /** The bag registered under `key` — or a fresh empty bag, never `undefined`. */
  getBag(key: string): MessageBag {
    return this.bags[key] ?? new MessageBag()
  }

  /** All named bags (a copy of the record). */
  getBags(): Record<string, MessageBag> {
    return { ...this.bags }
  }

  /** Register a bag under `key`. */
  put(key: string, bag: MessageBag): this {
    this.bags[key] = bag
    return this
  }

  /** Determine whether the default bag has any messages. */
  any(): boolean {
    return this.count() > 0
  }

  /** The number of messages in the default bag. */
  count(): number {
    return this.getBag('default').count()
  }

  /** Proxy of {@link MessageBag.first} on the default bag. */
  first(key?: string | null, format?: string): string {
    return this.getBag('default').first(key, format)
  }

  /** Proxy of {@link MessageBag.has} on the default bag. */
  has(key?: string | readonly string[] | null): boolean {
    return this.getBag('default').has(key)
  }

  /** Proxy of {@link MessageBag.all} on the default bag. */
  all(format?: string): string[] {
    return this.getBag('default').all(format)
  }
}

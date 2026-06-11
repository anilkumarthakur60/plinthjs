/**
 * `MessageBag` — the keyed error-message container, mirroring Laravel's
 * `Illuminate\Support\MessageBag`. Messages are deduplicated per key, retrievable with wildcard
 * keys (`field.*`), and formattable via `:message` / `:key` placeholders.
 */
import { Str } from './str'

/** Accepted constructor/merge input: one message or a list per key. */
export type MessageBagInput = Record<string, string | readonly string[]>

export class MessageBag {
  /** All of the registered messages, keyed by field. */
  private records: Record<string, string[]> = {}

  /** Default format for message output. */
  private format = ':message'

  constructor(messages: MessageBagInput = {}) {
    for (const [key, val] of Object.entries(messages)) {
      const list = typeof val === 'string' ? [val] : val
      this.records[key] = [...new Set(list)]
    }
  }

  /** The keys present in the bag. */
  keys(): string[] {
    return Object.keys(this.records)
  }

  /** Append a message under `key` (ignored when that exact key/message pair already exists). */
  add(key: string, message: string): this {
    if (this.isUnique(key, message)) {
      ;(this.records[key] ??= []).push(message)
    }
    return this
  }

  /** {@link add} the message only when `condition` is true. */
  addIf(condition: boolean, key: string, message: string): this {
    return condition ? this.add(key, message) : this
  }

  /** Determine whether the key/message combination is not yet present. */
  private isUnique(key: string, message: string): boolean {
    return !this.records[key]?.includes(message)
  }

  /** Merge another bag (or raw message record) into this one, concatenating per-key lists. */
  merge(messages: MessageBag | MessageBagInput): this {
    const incoming = messages instanceof MessageBag ? messages.getMessages() : messages
    for (const [key, val] of Object.entries(incoming)) {
      const list = typeof val === 'string' ? [val] : val
      this.records[key] = [...(this.records[key] ?? []), ...list]
    }
    return this
  }

  /**
   * Determine whether messages exist for *all* of the given keys (wildcards like `field.*`
   * supported). With no key, reports whether the bag has any messages at all.
   */
  has(key?: string | readonly string[] | null): boolean {
    if (this.isEmpty()) return false
    if (key === undefined || key === null) return this.any()

    const keys = typeof key === 'string' ? [key] : key
    return keys.every((candidate) => this.first(candidate) !== '')
  }

  /** Determine whether messages exist for *any* of the given keys. */
  hasAny(keys: string | readonly string[] = []): boolean {
    if (this.isEmpty()) return false

    const list = typeof keys === 'string' ? [keys] : keys
    return list.some((key) => this.has(key))
  }

  /** Determine whether messages are missing for all of the given keys. */
  missing(key: string | readonly string[]): boolean {
    return !this.hasAny(key)
  }

  /** The first message for `key` (wildcards supported) — or the bag's first message with no key. */
  first(key?: string | null, format?: string): string {
    const messages = key === undefined || key === null ? this.all(format) : this.get(key, format)
    if (Array.isArray(messages)) return messages[0] ?? ''

    const firstList = Object.values(messages)[0]
    return firstList?.[0] ?? ''
  }

  /**
   * All messages for `key`. An exact key yields its (formatted) list; a wildcard key (`field.*`)
   * yields a record of every matching key's formatted list; a miss yields `[]`.
   */
  get(key: string, format?: string): string[] | Record<string, string[]> {
    const exact = this.records[key]
    if (exact !== undefined) {
      return this.transform(exact, this.checkFormat(format), key)
    }

    if (key.includes('*')) {
      const matches: Record<string, string[]> = {}
      for (const [recordKey, messages] of Object.entries(this.records)) {
        if (Str.is(key, recordKey)) {
          matches[recordKey] = this.transform(messages, this.checkFormat(format), recordKey)
        }
      }
      return matches
    }

    return []
  }

  /** Every message in the bag as a flat (formatted) list. */
  all(format?: string): string[] {
    const resolved = this.checkFormat(format)
    const all: string[] = []
    for (const [key, messages] of Object.entries(this.records)) {
      all.push(...this.transform(messages, resolved, key))
    }
    return all
  }

  /** Every distinct (formatted) message in the bag. */
  unique(format?: string): string[] {
    return [...new Set(this.all(format))]
  }

  /** Remove all messages for `key`. */
  forget(key: string): this {
    this.records = Object.fromEntries(
      Object.entries(this.records).filter(([recordKey]) => recordKey !== key),
    )
    return this
  }

  /** Apply `format`, replacing the `:message` and `:key` placeholders. */
  private transform(messages: readonly string[], format: string, messageKey: string): string[] {
    if (format === ':message') return [...messages]
    return messages.map((message) =>
      format.replaceAll(':message', message).replaceAll(':key', messageKey),
    )
  }

  /** Resolve the effective format (empty/absent → the bag default). */
  private checkFormat(format?: string): string {
    return format !== undefined && format !== '' ? format : this.format
  }

  /** The raw messages, keyed by field (a copy). */
  messages(): Record<string, string[]> {
    const out: Record<string, string[]> = {}
    for (const [key, list] of Object.entries(this.records)) {
      out[key] = [...list]
    }
    return out
  }

  /** Alias of {@link messages} (Laravel keeps both). */
  getMessages(): Record<string, string[]> {
    return this.messages()
  }

  /** The default message format. */
  getFormat(): string {
    return this.format
  }

  /** Set the default message format. */
  setFormat(format = ':message'): this {
    this.format = format
    return this
  }

  /** Determine whether the bag has no messages. */
  isEmpty(): boolean {
    return !this.any()
  }

  /** Determine whether the bag has any messages. */
  isNotEmpty(): boolean {
    return this.any()
  }

  /** Determine whether the bag has any messages. */
  any(): boolean {
    return this.count() > 0
  }

  /** The total number of messages across all keys. */
  count(): number {
    let total = 0
    for (const messages of Object.values(this.records)) {
      total += messages.length
    }
    return total
  }

  /** JSON representation — the raw message record (`JSON.stringify` calls this). */
  toJSON(): Record<string, string[]> {
    return this.messages()
  }
}

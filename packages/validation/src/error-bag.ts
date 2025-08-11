/**
 * The error bag — the `Illuminate\Support\MessageBag` equivalent that a {@link Validator}
 * accumulates failures into. Messages are grouped per field, preserving the order in which
 * they were added, so `first()` returns the earliest failure for a field just like Laravel.
 */
export class ErrorBag {
  /** Field → ordered list of failure messages. */
  private readonly messages = new Map<string, string[]>()

  /**
   * Record a failure message for a field. Mirrors `MessageBag::add()` — appends to the field's
   * existing messages rather than replacing them.
   */
  add(field: string, message: string): this {
    const existing = this.messages.get(field)
    if (existing) {
      existing.push(message)
    } else {
      this.messages.set(field, [message])
    }
    return this
  }

  /**
   * Whether the bag holds at least one message for `field`. Mirrors `MessageBag::has()`.
   */
  has(field: string): boolean {
    const list = this.messages.get(field)
    return list !== undefined && list.length > 0
  }

  /**
   * The first message for `field`, or — when `field` is omitted — the first message of the
   * first field that has any. Returns `''` when nothing matches, like `MessageBag::first()`.
   */
  first(field?: string): string {
    if (field !== undefined) {
      return this.messages.get(field)?.[0] ?? ''
    }
    for (const list of this.messages.values()) {
      if (list.length > 0) return list[0]!
    }
    return ''
  }

  /**
   * Every message recorded for `field`, in insertion order. Returns an empty array when the
   * field is clean. Mirrors `MessageBag::get()`.
   */
  get(field: string): string[] {
    const list = this.messages.get(field)
    return list ? [...list] : []
  }

  /**
   * Every message in the bag as a plain `field → messages` record. Mirrors
   * `MessageBag::toArray()` / `messages()`.
   */
  all(): Record<string, string[]> {
    const out: Record<string, string[]> = {}
    for (const [field, list] of this.messages) {
      out[field] = [...list]
    }
    return out
  }

  /**
   * Every field name that currently holds at least one message. Mirrors `MessageBag::keys()`.
   */
  keys(): string[] {
    return [...this.messages.keys()]
  }

  /** Whether the bag holds no messages at all. Mirrors `MessageBag::isEmpty()`. */
  isEmpty(): boolean {
    return this.messages.size === 0
  }

  /** Whether the bag holds at least one message. Mirrors `MessageBag::isNotEmpty()`. */
  isNotEmpty(): boolean {
    return !this.isEmpty()
  }

  /** The total number of messages across every field. Mirrors `MessageBag::count()`. */
  count(): number {
    let total = 0
    for (const list of this.messages.values()) total += list.length
    return total
  }
}

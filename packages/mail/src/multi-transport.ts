/**
 * `FailoverTransport` and `RoundRobinTransport` - combine several transports.
 *
 * Failover tries them in order and uses the first that accepts the message; a transport that
 * failed is skipped for `retryAfter` seconds so a dead service is not retried on every message.
 * Round robin spreads messages across them, starting at a random one and moving to the next for
 * each message, and skips a failed one the same way. A message that is invalid before it reaches any
 * service (no sender, no recipients) is thrown at once, as every transport would refuse it.
 */

import type { EmailMessage } from './mailable'
import type { SentMessage, Transport } from './transport'

/** Options shared by {@link FailoverTransport} and {@link RoundRobinTransport}. */
export interface MultiTransportOptions {
  /** Seconds a failed transport is skipped for. Defaults to `60`. */
  retryAfter?: number
  /** Current time in epoch milliseconds. */
  now?: () => number
  /** Called with whatever a transport threw before the next one is tried. */
  onFailure?: (error: unknown, index: number) => void
}

/** Every transport failed (or is being skipped). `causes` holds what each threw, in order. */
export class AllTransportsFailedError extends Error {
  readonly causes: unknown[]
  constructor(causes: unknown[]) {
    super(
      causes.length === 0
        ? 'All mail transports are unavailable.'
        : `All mail transports failed. Last error: ${causes.at(-1) instanceof Error ? (causes.at(-1) as Error).message : String(causes.at(-1))}`,
    )
    this.name = 'AllTransportsFailedError'
    this.causes = causes
  }
}

/**
 * Whether to move on to the next transport. Any failure of the service (unreachable, bad
 * credentials, refused) counts, as that is what a backup is for; only a message that is invalid
 * before it reaches any service (no sender, no recipients, a bad address) is thrown straight away,
 * since every transport would refuse it too.
 */
function isOutage(error: unknown): boolean {
  return !(error instanceof Error && /^(Invalid|A message needs)/.test(error.message))
}

abstract class MultiTransport implements Transport {
  protected readonly retryAfterMs: number
  protected readonly now: () => number
  private readonly downUntil = new Map<number, number>()

  constructor(
    protected readonly transports: readonly Transport[],
    protected readonly options: MultiTransportOptions = {},
  ) {
    if (transports.length === 0) throw new Error('At least one transport is needed.')
    this.retryAfterMs = (options.retryAfter ?? 60) * 1000
    this.now = options.now ?? Date.now
  }

  /** The order in which to try the transports for the next message. */
  protected abstract order(): number[]

  async send(message: EmailMessage): Promise<SentMessage> {
    const causes: unknown[] = []
    const order = this.order()
    // If everything is marked down, try them all anyway rather than failing without trying.
    const available = order.filter((i) => (this.downUntil.get(i) ?? 0) <= this.now())
    for (const index of available.length > 0 ? available : order) {
      try {
        return await this.transports[index]!.send(message)
      } catch (error) {
        this.options.onFailure?.(error, index)
        if (!isOutage(error)) throw error
        this.downUntil.set(index, this.now() + this.retryAfterMs)
        causes.push(error)
      }
    }
    throw new AllTransportsFailedError(causes)
  }
}

export class FailoverTransport extends MultiTransport {
  protected order(): number[] {
    return this.transports.map((_, i) => i)
  }
}

export class RoundRobinTransport extends MultiTransport {
  private next: number

  constructor(
    transports: readonly Transport[],
    options: MultiTransportOptions & { start?: number } = {},
  ) {
    super(transports, options)
    this.next = options.start ?? Math.floor(Math.random() * transports.length)
  }

  protected order(): number[] {
    const start = this.next
    this.next = (this.next + 1) % this.transports.length
    return this.transports.map((_, i) => (start + i) % this.transports.length)
  }
}

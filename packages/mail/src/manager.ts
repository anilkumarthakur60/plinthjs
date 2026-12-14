/**
 * The `MailManager`. It resolves named mailers to
 * {@link Mailer} instances (building each on first use and caching it) and tracks a default,
 * mirroring the usual `Mail::mailer('postmark')` / `Mail::driver()` surface and the shape of
 * Plinth's `CacheManager`.
 *
 * Mailers are defined by a registry of factories (`name -> () => Mailer`) (the `mailers` config). The built-in `array` and `log` drivers are registered up front (the
 * dependency-free transports this package ships; `smtp` is added when {@link MailManagerOptions.smtp} is given); an application adds its own with
 * {@link MailManager.extend}. The shared queue/event seams are forwarded to the built-in drivers
 * so every resolved mailer participates in the same lifecycle.
 */

import { Mailer } from './mailer'
import { SmtpTransport } from './smtp'
import { ArrayTransport, LogTransport } from './transport'

import type { MailEventDispatcher } from './events'
import type { EmailMessage } from './mailable'
import type { MailerOptions, MailQueueSeam } from './mailer'
import type { SmtpOptions } from './smtp'
import type { LogSink, Transport } from './transport'

/** Builds a {@link Mailer} for a named mailer on demand. */
export type MailerFactory = () => Mailer

/** Options for a {@link MailManager}. Injects the default name, seams, and extra factories. */
export interface MailManagerOptions {
  /** The mailer name {@link MailManager.mailer} resolves when called with no argument. */
  default?: string
  /** Named mailer factories registered up front, alongside the built-in `array`/`log` drivers. */
  mailers?: Record<string, MailerFactory>
  /** The queue seam forwarded to the built-in drivers' mailers. */
  queue?: MailQueueSeam
  /** The event dispatcher forwarded to the built-in drivers' mailers. */
  events?: MailEventDispatcher
  /** Where the built-in `log` mailer writes formatted messages. Defaults to `console.log`. */
  logSink?: LogSink
  /** SMTP settings. When given, the built-in `smtp` mailer is registered and delivers for real. */
  smtp?: SmtpOptions
  /** The sender every resolved mailer applies to messages that set none (see {@link Mailer.alwaysFrom}). */
  from?: { address: string; name?: string }
}

/**
 * `MailManager` - resolves and caches named mailers.
 * Application code asks for `mailer(name)`; the manager builds the {@link Mailer} from the
 * registered factory once and reuses it thereafter.
 */
export class MailManager {
  private readonly defaultMailer: string
  private readonly from: MailManagerOptions['from']
  private readonly factories = new Map<string, MailerFactory>()
  private readonly resolved = new Map<string, Mailer>()
  /** Transports the built-in `array`/`log` mailers were built with, kept readable by name. */
  private readonly builtinTransports = new Map<string, Transport>()

  /**
   * @param options Injects the default mailer name (`'array'` when omitted), extra mailer
   *                factories, and the queue/event seams the built-in drivers are built with.
   */
  constructor(options: MailManagerOptions = {}) {
    this.defaultMailer = options.default ?? 'array'
    this.from = options.from
    const mailerOptions: MailerOptions = {
      ...(options.queue === undefined ? {} : { queue: options.queue }),
      ...(options.events === undefined ? {} : { events: options.events }),
    }
    this.factories.set('array', () => {
      const transport = new ArrayTransport()
      this.builtinTransports.set('array', transport)
      return new Mailer(transport, mailerOptions)
    })
    this.factories.set('log', () => {
      const transport = new LogTransport(options.logSink)
      this.builtinTransports.set('log', transport)
      return new Mailer(transport, mailerOptions)
    })
    const smtp = options.smtp
    if (smtp !== undefined) {
      this.factories.set('smtp', () => {
        const transport = new SmtpTransport(smtp)
        this.builtinTransports.set('smtp', transport)
        return new Mailer(transport, mailerOptions)
      })
    }
    for (const [name, factory] of Object.entries(options.mailers ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the mailer {@link MailManager.mailer} returns when called with no argument. */
  getDefaultMailer(): string {
    return this.defaultMailer
  }

  /**
   * Register (or replace) a mailer factory under `name` - the `Mail::extend` equivalent. Drops any
   * previously resolved mailer for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(name: string, factory: MailerFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the mailer `name` (or the default) to a {@link Mailer}, building it from the
   * registered factory on first use and caching it - the `Mail::mailer` equivalent. Throws when
   * no factory is registered for the name.
   */
  mailer(name?: string): Mailer {
    const resolvedName = name ?? this.defaultMailer
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Mailer [${resolvedName}] is not defined.`)
    }
    const mailer = factory()
    if (this.from !== undefined) mailer.alwaysFrom(this.from.address, this.from.name)
    this.resolved.set(resolvedName, mailer)
    return mailer
  }

  /**
   * The transport behind a built-in mailer (`array` or `log`), or `undefined` for a mailer you
   * registered yourself (you own its transport). Resolves the mailer first so the transport exists.
   * For `array` this is an {@link ArrayTransport}, whose `sent` list holds every message.
   */
  transport(name?: string): Transport | undefined {
    const resolvedName = name ?? this.defaultMailer
    this.mailer(resolvedName)
    return this.builtinTransports.get(resolvedName)
  }

  /**
   * The messages the built-in `array` mailer (or another mailer name backed by an
   * {@link ArrayTransport}) has sent, in send order. Empty when the mailer does not keep messages
   * (`log`, or a custom mailer).
   */
  sent(name?: string): EmailMessage[] {
    const transport = this.transport(name)
    return transport instanceof ArrayTransport ? transport.sent : []
  }

  /** Alias of {@link MailManager.mailer} - the `Mail::driver` equivalent. */
  driver(name?: string): Mailer {
    return this.mailer(name)
  }
}

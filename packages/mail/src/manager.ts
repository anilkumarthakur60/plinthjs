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

import {
  MailgunTransport,
  PostmarkTransport,
  ResendTransport,
  SesTransport,
} from './http-transports'
import { Mailer } from './mailer'
import { FailoverTransport, RoundRobinTransport } from './multi-transport'
import { oauthToken } from './oauth'
import { SendmailTransport } from './sendmail'
import { SmtpTransport } from './smtp'
import { ArrayTransport, LogTransport } from './transport'

import type { MailEventDispatcher } from './events'
import type { EmailMessage } from './mailable'
import type { MailerOptions, MailMarkdownOptions, MailQueueSeam, MailViewRenderer } from './mailer'
import type { SmtpOptions } from './smtp'
import type { LogSink, Transport } from './transport'

/** Builds a {@link Mailer} for a named mailer on demand. */
export type MailerFactory = () => Mailer

/**
 * One entry of the `mailers` map in `config/mail.ts`. `transport` picks the implementation and the
 * other keys belong to it. Unknown keys are ignored, so a config can carry extras for custom transports.
 */
export interface MailerConfig {
  /** `smtp`, `sendmail`, `postmark`, `resend`, `mailgun`, `ses`, `log`, `array`, `failover`, `roundrobin`, or a name given to {@link MailManager.extendTransport}. */
  transport: string
  /** `smtp`: server and login (`host`, `port`, `encryption`, `username`, `password`, `timeout`). */
  host?: string
  port?: number
  encryption?: 'tls' | 'ssl' | 'none'
  username?: string
  password?: string
  timeout?: number
  /** `smtp`: sign in with OAuth instead of `password`. Ignored until it has a `refreshToken`. */
  oauth?: {
    provider?: string
    clientId?: string
    clientSecret?: string
    refreshToken?: string
    scope?: string
  }
  /** `sendmail`: the program (default `/usr/sbin/sendmail`). */
  path?: string
  /** `postmark`: server token (`token` or `key`) and optional `messageStreamId`. `resend`: `key`. `ses`: `key`, `secret`, `token`, `region`, `options`. */
  key?: string
  secret?: string
  token?: string
  region?: string
  messageStreamId?: string
  options?: Record<string, unknown>
  /** `mailgun`: `domain`, `secret`, `endpoint` (default `api.mailgun.net`), `scheme`. */
  domain?: string
  endpoint?: string
  scheme?: 'http' | 'https'
  /** `failover` and `roundrobin`: mailer names to use, and the seconds a failed one is skipped (default 60). */
  mailers?: string[]
  retryAfter?: number
  [key: string]: unknown
}

/** Builds a {@link Transport} for a custom `transport` name from its config entry - the `Mail::extend` closure. */
export type TransportFactory = (config: MailerConfig) => Transport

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
  /** Renders views, for every mailer (see {@link MailerOptions.views}). */
  views?: MailViewRenderer
  /** The styles and layout of Markdown messages, for every mailer. */
  markdown?: MailMarkdownOptions
  /** Where the built-in `log` mailer writes formatted messages. Defaults to `console.log`. */
  logSink?: LogSink
  /**
   * The `mailers` map from `config/mail.ts`: each named mailer is built from its `transport`. A
   * factory registered under the same name in {@link MailManagerOptions.mailers} wins.
   */
  config?: Record<string, MailerConfig>
  /** The `fetch` the hosted-service transports (`postmark`, `resend`, `mailgun`, `ses`) use. */
  fetch?: typeof fetch
  /** SMTP settings. When given, the built-in `smtp` mailer is registered and delivers for real. */
  smtp?: SmtpOptions
  /** The sender every resolved mailer applies to messages that set none (see {@link Mailer.alwaysFrom}). */
  from?: { address: string; name?: string }
}

/** The access token option for an `oauth` block in the config, once it has a refresh token. */
function smtpOauth(config: MailerConfig['oauth']): Pick<SmtpOptions, 'accessToken'> {
  if (!config?.refreshToken) return {}
  if (!config.clientId) throw new Error('OAuth sign-in for mail needs a clientId.')
  return {
    accessToken: oauthToken({
      provider: config.provider ?? 'google',
      clientId: config.clientId,
      refreshToken: config.refreshToken,
      ...(config.clientSecret ? { clientSecret: config.clientSecret } : {}),
      ...(config.scope ? { scope: config.scope } : {}),
    }),
  }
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
  private readonly transportFactories = new Map<string, () => Transport>()
  private readonly customTransports = new Map<string, TransportFactory>()
  private readonly config: Record<string, MailerConfig>
  private readonly managerOptions: MailManagerOptions
  private readonly mailerOptions: MailerOptions

  /**
   * @param options Injects the default mailer name (`'array'` when omitted), extra mailer
   *                factories, and the queue/event seams the built-in drivers are built with.
   */
  constructor(options: MailManagerOptions = {}) {
    this.defaultMailer = options.default ?? 'array'
    this.from = options.from
    this.managerOptions = options
    this.config = options.config ?? {}
    this.mailerOptions = {
      ...(options.views === undefined ? {} : { views: options.views }),
      ...(options.markdown === undefined ? {} : { markdown: options.markdown }),
      ...(options.events === undefined ? {} : { events: options.events }),
    }
    this.transportFactories.set('array', () => new ArrayTransport())
    this.transportFactories.set('log', () => new LogTransport(options.logSink))
    const smtp = options.smtp
    if (smtp !== undefined) this.transportFactories.set('smtp', () => new SmtpTransport(smtp))
    for (const name of this.transportFactories.keys()) {
      this.factories.set(name, () => this.build(name))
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
   * Register (or replace) a mailer factory under `name`. Drops any
   * previously resolved mailer for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(name: string, factory: MailerFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the mailer `name` (or the default) to a {@link Mailer}, building it from the
   * registered factory on first use and caching it. Throws when
   * no factory is registered for the name.
   */
  mailer(name?: string): Mailer {
    const resolvedName = name ?? this.defaultMailer
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    let factory = this.factories.get(resolvedName)
    if (factory === undefined && this.config[resolvedName] !== undefined) {
      factory = () => this.build(resolvedName)
    }
    if (factory === undefined) {
      throw new Error(`Mailer [${resolvedName}] is not defined.`)
    }
    const mailer = factory()
    if (this.from !== undefined) mailer.alwaysFrom(this.from.address, this.from.name)
    this.resolved.set(resolvedName, mailer)
    return mailer
  }

  /**
   * Register how to build the transport for a custom `transport` name used in the `mailers` config. The factory receives that mailer's config entry.
   */
  extendTransport(transport: string, factory: TransportFactory): this {
    this.customTransports.set(transport, factory)
    return this
  }

  /** A mailer that tells the queue its name, so a worker can send with the same one. */
  private build(name: string): Mailer {
    const queue = this.managerOptions.queue
    return new Mailer(this.transportNamed(name), {
      ...this.mailerOptions,
      ...(queue === undefined ? {} : { queue: (job) => queue({ ...job, mailer: name }) }),
    })
  }

  /** The transport a name resolves to, built once and shared (a failover mailer reuses the ones it lists). */
  private transportNamed(name: string, trail: readonly string[] = []): Transport {
    const cached = this.builtinTransports.get(name)
    if (cached !== undefined) return cached
    if (trail.includes(name))
      throw new Error(`Mailer [${name}] lists itself in its failover or round robin chain.`)
    const known = this.transportFactories.get(name)
    const config = this.config[name]
    let built: Transport
    if (known !== undefined) built = known()
    else if (config !== undefined) built = this.fromConfig(name, config, [...trail, name])
    else if (this.factories.has(name))
      throw new Error(
        `Mailer [${name}] was registered as a factory, so it cannot be used inside a failover or round robin mailer.`,
      )
    else throw new Error(`Mailer [${name}] is not defined.`)
    this.builtinTransports.set(name, built)
    return built
  }

  private fromConfig(name: string, config: MailerConfig, trail: readonly string[]): Transport {
    // `env()` yields null (or '') for an unset variable: treat both as "not given".
    const given = (value: unknown): string | undefined =>
      typeof value === 'string' && value !== '' ? value : undefined
    const http = {
      ...(this.managerOptions.fetch === undefined ? {} : { fetch: this.managerOptions.fetch }),
      ...(config.timeout === undefined ? {} : { timeout: config.timeout }),
    }
    const need = (value: string | undefined, what: string): string => {
      if (value === undefined || value === '')
        throw new Error(`Mailer [${name}] needs \`${what}\`.`)
      return value
    }
    switch (config.transport) {
      case 'array': {
        return new ArrayTransport()
      }
      case 'log': {
        return new LogTransport(this.managerOptions.logSink)
      }
      case 'smtp': {
        return new SmtpTransport({
          host: need(given(config.host), 'host'),
          ...(config.port === undefined ? {} : { port: config.port }),
          ...(config.encryption === undefined ? {} : { encryption: config.encryption }),
          ...(given(config.username) === undefined ? {} : { username: given(config.username)! }),
          ...(given(config.password) === undefined ? {} : { password: given(config.password)! }),
          ...smtpOauth(config.oauth),
          ...(config.timeout === undefined ? {} : { timeout: config.timeout }),
        })
      }
      case 'sendmail': {
        return new SendmailTransport({
          ...(given(config.path) === undefined ? {} : { path: given(config.path)! }),
          ...(config.timeout === undefined ? {} : { timeout: config.timeout }),
        })
      }
      case 'postmark': {
        return new PostmarkTransport({
          ...http,
          token: need(given(config.token) ?? given(config.key), 'token'),
          ...(given(config.messageStreamId) === undefined
            ? {}
            : { messageStreamId: given(config.messageStreamId)! }),
          ...(given(config.endpoint) === undefined ? {} : { endpoint: given(config.endpoint)! }),
        })
      }
      case 'resend': {
        return new ResendTransport({
          ...http,
          key: need(given(config.key), 'key'),
          ...(given(config.endpoint) === undefined ? {} : { endpoint: given(config.endpoint)! }),
        })
      }
      case 'mailgun': {
        return new MailgunTransport({
          ...http,
          domain: need(given(config.domain), 'domain'),
          secret: need(given(config.secret), 'secret'),
          ...(given(config.endpoint) === undefined ? {} : { endpoint: given(config.endpoint)! }),
          ...(config.scheme === undefined ? {} : { scheme: config.scheme }),
        })
      }
      case 'ses': {
        return new SesTransport({
          ...http,
          key: need(given(config.key), 'key'),
          secret: need(given(config.secret), 'secret'),
          ...(given(config.token) === undefined ? {} : { token: given(config.token)! }),
          ...(given(config.region) === undefined ? {} : { region: given(config.region)! }),
          ...(given(config.endpoint) === undefined ? {} : { endpoint: given(config.endpoint)! }),
          ...(config.options === undefined ? {} : { options: config.options }),
        })
      }
      case 'failover':
      case 'roundrobin': {
        const names = config.mailers ?? []
        if (names.length === 0) throw new Error(`Mailer [${name}] needs a \`mailers\` list.`)
        const members = names.map((each) => this.transportNamed(each, trail))
        const options = config.retryAfter === undefined ? {} : { retryAfter: config.retryAfter }
        return config.transport === 'failover'
          ? new FailoverTransport(members, options)
          : new RoundRobinTransport(members, options)
      }
      default: {
        const custom = this.customTransports.get(config.transport)
        if (custom === undefined)
          throw new Error(
            `Mail transport [${config.transport}] for mailer [${name}] is not supported.`,
          )
        return custom(config)
      }
    }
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

  /** Alias of {@link MailManager.mailer}. */
  driver(name?: string): Mailer {
    return this.mailer(name)
  }
}

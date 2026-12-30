/** Mail and events, shared by every starter. */

export const mailServiceProvider: string = String.raw`/**
 * Binds the {@link MailManager} under {@link MAIL}, built from config/mail.ts: the mailers, the sender
 * for messages that name none, and how Markdown looks. MAIL_MAILER picks the default mailer. Every
 * mailer is built on first use, so an unused one needs no settings.
 */
import { ServiceProvider } from '@plinthjs/core'
import { MailManager, packMessage } from '@plinthjs/mail'

import { SendQueuedMail } from '../jobs/send-queued-mail.js'
import { renderMailView } from '../support/mail-views.js'
import { EVENTS } from './event-service-provider.js'
import { QUEUE } from './queue-service-provider.js'

import type { Dispatcher } from '@plinthjs/events'
import type { MailerConfig, MailMarkdownOptions, QueuedMail } from '@plinthjs/mail'
import type { DurableQueue, SyncQueue } from '@plinthjs/queue'

/** The container token the {@link MailManager} is bound under. */
export const MAIL = Symbol.for('app.mail')

export class MailServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(MAIL, (): MailManager => this.makeManager())
  }

  private makeManager(): MailManager {
    const config = this.app.config
    const name = config.string('mail.from.name', '')
    return new MailManager({
      default: config.string('mail.default', 'log'),
      config: config.get<Record<string, MailerConfig>>('mail.mailers', {}),
      from: {
        address: config.string('mail.from.address', 'hello@example.com'),
        ...(name === '' ? {} : { name }),
      },
      views: renderMailView,
      markdown: config.get<MailMarkdownOptions>('mail.markdown', {}),
      events: this.app.make<Dispatcher>(EVENTS),
      queue: (mail) => this.enqueue(mail),
    })
  }

  /** What mail().queue() and mail().later() do: put the finished message on the app's queue. */
  private async enqueue({ message, mailer, delay, queue: name }: QueuedMail): Promise<void> {
    const connection = this.app.make<SyncQueue | DurableQueue>(QUEUE)
    const queue = name === undefined ? connection : connection.on(name)
    const job = new SendQueuedMail(packMessage(message), mailer ?? null)
    await (delay === undefined ? queue.push(job) : queue.later(delay, job))
  }
}
`

export const sendQueuedMailJob: string = String.raw`/**
 * Sends an email that was queued with mail().queue() or mail().later(). The whole message is stored in
 * the queue, so do not queue one that holds a secret, such as a password reset link: write a job that
 * makes the secret when it runs, as SendPasswordResetEmail does.
 */
import { unpackMessage } from '@plinthjs/mail'
import { Job } from '@plinthjs/queue'

import { mail } from '../support/mail.js'

export class SendQueuedMail extends Job {
  override tries = 3

  constructor(
    readonly message: string,
    readonly mailer: string | null,
  ) {
    super()
  }

  /** Seconds to wait before the second and third attempt. */
  override backoff(): number[] {
    return [10, 60]
  }

  override async handle(): Promise<void> {
    await mail(this.mailer ?? undefined).deliver(unpackMessage(this.message))
  }
}
`

export const supportMail: string = String.raw`/** Sending email: mail().to(user).send(new Welcome()), or .queue() to leave it to a worker. */
import { escapeMarkdown, Mailable } from '@plinthjs/mail'

import { MAIL } from '../providers/mail-service-provider.js'
import { app } from './container.js'

import type { Mailer, MailManager } from '@plinthjs/mail'

/** The mailer picked by MAIL_MAILER, or the one called name in config/mail.ts. */
export function mail(name?: string): Mailer {
  return app().make<MailManager>(MAIL).mailer(name)
}

export interface ActionEmail {
  to: string
  subject: string
  heading: string
  text: string
  button: string
  url: string
  /** What to do when the reader did not ask for this. */
  footnote: string
}

/** An email with one button, such as the ones that confirm an address or reset a password. */
export async function sendActionEmail(email: ActionEmail): Promise<void> {
  await mail().send(
    new Mailable()
      .to(email.to)
      .subject(email.subject)
      .markdown([
        '# ' + escapeMarkdown(email.heading),
        '',
        escapeMarkdown(email.text),
        '',
        '[' + escapeMarkdown(email.button) + '](' + email.url + '){.button}',
        '',
        escapeMarkdown(email.footnote),
      ]),
  )
}
`

export const supportMailViews: string = String.raw`/**
 * Renders the .html files in src/resources/mail, for emails that use view('welcome') and for the layout
 * around the Markdown ones. An email in another language uses the file in a folder of that name when
 * there is one: view('welcome') with locale('fr') looks for fr/welcome.html first.
 */
import { ViewEngine } from '@plinthjs/view'

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { app } from './container.js'

let engine: ViewEngine | undefined

function mailViews(): ViewEngine {
  const config = app().config
  if (engine !== undefined && config.boolean('mail.views.cache', false)) return engine
  const root = resolve(config.string('mail.views.path', 'src/resources/mail'))
  const built = new ViewEngine()
  built.share({ appName: config.string('app.name'), appUrl: config.string('app.url') })
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.html')) continue
    built.register(file.slice(0, -'.html'.length).replaceAll(/[\\/]/g, '.'), readFileSync(join(root, file), 'utf8'))
  }
  engine = built
  return built
}

export function renderMailView(name: string, data: Record<string, unknown>): string {
  const views = mailViews()
  const locale = String(data['locale'] ?? app().config.string('app.locale', 'en'))
  const translated = locale + '.' + name
  return views.render(views.has(translated) ? translated : name, { ...data, locale })
}
`

/** Inline styles and a single column: email programs support little else. */
export const mailLayout = `<!doctype html>
<html lang="{{ locale }}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{ subject }}</title>
  </head>
  <body style="margin:0;padding:0;background:#f3f5f5">
    <div style="max-width:480px;margin:0 auto;padding:32px 16px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:16px;line-height:1.6;color:#15191b">
      <p style="margin:0 0 16px"><a href="{{ appUrl }}" style="color:#15191b;font-weight:600;text-decoration:none">{{ appName }}</a></p>
      <div style="padding:24px 24px 8px;border-radius:12px;background:#ffffff">
{!! content !!}
      </div>
    </div>
  </body>
</html>
`

export const eventServiceProvider: string = String.raw`/**
 * Binds the event {@link Dispatcher} under {@link EVENTS} and registers the listeners in
 * bootstrap/listeners.ts. Announce something with emit() from support/events.ts.
 */
import { ServiceProvider } from '@plinthjs/core'
import { Dispatcher } from '@plinthjs/events'

import { listen } from '../bootstrap/listeners.js'

/** The container token the {@link Dispatcher} is bound under. */
export const EVENTS = Symbol.for('app.events')

export class EventServiceProvider extends ServiceProvider {
  override register(): void {
    this.app.singleton(EVENTS, () => {
      const events = new Dispatcher()
      listen(events)
      return events
    })
  }
}
`

export const bootstrapListeners: string = String.raw`/**
 * What happens when an event is emitted. Listen for your own event classes, and for the ones the mailer
 * emits: MessageSending, where a listener may change the message or throw to stop it, and MessageSent.
 *
 *   events.listen(MessageSent, ({ sent }) => { ... })
 */
import type { Dispatcher } from '@plinthjs/events'

export function listen(_events: Dispatcher): void {
  // Add your listeners here.
}
`

export const supportEvents: string = String.raw`import { EVENTS } from '../providers/event-service-provider.js'
import { app } from './container.js'

import type { Dispatcher } from '@plinthjs/events'

/** Tell every listener for the class of event about it, and wait for them. */
export async function emit(event: object): Promise<void> {
  await app().make<Dispatcher>(EVENTS).dispatch(event)
}
`

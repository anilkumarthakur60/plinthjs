# Mail

## Introduction

`@plinthjs/mail` sends email without tying your application code to a delivery service. You describe a message as a mailable, hand it to a mailer, and the mailer passes it to a transport that does the actual delivery. Because the transport is a small interface, you can swap an in-memory transport for tests, a log transport for local development, and your own transport for production without touching the mailables.

```bash
pnpm add @plinthjs/mail
```

::: info
The package ships three transports: `ArrayTransport`, which keeps messages in memory, `LogTransport`, which writes them to a sink, and `SmtpTransport`, which delivers over SMTP. The first two never touch the network. For a provider API, implement the `Transport` interface (see [Writing a transport](#writing-a-transport)).
:::

## Sending mail

Build a `Mailable`, create a `Mailer` around a transport, and call `send`.

```ts
import { ArrayTransport, Mailable, Mailer } from '@plinthjs/mail'

const transport = new ArrayTransport()
const mailer = new Mailer(transport)

const receipt = await mailer.send(
  new Mailable()
    .from({ email: 'no-reply@app.com', name: 'App' })
    .to('ada@example.com')
    .subject('Welcome')
    .html('<h1>Hello</h1>'),
)

receipt.id // => 'array-1'
transport.sent[0].subject // => 'Welcome'
```

`send` resolves with a receipt holding the transport's message id and the final message.

Recipients can be an address string, an `{ email, name }` object, or an array of either. `to`, `cc`, `bcc` and `replyTo` all accept the same shapes and add to whatever is already set.

```ts
new Mailable()
  .to(['ada@example.com', { email: 'grace@example.com', name: 'Grace' }])
  .cc('manager@app.com')
  .bcc('audit@app.com')
  .replyTo('support@app.com')
```

### Choosing the recipient first

`mailer.to(...)` returns a pending mail so you can name the recipients before the mailable.

```ts
await mailer
  .to('ada@example.com')
  .cc('manager@app.com')
  .send(new Mailable().subject('Hi').text('Hey'))
```

The pending mail also has `queue` and `later` (see [Queued mail](#queued-mail)).

### Quick plain-text mail

For a one-off message, `raw` builds a plain-text mailable and lets you configure it.

```ts
await mailer.raw('Heads up', (mail) => mail.to('ops@app.com').subject('Notice'))
```

## Writing mailable classes

A fluent `Mailable` is fine for one-offs. For anything you send in more than one place, subclass it. There are two styles, and you can mix them.

### Using envelope, content and attachments

Override `envelope()`, `content()` and `attachments()` to describe the message declaratively. The mailer calls them before sending.

```ts
import { Attachment, Content, Envelope, Mailable } from '@plinthjs/mail'

class OrderShipped extends Mailable {
  constructor(private readonly orderId: number) {
    super()
  }

  override envelope() {
    return new Envelope({
      from: 'shop@app.com',
      subject: `Order #${this.orderId} shipped`,
      tags: ['orders'],
      metadata: { order: this.orderId },
    })
  }

  override content() {
    return new Content({
      markdown: ['# Shipped', '', 'Your order **is** on its way.'],
      with: { orderId: this.orderId },
    })
  }

  override attachments() {
    return [Attachment.fromPath('/var/invoices/42.pdf', { as: 'invoice.pdf' })]
  }
}

await mailer.to('ada@example.com').send(new OrderShipped(42))
```

An `Envelope` takes `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `tags` and `metadata`. A `Content` takes one of `markdown`, `html`, `text` or `view`, plus a `with` object of view data. Values set directly on the mailable (with `.subject()`, `.html()` and so on) win over the envelope and content: the envelope only fills in `from` and `subject` when they are not already set, and content only fills in bodies that are still empty. Recipients, tags and attachments from the envelope are added to the ones already present.

### Using build

The older style is a single `build()` method that calls the fluent API.

```ts
class Welcome extends Mailable {
  constructor(private readonly name: string) {
    super()
  }

  override build(): void {
    this.subject(`Welcome, ${this.name}`).html(`<p>Hello ${this.name}</p>`)
  }
}
```

The mailer prepares a mailable once, running `build()`, then `envelope()`, `content()` and `attachments()`, so sending the same instance twice does not duplicate recipients.

### Other message settings

```ts
new Mailable()
  .tag('onboarding') // provider tag, repeatable
  .metadata('user_id', 42) // string or number values
  .priority('high') // 'highest' | 'high' | 'normal' | 'low' | 'lowest'
  .text('Plain text body')
```

`with(key, value)` and `with({ ... })` attach view data, and `view(name, data)` records a template name and its data on the message. The package does not include a template engine: `view` sets the message's `view` and `viewData` fields (and uses the template name as the HTML body until something replaces it), so a transport or your own renderer decides what to do with them.

## Markdown mail

`markdown(lines)` renders a small Markdown subset into both an HTML body and a plain-text body, so one source gives you both parts. It supports headings, paragraphs, bullet lists (`-` or `*`), block quotes, and inline bold, italic and code. HTML in the source is escaped.

```ts
const mail = new Mailable()
  .to('ada@example.com')
  .subject('Report')
  .markdown(['## Weekly report', '', 'You have **3** new `tasks`.', '', '- one', '- two'])

mail.render().html
// => '<h2>Weekly report</h2>\n<p>You have <strong>3</strong> new <code>tasks</code>.</p>\n<ul>...'
mail.render().text
// => 'Weekly report\n\nYou have 3 new tasks.\n\n- one\n- two'
```

You can also call `renderMarkdown(lines)` directly. It returns `{ html, text }` without creating a mailable.

## Attachments

`attach` takes a file path (with optional `as` and `mime` options) or an `Attachment`. The `Attachment` helper builds the three kinds:

```ts
import { Attachment } from '@plinthjs/mail'

mail.attach('/var/invoices/42.pdf', { as: 'invoice.pdf', mime: 'application/pdf' })
mail.attach(Attachment.fromPath('/var/invoices/42.pdf'))
mail.attachData('col1,col2', 'export.csv', { mime: 'text/csv' }) // from memory
mail.attach(Attachment.fromUrl('https://example.com/files/report.pdf')) // fetched at send time
mail.attachMany([Attachment.fromData('hello', 'note.txt'), Attachment.fromPath('/tmp/a.png')])
```

When no name is given, the filename comes from the last segment of the path or URL.

A URL attachment is downloaded with `fetch` when the mailer sends the message. The bytes replace the URL, and the content type comes from your `mime` option or the response's `Content-Type` header. A non-2xx response makes `send` reject with `Failed to fetch attachment [url]: HTTP 404.`. Path attachments are passed to the transport as-is, so reading the file is up to the transport.

## Global addresses

A mailer can apply defaults to every message it sends.

```ts
const mailer = new Mailer(new ArrayTransport())
  .alwaysFrom('hello@app.com', 'App')
  .alwaysReplyTo('support@app.com')
  .alwaysReturnPath('bounce@app.com')
```

`alwaysFrom` is used only when the message has no sender of its own. `alwaysReplyTo` adds a reply-to address unless it is already there. `alwaysReturnPath` sets a `Return-Path` header.

`alwaysTo` redirects every message to one address, which is useful in staging so real customers are never emailed. The original recipients are preserved in `X-To`, `X-Cc` and `X-Bcc` headers, and `cc` and `bcc` are cleared.

```ts
const transport = new ArrayTransport()
const staging = new Mailer(transport).alwaysTo('dev@app.com')

await staging.send(new Mailable().to('real@customer.com').subject('Hi').text('Hi'))

transport.last()?.to // => [{ email: 'dev@app.com' }]
transport.last()?.headers // => { 'X-To': 'real@customer.com' }
```

## Mail events

Pass an `events` object (anything with a `dispatch(event)` method) in the mailer options. It receives a `MessageSending` event just before the transport is called, with the final `message`, and a `MessageSent` event afterwards, with the `sent` receipt. A [Dispatcher](/digging-deeper/events) can be passed directly (`events: dispatcher`), then `dispatcher.listen(MessageSent, ...)`.

```ts
import { MessageSending, MessageSent } from '@plinthjs/mail'

const mailer = new Mailer(new ArrayTransport(), {
  events: {
    dispatch(event) {
      if (event instanceof MessageSending) console.log('sending', event.message.subject)
      if (event instanceof MessageSent) console.log('sent', event.sent.id)
    },
  },
})
```

## Queued mail

Sending mail inside a request makes the request wait for the provider. The mailer has `queue(mailable)` and `later(seconds, mailable)` for deferring it, but it does not own a queue. You give it a queue seam: a function that receives `{ mailable, delay? }` and decides what to do, typically by pushing a job onto a [queue](/digging-deeper/queues) that sends the mailable.

```ts
import { ArrayQueue, Job } from '@plinthjs/queue'

const queue = new ArrayQueue()

class SendMail extends Job {
  constructor(
    private readonly mailer: Mailer,
    private readonly mailable: Mailable,
  ) {
    super()
  }

  async handle() {
    await this.mailer.send(this.mailable)
  }
}

const mailer: Mailer = new Mailer(new ArrayTransport(), {
  queue: async ({ mailable, delay }) => {
    const job = new SendMail(mailer, mailable)
    if (delay === undefined) await queue.push(job)
    else await queue.later(delay, job)
  },
})

await mailer.to('ada@example.com').queue(new Welcome('Ada')) // pushed, not sent
await mailer.to('ada@example.com').later(60, new Welcome('Ada')) // delayed
await queue.work() // sends the due one
```

Without a queue seam, `queue` and `later` simply send immediately.

## Mailers and the mail manager

`MailManager` names several mailers and returns them on demand. `array` and `log` are built in, and `default` picks the one used when you do not name a mailer (`array` when omitted). Each mailer is created once and cached.

```ts
import { ArrayTransport, Mailer, MailManager } from '@plinthjs/mail'

const manager = new MailManager({
  default: 'log',
  mailers: {
    ses: () => new Mailer(new MySesTransport()),
  },
  events: { dispatch: (event) => console.log(event) },
})

await manager.mailer().send(new Welcome('Ada')) // the default mailer
await manager.mailer('ses').send(new Welcome('Ada'))

manager.getDefaultMailer() // => 'log'
manager.extend('backup', () => new Mailer(new ArrayTransport()))
manager.mailer('missing') // throws: Mailer [missing] is not defined.
```

The `queue` and `events` options are passed to the built-in `array` and `log` mailers, and `logSink` sets where the `log` mailer writes (`console.log` by default).

The built-in mailers create their transports for you, and the manager keeps them readable. `manager.sent(name?)` returns the messages the `array` mailer has sent, and `manager.transport(name?)` returns the `ArrayTransport` or `LogTransport` behind a built-in mailer (`undefined` for a mailer you registered yourself, since you own its transport).

````ts
const manager = new MailManager()
await manager.mailer().send(new Welcome('Ada'))

manager.sent().length // => 1
manager.sent()[0]?.subject // => 'Welcome, Ada'
manager.transport('array') // the ArrayTransport
``` Mailers you supply through `mailers` or `extend` are built by your own factory, so pass those options to their constructors yourself.

### Building mailers from config

Give the manager the `mailers` map from `config/mail.ts` and it builds each mailer from its `transport`. Credentials go straight in the entry (read them from the environment). A mailer is only built when it is used, so an entry with a missing key fails when you ask for it, with a message naming what is missing, not at startup.

```ts
const mail = new MailManager({
  default: env('MAIL_MAILER', 'log'),
  from: { address: 'hello@example.com', name: 'Example' },
  config: {
    smtp: { transport: 'smtp', host: 'smtp.example.com', port: 587, encryption: 'tls', username: '...', password: '...' },
    postmark: { transport: 'postmark', token: env('POSTMARK_API_KEY'), messageStreamId: 'outbound' },
    resend: { transport: 'resend', key: env('RESEND_API_KEY') },
    mailgun: { transport: 'mailgun', domain: 'mg.example.com', secret: env('MAILGUN_SECRET'), endpoint: 'api.eu.mailgun.net' },
    ses: { transport: 'ses', key: env('AWS_ACCESS_KEY_ID'), secret: env('AWS_SECRET_ACCESS_KEY'), region: 'eu-west-1' },
    sendmail: { transport: 'sendmail', path: '/usr/sbin/sendmail' },
    failover: { transport: 'failover', mailers: ['postmark', 'mailgun', 'sendmail'], retryAfter: 60 },
    spread: { transport: 'roundrobin', mailers: ['ses', 'postmark'] },
  },
})
```

A `null` or empty value (what `env()` gives for an unset variable) counts as not given. A factory registered with `mailers` or `extend` wins over a config entry of the same name. To use your own transport in config, register how to build it, which receives that mailer's entry:

```ts
mail.extendTransport('acme', (config) => new AcmeTransport(String(config.apiKey)))
// config: { acme: { transport: 'acme', apiKey: '...' } }
```

### Hosted services

::: warning Experimental
The `postmark`, `resend`, `mailgun` and `ses` transports are tested against stand-ins, not yet against the real services. Send yourself a test message before relying on one.
:::

`postmark`, `resend`, `mailgun` and `ses` call the service's HTTPS API with `fetch`, with no client library. Each returns the service's message id and, when the service refuses a message, throws a `MailHttpError` with the `status` and the service's explanation (`transient` is `true` for a network failure, 429 and 5xx).

| Transport  | Config keys                                                           | Tags and metadata                                    |
| ---------- | --------------------------------------------------------------------- | ---------------------------------------------------- |
| `postmark` | `token` (or `key`), `messageStreamId`                                 | first tag is sent as `Tag`; metadata as `Metadata`   |
| `resend`   | `key`                                                                 | each tag as `{ name, value: 'true' }`, metadata as pairs |
| `mailgun`  | `domain`, `secret`, `endpoint` (default `api.mailgun.net`), `scheme`  | `o:tag` and `v:<key>` variables                      |
| `ses`      | `key`, `secret`, `token`, `region`, `endpoint`, `options`             | `EmailTags`                                          |

Mailgun and SES are sent as the finished MIME message, so attachments and custom headers arrive as built. For SES, `options` is merged into the `SendEmail` request (`ConfigurationSetName` and so on), a `X-Ses-Tenant-Name` header becomes the request's `TenantName`, and `X-Ses-List-Management-Options: contactListName=MyList;topicName=MyTopic` becomes its `ListManagementOptions`. Requests are signed with AWS Signature V4.

### Sendmail

`sendmail` pipes the message to a local `sendmail`-compatible program (Postfix, Exim, msmtp). Recipients are passed as arguments after `--`, never through a shell, and bcc recipients are delivered without appearing in the message. A non-zero exit throws a `SendmailError` with the exit code and the program's error output.

### Failover and round robin

A `failover` mailer tries the listed mailers in order and uses the first that accepts the message. A mailer that failed is skipped for `retryAfter` seconds (default 60), so a dead service is not tried on every message; if every mailer is paused they are all tried anyway. When all fail you get an `AllTransportsFailedError` whose `causes` lists what each threw. A `roundrobin` mailer starts at a random mailer and moves to the next for each message, skipping failed ones the same way. Failover gives availability, round robin spreads load. A message that is invalid before it reaches any service (no sender, no recipients) is thrown straight away. The listed mailers must be config entries (or the built-in `smtp`, `log` and `array`), not factories you registered yourself.

::: tip
A generated app does this for you. Its `MailServiceProvider` builds the manager from `config/mail.ts` and binds it under the `MAIL` token (`app.make(MAIL)`). `MAIL_MAILER` picks the default mailer, `MAIL_HOST`, `MAIL_PORT`, `MAIL_ENCRYPTION`, `MAIL_USERNAME` and `MAIL_PASSWORD` configure `smtp`, `POSTMARK_API_KEY`, `RESEND_API_KEY`, `MAILGUN_DOMAIN` / `MAILGUN_SECRET` and `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` configure the hosted services, and `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` set the sender. Every mailer in `config/mail.ts` is available. Outside a generated app, pass the same values to `new MailManager({ smtp: { ... }, from: { address } })` (see [SMTP transport](#smtp-transport)).
:::

## Transports

### Array transport

`ArrayTransport` records each message in `sent`. It also has `last()` and `flush()`.

```ts
const transport = new ArrayTransport()
await new Mailer(transport).send(new Mailable().to('a@a.com').subject('Hi').text('x'))

transport.sent.length // => 1
transport.last()?.subject // => 'Hi'
transport.flush()
````

Message ids look like `array-1`. Pass `{ sequence: () => number }` to control the counter.

### Log transport

`LogTransport` formats the message as headers followed by the body, and writes it to a sink. The default sink is `console.log`.

```ts
import { LogTransport } from '@plinthjs/mail'

const lines: string[] = []
const mailer = new Mailer(new LogTransport((line) => lines.push(line)))

await mailer.send(
  new Mailable().from('a@a.com').to({ email: 'b@b.com', name: 'Bee' }).subject('Hi').text('Body'),
)

lines[0]
// => 'Message-Id: log-1\nFrom: a@a.com\nTo: Bee <b@b.com>\nSubject: Hi\n\nBody'
```

### SMTP transport

`SmtpTransport` delivers a message over SMTP. It uses only `node:net` and `node:tls`, so it adds no dependency. Each `send` opens one connection, announces itself with `EHLO`, secures it, logs in, sends the message and quits.

```ts
import { Mailable, Mailer, SmtpTransport } from '@plinthjs/mail'

const mailer = new Mailer(
  new SmtpTransport({
    host: 'smtp.gmail.com',
    port: 587,
    encryption: 'tls', // STARTTLS. 'ssl' = implicit TLS (port 465), 'none' = no encryption
    username: 'me@example.com',
    password: process.env.MAIL_PASSWORD, // for Gmail, an app password
  }),
)

await mailer.send(
  new Mailable().from('me@example.com').to('you@example.com').subject('Hi').text('Hello'),
)
```

### Signing in with OAuth

Gmail and Microsoft 365 can take a short-lived access token instead of a password. Give the transport a function that returns one; `oauthToken` makes it from a refresh token and renews it when needed:

```ts
import { oauthToken, SmtpTransport } from '@plinthjs/mail'

new SmtpTransport({
  host: 'smtp.gmail.com',
  username: 'you@example.com',
  accessToken: oauthToken({
    provider: 'google', // or 'microsoft', or the https token URL of another provider
    clientId: '...',
    clientSecret: '...',
    refreshToken: '...',
  }),
})
```

In a generated app, set `MAIL_OAUTH_PROVIDER`, `MAIL_OAUTH_CLIENT_ID`, `MAIL_OAUTH_CLIENT_SECRET` and `MAIL_OAUTH_REFRESH_TOKEN`. The refresh token replaces `MAIL_PASSWORD`; `MAIL_USERNAME` stays the mailbox address. You get the refresh token once, by approving your own OAuth client for the mailbox (for Google with the scope `https://mail.google.com/`).

Or let the manager build it: `new MailManager({ default: 'smtp', smtp: { host, port, encryption, username, password } })` registers an `smtp` mailer next to `array` and `log`.

| Option                 | Meaning                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host`                 | The server. Required.                                                                                                                                           |
| `port`                 | Defaults to `465` for `ssl` and `587` otherwise.                                                                                                                |
| `encryption`           | `'tls'` (default) upgrades with STARTTLS and fails if the server does not offer it. `'ssl'` uses TLS from the first byte. `'none'` is for a local mail catcher. |
| `username`, `password` | The login. Leave both out for a server that needs none. PLAIN and LOGIN are supported.                                                                          |
| `hostname`             | The name sent in `EHLO`. Defaults to the machine's host name.                                                                                                   |
| `timeout`              | Milliseconds to connect and to wait for each reply. Defaults to `20000`.                                                                                        |
| `allowInsecureAuth`    | Allow sending a password without encryption to a host that is not on this machine. Off by default.                                                              |
| `tls`                  | Extra options for the TLS connection, such as a private `ca`.                                                                                                   |

What the transport does for you:

- It builds a standards-compliant message: `Date`, `Message-ID`, `MIME-Version`, `multipart/alternative` for text plus HTML, and `multipart/mixed` for attachments (from data or from a path).
- Non-ASCII subjects, names and bodies are encoded, and long lines are wrapped.
- `Bcc` recipients are addressed in the envelope but never written into the headers.
- A line break in a subject, a name, an address or a custom header is rejected, so user input cannot inject extra headers.
- Certificates are verified, and the connection never falls back to plain text when you asked for `tls` or `ssl`.

If the server refuses something, `send` rejects with an `SmtpError` carrying the reply `code`. `transient` is `true` for a 4xx reply or a lost connection, which are worth retrying later, and `false` for a permanent refusal such as a rejected recipient or a bad login.

```ts
import { SmtpError } from '@plinthjs/mail'

try {
  await mailer.send(mailable)
} catch (error) {
  if (error instanceof SmtpError && error.transient) {
    // try again later
  }
  throw error
}
```

For local development, point it at a mail catcher such as Mailpit: `host: '127.0.0.1', port: 1025, encryption: 'none'`.

Not supported yet: OAuth2 (XOAUTH2) login, DKIM signing and connection pooling.

### Writing a transport

A transport implements one method, `send(message)`, and resolves with `{ id, message }`.

```ts
import type { EmailMessage, SentMessage, Transport } from '@plinthjs/mail'

class WebhookTransport implements Transport {
  async send(message: EmailMessage): Promise<SentMessage> {
    const response = await fetch('https://mail.example.com/send', {
      method: 'POST',
      body: JSON.stringify(message),
    })
    const { id } = (await response.json()) as { id: string }
    return { id, message }
  }
}
```

## Previewing and rendering

`render()` prepares a mailable and returns the message as the transport would receive it, without sending anything. Use it to preview a mail, or to assert on it in a test.

```ts
const message = new OrderShipped(42).to('ada@example.com').render()

message.subject // => 'Order #42 shipped'
message.html // => '<h1>Shipped</h1>...'
message.attachments[0]?.filename // => 'invoice.pdf'
```

A mailable also has assertion helpers that prepare it first and throw a descriptive error when they fail. They return the mailable, so they chain.

```ts
new OrderShipped(42)
  .to('ada@example.com')
  .assertHasTo('ada@example.com')
  .assertHasSubject('Order #42 shipped')
  .assertSeeInHtml('<strong>is</strong>')
  .assertSeeInText('Your order is on its way')
```

`assertHasCc` and `assertHasBcc` check the other recipient lists.

## Testing

For a unit test, send through a mailer built on `ArrayTransport` and read `transport.sent`.

To test code that sends mail without building a mailer, use `fake()`. A `FakeMailer` has the same `send`, `queue`, `later`, `to` and `raw` methods, but records the mailables instead of delivering them.

```ts
import { fake } from '@plinthjs/mail'

const mailer = fake()

await mailer.to('ada@example.com').send(new OrderShipped(1))
await mailer.queue(new OrderShipped(2))

mailer.assertSent(OrderShipped)
mailer.assertSent(OrderShipped, (mail) => mail.render().subject === 'Order #1 shipped')
mailer.assertSentCount(1, OrderShipped)
mailer.assertNotSent(Welcome)
mailer.assertQueued(OrderShipped)
mailer.assertNothingQueued() // throws: 1 mailable(s) were: [OrderShipped]
```

The full set is `assertSent`, `assertNotSent`, `assertNothingSent`, `assertSentCount`, `assertQueued`, `assertNotQueued` and `assertNothingQueued`. Class arguments are optional, and a predicate receives the mailable instance. The recorded mailables are also available as `mailer.sent` and `mailer.queued`.

The fake prepares each mailable before recording it, exactly as the real mailer does (`build()`, then `envelope()`, `content()` and `attachments()`). The recorded instance therefore already has its subject, recipients and bodies, and `mail.toMessage()` or `mail.render()` returns them without any extra step.

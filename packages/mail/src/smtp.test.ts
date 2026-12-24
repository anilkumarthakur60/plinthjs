import net from 'node:net'
import tls from 'node:tls'

import { afterEach, describe, expect, it } from 'vitest'

import { Attachment, Mailable } from './mailable'
import { MailManager } from './manager'
import { SmtpError, SmtpTransport } from './smtp'
import { TEST_CERT, TEST_KEY } from './test-cert'

interface FakeOptions {
  /** `implicit`: TLS from the first byte. `starttls`: offer and accept STARTTLS. `none`: plain. */
  mode?: 'implicit' | 'starttls' | 'none'
  /** Offer STARTTLS in EHLO even when `mode` is `none` (to test a server that does not). */
  auth?: string[]
  user?: string
  pass?: string
  rejectRcpt?: string[]
  rejectData?: boolean
  silentAfterGreeting?: boolean
}

interface Capture {
  commands: string[]
  data: string
  secure: boolean
  authed: boolean
}

/** A small scripted SMTP server: enough of RFC 5321 / 3207 / 4954 to drive the transport. */
async function fakeServer(
  options: FakeOptions = {},
): Promise<{ port: number; capture: Capture; close: () => void }> {
  const mode = options.mode ?? 'none'
  const capture: Capture = { commands: [], data: '', secure: mode === 'implicit', authed: false }
  const sockets = new Set<net.Socket>()

  const handle = (initial: net.Socket): void => {
    let socket = initial
    sockets.add(socket)
    let buffer = ''
    let inData = false
    let authStep: 'user' | 'pass' | null = null
    let loginUser = ''
    const reply = (text: string): void => void socket.write(`${text}\r\n`)
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8')
      let index: number
      while ((index = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (inData) {
          if (line === '.') {
            inData = false
            reply(
              options.rejectData === true
                ? '554 5.7.1 rejected as spam'
                : '250 2.0.0 queued as ABC123',
            )
          } else capture.data += `${line.startsWith('..') ? line.slice(1) : line}\r\n` // un-stuff, like a real server
          continue
        }
        if (authStep !== null) {
          const decoded = Buffer.from(line, 'base64').toString('utf8')
          if (authStep === 'user') {
            loginUser = decoded
            authStep = 'pass'
            reply('334 UGFzc3dvcmQ6')
          } else {
            authStep = null
            capture.authed = loginUser === options.user && decoded === options.pass
            reply(capture.authed ? '235 2.7.0 ok' : '535 5.7.8 bad credentials')
          }
          continue
        }
        capture.commands.push(/^AUTH/i.test(line) ? line.split(' ').slice(0, 2).join(' ') : line)
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO')) {
          const lines = ['250-fake.test greets you']
          if (mode === 'starttls' && !capture.secure) lines.push('250-STARTTLS')
          if (options.auth !== undefined && (capture.secure || mode === 'none'))
            lines.push(`250-AUTH ${options.auth.join(' ')}`)
          lines.push('250 8BITMIME')
          reply(lines.join('\r\n'))
        } else if (upper === 'STARTTLS') {
          reply('220 ready')
          socket.removeAllListeners('data')
          const secure = new tls.TLSSocket(socket, {
            isServer: true,
            key: TEST_KEY,
            cert: TEST_CERT,
          })
          sockets.add(secure)
          socket = secure
          capture.secure = true
          buffer = ''
          secure.on('data', onData)
          secure.on('error', () => {})
        } else if (upper.startsWith('AUTH PLAIN')) {
          const [, user, pass] = Buffer.from(line.split(' ')[2] ?? '', 'base64')
            .toString('utf8')
            .split('\0')
          capture.authed = user === options.user && pass === options.pass
          reply(capture.authed ? '235 2.7.0 ok' : '535 5.7.8 bad credentials')
        } else if (upper.startsWith('AUTH XOAUTH2')) {
          const [login] = Buffer.from(line.split(' ')[2] ?? '', 'base64')
            .toString('utf8')
            .split('\u0001\u0001')
          capture.authed =
            login === `user=${options.user ?? ''}\u0001auth=Bearer ${options.pass ?? ''}`
          reply(capture.authed ? '235 2.7.0 ok' : '334 eyJzdGF0dXMiOiI0MDEifQ==')
        } else if (upper === '') {
          reply('535 5.7.8 token refused')
        } else if (upper === 'AUTH LOGIN') {
          authStep = 'user'
          reply('334 VXNlcm5hbWU6')
        } else if (upper.startsWith('MAIL FROM')) reply('250 ok')
        else if (upper.startsWith('RCPT TO')) {
          const rcpt = /<([^>]*)>/.exec(line)![1]!
          reply(options.rejectRcpt?.includes(rcpt) === true ? '550 5.1.1 no such user' : '250 ok')
        } else if (upper === 'DATA') {
          inData = true
          reply('354 end with <CRLF>.<CRLF>')
        } else if (upper === 'QUIT') {
          reply('221 bye')
          socket.end()
        } else reply('500 unknown')
      }
    }
    socket.on('data', onData)
    socket.on('error', () => {})
    if (options.silentAfterGreeting !== true) reply('220 fake.test ESMTP')
  }

  const server =
    mode === 'implicit'
      ? tls.createServer({ key: TEST_KEY, cert: TEST_CERT }, handle as (s: tls.TLSSocket) => void)
      : net.createServer(handle)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as net.AddressInfo).port,
    capture,
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

/** Run a send expected to fail and return the SmtpError it rejected with. */
async function failure(send: Promise<unknown>): Promise<SmtpError> {
  try {
    await send
  } catch (error) {
    if (error instanceof SmtpError) return error
    throw error
  }
  throw new Error('Expected the send to fail.')
}

const trust = { tls: { ca: TEST_CERT } }
let servers: { close: () => void }[] = []
afterEach(() => {
  for (const server of servers) server.close()
  servers = []
})
const start = async (options: FakeOptions = {}) => {
  const server = await fakeServer(options)
  servers.push(server)
  return server
}

const mail = (): Mailable =>
  new Mailable()
    .from({ email: 'sender@x.test', name: 'App' })
    .to('a@y.test')
    .subject('Hello')
    .text('Body text')

describe('SmtpTransport - plain connection (local catcher)', () => {
  it('delivers a message and returns its Message-ID', async () => {
    const server = await start()
    const transport = new SmtpTransport({
      host: '127.0.0.1',
      port: server.port,
      encryption: 'none',
      hostname: 'client.test',
    })
    const sent = await transport.send(mail().toMessage())
    expect(sent.id).toMatch(/^<.+@x\.test>$/)
    expect(server.capture.commands).toEqual([
      'EHLO client.test',
      'MAIL FROM:<sender@x.test>',
      'RCPT TO:<a@y.test>',
      'DATA',
      'QUIT',
    ])
    expect(server.capture.data).toContain('Subject: Hello\r\n')
    expect(server.capture.data).toContain(`Message-ID: ${sent.id}`)
    expect(server.capture.data).toContain('Body text')
  })

  it('addresses cc and bcc in the envelope but never prints bcc in the headers', async () => {
    const server = await start()
    const message = mail().cc('c@y.test').bcc('hidden@y.test').toMessage()
    await new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'none' }).send(
      message,
    )
    expect(server.capture.commands).toContain('RCPT TO:<hidden@y.test>')
    expect(server.capture.commands).toContain('RCPT TO:<c@y.test>')
    expect(server.capture.data).not.toContain('hidden@y.test')
  })

  it('sends each recipient once even if listed in to and cc', async () => {
    const server = await start()
    await new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'none' }).send(
      mail().cc('a@y.test').toMessage(),
    )
    expect(server.capture.commands.filter((c) => c.startsWith('RCPT'))).toHaveLength(1)
  })

  it('dot-stuffs body lines that start with a dot and survives attachments', async () => {
    const server = await start()
    const message = mail()
      .text('line one\n.starts with a dot\n.\nend')
      .attach(Attachment.fromData('PDF', 'a.pdf'))
      .toMessage()
    await new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'none' }).send(
      message,
    )
    // Un-stuffed by the server: the dotted lines arrive intact, and the lone "." line did not end DATA.
    expect(server.capture.data).toContain('\r\n.starts with a dot\r\n')
    expect(server.capture.data).toContain('\r\n.\r\nend')
    expect(server.capture.data).toContain(Buffer.from('PDF').toString('base64'))
    expect(server.capture.commands.at(-1)).toBe('QUIT')
  })

  it('refuses a message that is invalid before opening any connection', async () => {
    const server = await start()
    const transport = new SmtpTransport({
      host: '127.0.0.1',
      port: server.port,
      encryption: 'none',
    })
    await expect(
      transport.send({ ...mail().toMessage(), subject: 'x\r\nBcc: evil@x.test' }),
    ).rejects.toThrow(/line breaks/)
    expect(server.capture.commands).toEqual([])
  })
})

describe('SmtpTransport - authentication', () => {
  it('logs in with AUTH PLAIN when offered', async () => {
    const server = await start({ auth: ['LOGIN', 'PLAIN'], user: 'me', pass: 's3cret' })
    await new SmtpTransport({
      host: '127.0.0.1',
      port: server.port,
      encryption: 'none',
      username: 'me',
      password: 's3cret',
    }).send(mail().toMessage())
    expect(server.capture.authed).toBe(true)
    expect(server.capture.commands).toContain('AUTH PLAIN')
  })

  it('signs in with an OAuth token, and reports a refused one', async () => {
    const server = await start({ auth: ['PLAIN', 'XOAUTH2'], user: 'me', pass: 'token-1' })
    const options = {
      host: '127.0.0.1',
      port: server.port,
      encryption: 'none' as const,
      username: 'me',
    }
    await new SmtpTransport({ ...options, accessToken: async () => 'token-1' }).send(
      mail().toMessage(),
    )
    expect(server.capture.authed).toBe(true)
    await expect(
      new SmtpTransport({ ...options, accessToken: 'old' }).send(mail().toMessage()),
    ).rejects.toThrow(/token refused/)
  })

  it('falls back to AUTH LOGIN', async () => {
    const server = await start({ auth: ['LOGIN'], user: 'me', pass: 's3cret' })
    await new SmtpTransport({
      host: '127.0.0.1',
      port: server.port,
      encryption: 'none',
      username: 'me',
      password: 's3cret',
    }).send(mail().toMessage())
    expect(server.capture.authed).toBe(true)
    expect(server.capture.commands).toContain('AUTH LOGIN')
  })

  it('reports a rejected login as a permanent SmtpError that does not echo the credentials', async () => {
    const server = await start({ auth: ['PLAIN'], user: 'me', pass: 'right' })
    const error = await failure(
      new SmtpTransport({
        host: '127.0.0.1',
        port: server.port,
        encryption: 'none',
        username: 'me',
        password: 'wrong',
      }).send(mail().toMessage()),
    )
    expect(error.code).toBe(535)
    expect(error.transient).toBe(false)
    expect(error.message).not.toContain('wrong')
    expect(server.capture.commands).not.toContain('MAIL FROM:<sender@x.test>')
  })

  it('errors when a login is set but the server offers no authentication', async () => {
    const server = await start()
    await expect(
      new SmtpTransport({
        host: '127.0.0.1',
        port: server.port,
        encryption: 'none',
        username: 'me',
        password: 'x',
      }).send(mail().toMessage()),
    ).rejects.toThrow(/does not offer authentication/)
  })

  it('refuses to send credentials unencrypted to a non-loopback host', async () => {
    await expect(
      new SmtpTransport({
        host: 'mail.example.test',
        port: 25,
        encryption: 'none',
        username: 'me',
        password: 'x',
      }).send(mail().toMessage()),
    ).rejects.toThrow(/unencrypted/)
  })
})

describe('SmtpTransport - STARTTLS (encryption "tls")', () => {
  it('upgrades to TLS before logging in, then re-announces itself', async () => {
    const server = await start({ mode: 'starttls', auth: ['PLAIN'], user: 'me', pass: 's3cret' })
    await new SmtpTransport({
      host: '127.0.0.1',
      port: server.port,
      encryption: 'tls',
      username: 'me',
      password: 's3cret',
      hostname: 'c.test',
      ...trust,
    }).send(mail().toMessage())
    expect(server.capture.secure).toBe(true)
    expect(server.capture.authed).toBe(true)
    expect(server.capture.commands.slice(0, 3)).toEqual(['EHLO c.test', 'STARTTLS', 'EHLO c.test'])
  })

  it('never downgrades: a server without STARTTLS is an error and nothing is sent', async () => {
    const server = await start({ mode: 'none', auth: ['PLAIN'], user: 'me', pass: 'x' })
    await expect(
      new SmtpTransport({
        host: '127.0.0.1',
        port: server.port,
        encryption: 'tls',
        username: 'me',
        password: 'x',
      }).send(mail().toMessage()),
    ).rejects.toThrow(/STARTTLS/)
    expect(server.capture.authed).toBe(false)
    expect(server.capture.commands).toEqual([expect.stringMatching(/^EHLO/)])
  })

  it('verifies the certificate by default', async () => {
    const server = await start({ mode: 'starttls' })
    await expect(
      new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'tls' }).send(
        mail().toMessage(),
      ),
    ).rejects.toThrow(/TLS|certificate/i)
    expect(server.capture.commands).not.toContain('MAIL FROM:<sender@x.test>')
  })
})

describe('SmtpTransport - implicit TLS (encryption "ssl")', () => {
  it('connects over TLS and delivers', async () => {
    const server = await start({ mode: 'implicit', auth: ['PLAIN'], user: 'me', pass: 's3cret' })
    await new SmtpTransport({
      host: '127.0.0.1',
      port: server.port,
      encryption: 'ssl',
      username: 'me',
      password: 's3cret',
      ...trust,
    }).send(mail().toMessage())
    expect(server.capture.secure).toBe(true)
    expect(server.capture.authed).toBe(true)
    expect(server.capture.data).toContain('Subject: Hello')
  })

  it('rejects an untrusted certificate', async () => {
    const server = await start({ mode: 'implicit' })
    await expect(
      new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'ssl' }).send(
        mail().toMessage(),
      ),
    ).rejects.toThrow()
  })
})

describe('SmtpTransport - failures', () => {
  it('fails (permanently) when any recipient is rejected, naming it', async () => {
    const server = await start({ rejectRcpt: ['bad@y.test'] })
    const error = await failure(
      new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'none' }).send(
        mail().to('bad@y.test').toMessage(),
      ),
    )
    expect(error.message).toContain('bad@y.test')
    expect(error.transient).toBe(false)
    expect(server.capture.commands).not.toContain('DATA')
  })

  it('surfaces a rejection of the message itself', async () => {
    const server = await start({ rejectData: true })
    await expect(
      new SmtpTransport({ host: '127.0.0.1', port: server.port, encryption: 'none' }).send(
        mail().toMessage(),
      ),
    ).rejects.toThrow(/554/)
  })

  it('reports a refused connection', async () => {
    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const { port } = probe.address() as net.AddressInfo
    await new Promise((resolve) => probe.close(resolve))
    const error = await failure(
      new SmtpTransport({ host: '127.0.0.1', port, encryption: 'none' }).send(mail().toMessage()),
    )
    expect(error.transient).toBe(true)
  })

  it('times out when the server never answers', async () => {
    const server = await start({ silentAfterGreeting: true })
    await expect(
      new SmtpTransport({
        host: '127.0.0.1',
        port: server.port,
        encryption: 'none',
        timeout: 150,
      }).send(mail().toMessage()),
    ).rejects.toThrow(/did not answer/)
  })

  it('requires a host', () => {
    expect(() => new SmtpTransport({ host: '' })).toThrow(/host/)
  })
})

describe('MailManager smtp mailer', () => {
  it('is registered when smtp options are given and sends through the transport', async () => {
    const server = await start()
    const manager = new MailManager({
      default: 'smtp',
      smtp: { host: '127.0.0.1', port: server.port, encryption: 'none' },
    })
    await manager.mailer().send(mail())
    expect(server.capture.data).toContain('Subject: Hello')
  })

  it('is not defined without smtp options', () => {
    expect(() => new MailManager().mailer('smtp')).toThrow(/not defined/)
  })
})

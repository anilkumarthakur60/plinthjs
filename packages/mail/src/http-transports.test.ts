import { describe, expect, it } from 'vitest'

import {
  MailgunTransport,
  MailHttpError,
  PostmarkTransport,
  ResendTransport,
  SesTransport,
} from './http-transports'
import { Attachment } from './mailable'

import type { EmailMessage } from './mailable'

const message = (extra: Partial<EmailMessage> = {}): EmailMessage => ({
  from: { email: 'from@example.com', name: 'Sender "Co"' },
  to: [{ email: 'to@example.com', name: 'To Person' }],
  cc: [{ email: 'cc@example.com' }],
  bcc: [{ email: 'bcc@example.com' }],
  replyTo: [{ email: 'reply@example.com' }],
  subject: 'Héllo',
  text: 'plain',
  html: '<p>html</p>',
  attachments: [Attachment.fromData('PDFDATA', 'a.pdf', { mime: 'application/pdf' })],
  tags: ['shipment'],
  metadata: { order_id: 42 },
  headers: { 'X-Custom': 'yes' },
  ...extra,
})

interface Call {
  url: string
  init: RequestInit
}
function fakeFetch(reply: { status?: number; body?: unknown; text?: string } = {}): {
  fetch: typeof fetch
  calls: Call[]
} {
  const calls: Call[] = []
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url: typeof url === 'string' ? url : (url as URL).href, init: init ?? {} })
      return new Response(reply.text ?? JSON.stringify(reply.body ?? {}), {
        status: reply.status ?? 200,
      })
    },
  }
}
const json = (call: Call | undefined): Record<string, unknown> =>
  JSON.parse(call?.init.body as string) as Record<string, unknown>

describe('PostmarkTransport', () => {
  it('maps the message onto the Postmark email API', async () => {
    const { fetch, calls } = fakeFetch({ body: { MessageID: 'pm-1', ErrorCode: 0 } })
    const sent = await new PostmarkTransport({
      token: 'TOKEN',
      messageStreamId: 'outbound',
      fetch,
    }).send(message())
    expect(sent.id).toBe('pm-1')
    expect(calls[0]?.url).toBe('https://api.postmarkapp.com/email')
    expect((calls[0]?.init.headers as Record<string, string>)['X-Postmark-Server-Token']).toBe(
      'TOKEN',
    )
    expect(json(calls[0])).toMatchObject({
      From: String.raw`"Sender \"Co\"" <from@example.com>`,
      To: '"To Person" <to@example.com>',
      Cc: 'cc@example.com',
      Bcc: 'bcc@example.com',
      ReplyTo: 'reply@example.com',
      Subject: 'Héllo',
      TextBody: 'plain',
      HtmlBody: '<p>html</p>',
      Tag: 'shipment',
      Metadata: { order_id: '42' },
      MessageStream: 'outbound',
      Headers: [{ Name: 'X-Custom', Value: 'yes' }],
      Attachments: [
        {
          Name: 'a.pdf',
          Content: Buffer.from('PDFDATA').toString('base64'),
          ContentType: 'application/pdf',
        },
      ],
    })
  })

  it('reports a refusal with its status and the service message, marking 5xx and 429 transient', async () => {
    const refused = new PostmarkTransport({
      token: 't',
      fetch: fakeFetch({ status: 422, body: { Message: 'Inactive recipient' } }).fetch,
    })
    await expect(refused.send(message())).rejects.toMatchObject({
      status: 422,
      transient: false,
      message: expect.stringContaining('Inactive recipient') as string,
    })
    for (const status of [429, 500, 503]) {
      const down = new PostmarkTransport({
        token: 't',
        fetch: fakeFetch({ status, text: 'x' }).fetch,
      })
      await expect(down.send(message())).rejects.toMatchObject({ transient: true })
    }
  })

  it('maps a network failure to a transient MailHttpError and never leaks the token', async () => {
    const t = new PostmarkTransport({
      token: 'SECRET-TOKEN',
      fetch: async () => {
        throw new Error('ECONNRESET')
      },
    })
    const error = await t.send(message()).catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(MailHttpError)
    expect(error).toMatchObject({ status: null, transient: true })
    expect((error as Error).message).not.toContain('SECRET-TOKEN')
  })

  it('refuses a message with no sender or no recipients before calling the service', async () => {
    const { fetch, calls } = fakeFetch()
    const t = new PostmarkTransport({ token: 't', fetch })
    await expect(t.send(message({ from: null }))).rejects.toThrow(/from/)
    await expect(t.send(message({ to: [], cc: [], bcc: [] }))).rejects.toThrow(/recipient/)
    expect(calls).toHaveLength(0)
  })
})

describe('ResendTransport', () => {
  it('maps the message onto the Resend API', async () => {
    const { fetch, calls } = fakeFetch({ body: { id: 're-1' } })
    const sent = await new ResendTransport({ key: 'KEY', fetch }).send(message())
    expect(sent.id).toBe('re-1')
    expect(calls[0]?.url).toBe('https://api.resend.com/emails')
    expect((calls[0]?.init.headers as Record<string, string>)['Authorization']).toBe('Bearer KEY')
    expect(json(calls[0])).toMatchObject({
      to: ['"To Person" <to@example.com>'],
      cc: ['cc@example.com'],
      bcc: ['bcc@example.com'],
      reply_to: ['reply@example.com'],
      subject: 'Héllo',
      headers: { 'X-Custom': 'yes' },
      tags: [
        { name: 'shipment', value: 'true' },
        { name: 'order_id', value: '42' },
      ],
      attachments: [
        {
          filename: 'a.pdf',
          content: Buffer.from('PDFDATA').toString('base64'),
          content_type: 'application/pdf',
        },
      ],
    })
  })

  it('reads path attachments through the injected reader', async () => {
    const { fetch, calls } = fakeFetch({ body: { id: 'x' } })
    const t = new ResendTransport({
      key: 'k',
      fetch,
      readFile: async (path) => Buffer.from(`file:${path}`),
    })
    await t.send(message({ attachments: [Attachment.fromPath('/tmp/report.csv')] }))
    expect((json(calls[0])['attachments'] as { content: string }[])[0]?.content).toBe(
      Buffer.from('file:/tmp/report.csv').toString('base64'),
    )
  })
})

describe('MailgunTransport', () => {
  it('posts the raw MIME to the domain endpoint with basic auth, every recipient (bcc included) and tags/variables', async () => {
    const { fetch, calls } = fakeFetch({ body: { id: '<mg-1@x>', message: 'Queued' } })
    const sent = await new MailgunTransport({
      domain: 'mg.example.com',
      secret: 'KEY',
      endpoint: 'api.eu.mailgun.net',
      fetch,
    }).send(message())
    expect(sent.id).toBe('<mg-1@x>')
    expect(calls[0]?.url).toBe('https://api.eu.mailgun.net/v3/mg.example.com/messages.mime')
    expect((calls[0]?.init.headers as Record<string, string>)['Authorization']).toBe(
      `Basic ${Buffer.from('api:KEY').toString('base64')}`,
    )
    const form = calls[0]?.init.body as FormData
    expect(form.getAll('to')).toEqual(['to@example.com', 'cc@example.com', 'bcc@example.com'])
    expect(form.getAll('o:tag')).toEqual(['shipment'])
    expect(form.get('v:order_id')).toBe('42')
    const mime = await (form.get('message') as File).text()
    expect(mime).toContain('Subject: =?UTF-8?')
    expect(mime).toContain('X-Custom: yes')
    expect(mime).not.toContain('bcc@example.com')
  })
})

describe('SesTransport', () => {
  const credentials = {
    key: 'AKIDEXAMPLE',
    secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    region: 'eu-west-2',
    now: () => Date.UTC(2026, 11, 13, 17, 30, 45),
  }

  it('posts a signed SES v2 raw message with every recipient and the tags', async () => {
    const { fetch, calls } = fakeFetch({ body: { MessageId: 'ses-1' } })
    const sent = await new SesTransport({
      ...credentials,
      fetch,
      options: { ConfigurationSetName: 'MySet' },
    }).send(message())
    expect(sent.id).toBe('ses-1')
    expect(calls[0]?.url).toBe('https://email.eu-west-2.amazonaws.com/v2/email/outbound-emails')
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['authorization']).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261213\/eu-west-2\/ses\/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
    )
    expect(headers['x-amz-date']).toBe('20261213T173045Z')
    expect(headers).not.toHaveProperty('host')
    const body = json(calls[0])
    expect(body).toMatchObject({
      FromEmailAddress: String.raw`"Sender \"Co\"" <from@example.com>`,
      Destination: {
        ToAddresses: ['to@example.com'],
        CcAddresses: ['cc@example.com'],
        BccAddresses: ['bcc@example.com'],
      },
      EmailTags: [
        { Name: 'shipment', Value: 'true' },
        { Name: 'order_id', Value: '42' },
      ],
      ConfigurationSetName: 'MySet',
    })
    const raw = Buffer.from(
      (body['Content'] as { Raw: { Data: string } }).Raw.Data,
      'base64',
    ).toString()
    expect(raw).toContain('From: ')
    expect(raw).not.toContain('bcc@example.com')
  })

  it('turns the tenant and list-management headers into request fields and removes them from the message', async () => {
    const { fetch, calls } = fakeFetch({ body: { MessageId: 'x' } })
    await new SesTransport({ ...credentials, fetch }).send(
      message({
        headers: {
          'X-Ses-Tenant-Name': 'tenant-1',
          'X-Ses-List-Management-Options': 'contactListName=MyList;topicName=MyTopic',
        },
      }),
    )
    const body = json(calls[0])
    expect(body).toMatchObject({
      TenantName: 'tenant-1',
      ListManagementOptions: { ContactListName: 'MyList', TopicName: 'MyTopic' },
    })
    expect(
      Buffer.from((body['Content'] as { Raw: { Data: string } }).Raw.Data, 'base64').toString(),
    ).not.toContain('X-Ses-')
  })

  it('signs the session token too', async () => {
    const { fetch, calls } = fakeFetch({ body: {} })
    await new SesTransport({ ...credentials, token: 'TOKEN', fetch }).send(message())
    expect((calls[0]?.init.headers as Record<string, string>)['x-amz-security-token']).toBe('TOKEN')
  })
})

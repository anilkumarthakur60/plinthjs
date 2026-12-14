/**
 * AWS Signature Version 4 for a POST with a JSON/text body and no query string - all the SES
 * transport needs. Pure: the time is passed in.
 */

import { createHash, createHmac } from 'node:crypto'

/** What to sign. */
export interface SigV4Request {
  /** The full request URL (no query string). */
  url: URL
  /** AWS service signing name, e.g. `ses`. */
  service: string
  region: string
  key: string
  secret: string
  /** Session token for temporary credentials. */
  token?: string
  /** Headers to send and sign, lower-case names (`host`, `content-length` and the dates are added). */
  headers: Record<string, string>
  body: string
  /** Epoch milliseconds. */
  now: number
}

const hmac = (key: string | Buffer, data: string): Buffer =>
  createHmac('sha256', key).update(data).digest()
const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex')

/** The complete header set to send, including `authorization`. */
export function signRequest(request: SigV4Request): Record<string, string> {
  const date = new Date(request.now).toISOString().replaceAll(/[:-]|\.\d{3}/g, '')
  const day = date.slice(0, 8)
  const headers: Record<string, string> = {
    ...request.headers,
    'content-length': String(Buffer.byteLength(request.body)),
    host: request.url.host,
    'x-amz-date': date,
  }
  if (request.token !== undefined) headers['x-amz-security-token'] = request.token
  // eslint-disable-next-line unicorn/no-array-sort -- the build target (ES2022) has no `toSorted`; this array is local
  const names = Object.keys(headers).sort()
  const canonical = [
    'POST',
    request.url.pathname === '' ? '/' : request.url.pathname,
    '',
    names.map((name) => `${name}:${headers[name]?.trim() ?? ''}`).join('\n') + '\n',
    names.join(';'),
    sha256(request.body),
  ].join('\n')
  const scope = `${day}/${request.region}/${request.service}/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n')
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${request.secret}`, day), request.region), request.service),
    'aws4_request',
  )
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex')
  headers['authorization'] =
    `AWS4-HMAC-SHA256 Credential=${request.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`
  return headers
}

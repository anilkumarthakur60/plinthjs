import { describe, expect, it } from 'vitest'

import { signRequest } from './sigv4'

const base = {
  url: new URL('https://email.eu-west-2.amazonaws.com/v2/email/outbound-emails'),
  service: 'ses',
  region: 'eu-west-2',
  key: 'AKIDEXAMPLE',
  secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ a: 'é' }),
  now: Date.UTC(2026, 11, 13, 17, 30, 45),
}

describe('signRequest', () => {
  // Expected values come from the independent `aws4` package signing the same request.
  it('produces the signature an independent implementation produces', () => {
    expect(signRequest(base)['authorization']).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261213/eu-west-2/ses/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-date, Signature=d20bc5494269dc6c5de2d7b30d6460df9b748dbec3c114617da2b77b744ecbae',
    )
  })

  it('signs the session token header when given', () => {
    const signed = signRequest({ ...base, token: 'TOK' })
    expect(signed['x-amz-security-token']).toBe('TOK')
    expect(signed['authorization']).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261213/eu-west-2/ses/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-date;x-amz-security-token, Signature=1b92000ad8e37b19f44b8f514c49af6444855e56ae773d134cfa4ae342fb6ece',
    )
  })
})

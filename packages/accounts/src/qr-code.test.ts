import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import { qrModules, qrSvg } from './qr-code'

const digest = (text: string): string =>
  createHash('sha256')
    .update(
      qrModules(text)
        .map((row) => row.map(Number).join(''))
        .join('\n'),
    )
    .digest('hex')
    .slice(0, 16)

// These codes were read back with a QR scanner when the digests were recorded.
it.each([
  ['A', 21, 'bc9009ae87ca68f1'],
  [
    `otpauth://totp/app:me%40example.com?secret=${'JBSWY3DP'.repeat(4)}&issuer=app`,
    41,
    '6e20ba9561a61ed4',
  ],
  ['x'.repeat(700), 101, '8ad4806410186a33'],
])('encodes text %#', (text, size, expected) => {
  expect(qrModules(text)).toHaveLength(size)
  expect(digest(text)).toBe(expected)
})

it('draws an svg with a label, and refuses text that is too long', () => {
  const svg = qrSvg('hello', { label: 'Scan "me"' })
  expect(svg).toContain('viewBox="0 0 29 29"')
  expect(svg).toContain('aria-label="Scan &quot;me&quot;"')
  expect(() => qrModules('x'.repeat(2332))).toThrow(RangeError)
})

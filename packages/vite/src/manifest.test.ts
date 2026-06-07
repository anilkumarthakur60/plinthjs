import { describe, expect, it } from 'vitest'

import { parseManifest } from './manifest'

describe('parseManifest', () => {
  it('parses a manifest object', () => {
    const manifest = parseManifest(
      JSON.stringify({
        'resources/js/app.ts': { file: 'assets/app.123.js', isEntry: true },
      }),
    )
    expect(manifest['resources/js/app.ts']?.file).toBe('assets/app.123.js')
    expect(manifest['resources/js/app.ts']?.isEntry).toBe(true)
  })

  it('throws on non-object JSON', () => {
    expect(() => parseManifest('"a string"')).toThrow(/expected a JSON object/)
    expect(() => parseManifest('null')).toThrow(/expected a JSON object/)
  })

  it('throws on malformed JSON', () => {
    expect(() => parseManifest('{not json')).toThrow()
  })
})

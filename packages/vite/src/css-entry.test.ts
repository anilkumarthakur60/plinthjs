import { describe, expect, it } from 'vitest'

import { Vite } from './vite'

const MANIFEST = JSON.stringify({
  'resources/js/app.ts': { file: 'assets/app.4f3a.js', isEntry: true },
  'resources/css/app.css': {
    file: 'assets/app.55aa.css',
    src: 'resources/css/app.css',
    isEntry: true,
  },
})

const fileSystem = {
  exists: (path: string) => path === 'public/build/manifest.json',
  read: () => MANIFEST,
}

describe('Vite.tags() - a CSS entry in build mode', () => {
  it('renders a stylesheet link, never a <script> for the built .css file', () => {
    const html = new Vite({ fileSystem }).tags(['resources/js/app.ts', 'resources/css/app.css'])
    expect(html).toContain('<link rel="stylesheet" href="/build/assets/app.55aa.css"')
    expect(html).not.toMatch(/<script[^>]*app\.55aa\.css/)
    expect(html).toContain('<script type="module" src="/build/assets/app.4f3a.js"')
  })
})

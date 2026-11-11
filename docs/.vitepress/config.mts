import { readFileSync, readdirSync } from 'node:fs'
import { defineConfig } from 'vitepress'

type Item = { text: string; link: string }
const packages: Item[] = JSON.parse(
  readFileSync(new URL('./packages.json', import.meta.url), 'utf8'),
) as Item[]

const groups: Record<string, string[]> = {
  Foundation: ['support', 'contracts', 'core', 'console', 'logging', 'localization'],
  'HTTP and web': [
    'http',
    'http-client',
    'session',
    'validation',
    'view',
    'vite',
    'vite-plugin',
    'websockets',
    'cluster',
  ],
  'Data and cache': ['database', 'orm', 'cache', 'redis', 'storage', 'search', 'encryption'],
  'Auth and security': [
    'auth',
    'authorization',
    'accounts',
    'api-tokens',
    'oauth-client',
    'oauth-server',
    'rate-limiter',
  ],
  'Queues and messaging': [
    'queue',
    'queue-supervisor',
    'bus',
    'events',
    'mail',
    'notifications',
    'broadcasting',
    'scheduling',
    'concurrency',
    'process',
  ],
  'Tooling and observability': [
    'feature-flags',
    'inspector',
    'monitor',
    'repl',
    'create-plinthjs-app',
  ],
}
const bySlug = new Map(packages.map((p) => [p.link.replace('/packages/', ''), p]))
const packageSidebar = [
  { text: 'All packages', link: '/packages/' },
  ...Object.entries(groups).map(([text, slugs]) => ({
    text,
    collapsed: false,
    items: slugs.flatMap((s) => (bySlug.has(s) ? [bySlug.get(s)!] : [])),
  })),
]

const adrs = readdirSync(new URL('../adr', import.meta.url))
  .filter((f) => /^\d{4}-.*\.md$/.test(f) && !f.startsWith('0000'))
  .sort()
  .map((f) => ({
    text: f
      .replace(/\.md$/, '')
      .replace(/^(\d{4})-/, 'ADR $1: ')
      .replaceAll('-', ' '),
    link: `/adr/${f.replace(/\.md$/, '')}`,
  }))

export default defineConfig({
  title: 'Plinth',
  description: 'A batteries-included, dependency-free full-stack framework for TypeScript.',
  base: process.env.DOCS_BASE ?? '/js-framework/',
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: true,
  srcExclude: ['scope/**', 'adr/0000-template.md', 'adr/README.md'],
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Packages', link: '/packages/' },
      { text: 'Decisions', link: '/adr/0001-nestjs-as-runtime' },
      { text: 'GitHub', link: 'https://github.com/anilkumarthakur60/js-framework' },
    ],
    sidebar: {
      '/guide/': [
        {
          text: 'Guide',
          items: [
            { text: 'Getting started', link: '/guide/getting-started' },
            { text: 'Use with another framework', link: '/guide/other-frameworks' },
            { text: 'Releasing', link: '/guide/releasing' },
          ],
        },
      ],
      '/packages/': packageSidebar,
      '/adr/': [{ text: 'Architecture decisions', items: adrs }],
    },
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/anilkumarthakur60/js-framework' }],
    editLink: {
      pattern: 'https://github.com/anilkumarthakur60/js-framework/edit/main/docs/:path',
    },
    footer: { message: 'Released under the MIT License.' },
  },
})

import { existsSync, readFileSync } from 'node:fs'
import { defineConfig, type DefaultTheme } from 'vitepress'

type Sidebar = DefaultTheme.SidebarItem[]

const manual: Sidebar = [
  {
    text: 'Prologue',
    items: [{ text: 'Introduction', link: '/introduction' }],
  },
  {
    text: 'Getting Started',
    items: [
      { text: 'Installation', link: '/getting-started/installation' },
      { text: 'Configuration', link: '/getting-started/configuration' },
      { text: 'Directory Structure', link: '/getting-started/structure' },
      { text: 'Deployment', link: '/getting-started/deployment' },
      { text: 'Deploy to a Server', link: '/getting-started/deploy-to-a-server' },
      { text: 'Deploy with Docker', link: '/getting-started/deploy-with-docker' },
      { text: 'The plinth Command', link: '/getting-started/cli' },
      { text: 'Using Packages on Their Own', link: '/getting-started/standalone-packages' },
    ],
  },
  {
    text: 'Architecture Concepts',
    items: [
      { text: 'Request Lifecycle', link: '/concepts/lifecycle' },
      { text: 'Service Container', link: '/concepts/container' },
      { text: 'Service Providers', link: '/concepts/providers' },
      { text: 'Facades', link: '/concepts/facades' },
    ],
  },
  {
    text: 'The Basics',
    items: [
      { text: 'Routing', link: '/basics/routing' },
      { text: 'Middleware', link: '/basics/middleware' },
      { text: 'CSRF Protection', link: '/basics/csrf' },
      { text: 'Controllers', link: '/basics/controllers' },
      { text: 'Requests', link: '/basics/requests' },
      { text: 'Responses', link: '/basics/responses' },
      { text: 'Views', link: '/basics/views' },
      { text: 'Asset Bundling (Vite)', link: '/basics/vite' },
      { text: 'URL Generation', link: '/basics/urls' },
      { text: 'HTTP Session', link: '/basics/session' },
      { text: 'Validation', link: '/basics/validation' },
      { text: 'Error Handling', link: '/basics/errors' },
      { text: 'Logging', link: '/basics/logging' },
    ],
  },
  {
    text: 'Digging Deeper',
    items: [
      { text: 'Console', link: '/digging-deeper/console' },
      { text: 'Broadcasting', link: '/digging-deeper/broadcasting' },
      { text: 'WebSockets', link: '/digging-deeper/websockets' },
      { text: 'Cache', link: '/digging-deeper/cache' },
      { text: 'Collections', link: '/digging-deeper/collections' },
      { text: 'Concurrency', link: '/digging-deeper/concurrency' },
      { text: 'Context', link: '/digging-deeper/context' },
      { text: 'Events', link: '/digging-deeper/events' },
      { text: 'File Storage', link: '/digging-deeper/filesystem' },
      { text: 'Feature Flags', link: '/digging-deeper/feature-flags' },
      { text: 'Helpers', link: '/digging-deeper/helpers' },
      { text: 'HTTP Client', link: '/digging-deeper/http-client' },
      { text: 'Localization', link: '/digging-deeper/localization' },
      { text: 'Mail', link: '/digging-deeper/mail' },
      { text: 'Notifications', link: '/digging-deeper/notifications' },
      { text: 'Processes', link: '/digging-deeper/process' },
      { text: 'Queues', link: '/digging-deeper/queues' },
      { text: 'Rate Limiting', link: '/digging-deeper/rate-limiting' },
      { text: 'Redis', link: '/digging-deeper/redis' },
      { text: 'REPL', link: '/digging-deeper/repl' },
      { text: 'Search', link: '/digging-deeper/search' },
      { text: 'Task Scheduling', link: '/digging-deeper/scheduling' },
    ],
  },
  {
    text: 'Security',
    items: [
      { text: 'Authentication', link: '/security/authentication' },
      { text: 'Authorization', link: '/security/authorization' },
      { text: 'Account Actions', link: '/security/accounts' },
      { text: 'Passwords and Verification', link: '/security/passwords-and-verification' },
      { text: 'Encryption', link: '/security/encryption' },
      { text: 'Hashing', link: '/security/hashing' },
      { text: 'API Tokens', link: '/security/api-tokens' },
      { text: 'OAuth Client', link: '/security/oauth-client' },
      { text: 'OAuth Server', link: '/security/oauth-server' },
    ],
  },
  {
    text: 'Database',
    items: [
      { text: 'Getting Started', link: '/database/getting-started' },
      { text: 'Query Builder', link: '/database/query-builder' },
      { text: 'Pagination', link: '/database/pagination' },
      { text: 'Migrations', link: '/database/migrations' },
      { text: 'Seeding', link: '/database/seeding' },
    ],
  },
  {
    text: 'ORM',
    items: [
      { text: 'Getting Started', link: '/orm/getting-started' },
      { text: 'Relationships', link: '/orm/relationships' },
      { text: 'Mutators and Casting', link: '/orm/mutators-and-casts' },
      { text: 'Serialization', link: '/orm/serialization' },
      { text: 'API Resources', link: '/orm/resources' },
      { text: 'Factories', link: '/orm/factories' },
      { text: 'Events and Observers', link: '/orm/events' },
    ],
  },
  {
    text: 'Operations',
    items: [
      { text: 'Inspector', link: '/operations/inspector' },
      { text: 'Monitor', link: '/operations/monitor' },
      { text: 'Queue Supervisor', link: '/operations/queue-supervisor' },
      { text: 'Persistent Server', link: '/operations/persistent-server' },
    ],
  },
  {
    text: 'Testing',
    items: [{ text: 'Getting Started', link: '/testing/overview' }],
  },
  {
    text: 'Project',
    items: [{ text: 'Releasing', link: '/project/releasing' }],
  },
]

// The API reference sidebar is generated by TypeDoc (`pnpm docs:api`). VitePress embeds the whole
// sidebar in every page, and the full generated tree has about 1,600 entries, which made each of
// the 1,400+ pages about 350 KB (a 1.2 GB site). So the sidebar lists the packages only; each
// package's index page lists its classes, functions and types.
type TypedocItem = { text: string; link?: string }
const apiSidebarFile = new URL('../api/typedoc-sidebar.json', import.meta.url)
const api: Sidebar = existsSync(apiSidebarFile)
  ? (JSON.parse(readFileSync(apiSidebarFile, 'utf8')) as TypedocItem[]).map((pkg) => ({
      text: pkg.text,
      link: pkg.link?.replace(/^\/docs/, '').replace(/\.md$/, ''),
    }))
  : []

export default defineConfig({
  title: 'Plinth',
  description: 'A batteries-included, dependency-free full-stack framework for TypeScript.',
  base: process.env.DOCS_BASE ?? '/',
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: [/_media/, /^\.\/(docs|LICENSE|create-plinthjs-app|0\d{3})/],
  srcExclude: ['scope/**', 'adr/**', 'api/_media/**'],
  markdown: {
    config(md) {
      // Inline code such as `{{ name }}` must stay literal, not be evaluated as Vue.
      const inline = md.renderer.rules.code_inline
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        tokens[idx]?.attrSet('v-pre', '')
        return inline
          ? inline(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
      }
    },
  },
  themeConfig: {
    nav: [
      { text: 'Documentation', link: '/introduction' },
      { text: 'API Reference', link: '/api/' },
      { text: 'GitHub', link: 'https://github.com/anilkumarthakur60/plinthjs' },
    ],
    sidebar: {
      '/api/': [{ text: 'API Reference', link: '/api/' }, ...api],
      '/': manual,
    },
    outline: { level: [2, 3] },
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/anilkumarthakur60/plinthjs' }],
    editLink: {
      pattern: 'https://github.com/anilkumarthakur60/plinthjs/edit/main/docs/:path',
    },
    footer: { message: 'Released under the MIT License.' },
  },
})

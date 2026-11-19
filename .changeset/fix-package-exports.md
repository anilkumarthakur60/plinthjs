---
'@plinthjs/accounts': patch
'@plinthjs/api-tokens': patch
'@plinthjs/auth': patch
'@plinthjs/authorization': patch
'@plinthjs/broadcasting': patch
'@plinthjs/bus': patch
'@plinthjs/cache': patch
'@plinthjs/cli': patch
'@plinthjs/cluster': patch
'@plinthjs/concurrency': patch
'@plinthjs/console': patch
'@plinthjs/contracts': patch
'@plinthjs/core': patch
'@plinthjs/database': patch
'@plinthjs/encryption': patch
'@plinthjs/events': patch
'@plinthjs/feature-flags': patch
'@plinthjs/http-client': patch
'@plinthjs/http': patch
'@plinthjs/inspector': patch
'@plinthjs/localization': patch
'@plinthjs/logging': patch
'@plinthjs/mail': patch
'@plinthjs/monitor': patch
'@plinthjs/notifications': patch
'@plinthjs/oauth-client': patch
'@plinthjs/oauth-server': patch
'@plinthjs/orm': patch
'@plinthjs/process': patch
'@plinthjs/queue-supervisor': patch
'@plinthjs/queue': patch
'@plinthjs/rate-limiter': patch
'@plinthjs/redis': patch
'@plinthjs/repl': patch
'@plinthjs/scheduling': patch
'@plinthjs/search': patch
'@plinthjs/session': patch
'@plinthjs/storage': patch
'@plinthjs/support': patch
'@plinthjs/validation': patch
'@plinthjs/view': patch
'@plinthjs/vite-plugin': patch
'@plinthjs/vite': patch
'@plinthjs/websockets': patch
'create-plinthjs-app': patch
---

Fix how the packages are published and how new apps start:

- Give every package separate `types` for `import` and `require` (`index.d.ts` and `index.d.cts`), so CommonJS consumers get correctly resolved types. publint and "are the types wrong" now pass for all packages.
- `@plinthjs/vite-plugin` also exports `plinth` by name, so its CommonJS build matches its types.
- `@plinthjs/cli` reports its real version from `plinth --version` and `plinth about` (it was stuck at 0.1.1).
- Generated apps name their example tests `Example.test.ts`, so `npm test` finds and runs them.

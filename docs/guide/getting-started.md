# Getting started

## Create an app

```bash
npm create plinthjs-app blog       # or: pnpm create plinthjs-app blog
cd blog
pnpm dev                           # serves on node:http
```

Pick a **stack** when prompted, or pass a flag:

- `--web`: routes, controllers and a frontend (server-rendered `.plinth` views by default, or `--vue` / `--react`).
- `--api`: a lean JSON API with validation.

The web stack ships complete session authentication (register, login, logout, CSRF protection, hashed passwords) and a protected dashboard. See the [`create-plinthjs-app`](/packages/create-plinthjs-app) page for every flag.

Requires Node.js 22 or newer.

## Install a single package

Every package is published on its own under the `@plinthjs` scope:

```bash
pnpm add @plinthjs/cache
```

```ts
import { arrayCache } from '@plinthjs/cache'

const cache = arrayCache()
await cache.put('answer', 42, 60)
await cache.remember('user:1', 300, async () => loadUser(1))
```

Browse the [package list](/packages/) for what each one does.

## Where to go next

- [Use with another framework](/guide/other-frameworks): which packages work standalone.
- [Architecture decisions](/adr/0001-nestjs-as-runtime): why things are built the way they are.

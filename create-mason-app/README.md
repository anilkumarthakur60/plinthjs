# create-mason-app

> Scaffold a new [Mason](../README.md) application — the `laravel new` equivalent for the
> JavaScript ecosystem.

Mason is a faithful, **dependency-free** TypeScript recreation of the Laravel framework. This is
its project scaffolder: one command spins up a ready-to-run app wired to the `@mason/*` packages.

## Usage

Use the standard npm `create` convention (no global install needed):

```bash
npm  create mason-app@latest blog     # npm
pnpm create mason-app blog            # pnpm
yarn create mason-app blog            # yarn
npx  create-mason-app blog            # equivalent, explicit

cd blog
npm install
npm run dev                           # boots an HTTP server on node:http (default :3000)
```

Run it without a name to be prompted for everything interactively.

## Starter stacks

You're asked to pick a stack (or pass a flag):

| Stack   | Flag    | Includes                                                                   |
| ------- | ------- | -------------------------------------------------------------------------- |
| **web** | `--web` | Routes + controllers + Blade-equivalent views (`@mason/view`) + session    |
| **api** | `--api` | Lean JSON controllers + request validation (`@mason/validation`), no views |

## Options

| Flag                 | Description                                                        |
| -------------------- | ------------------------------------------------------------------ |
| `<name>`             | Project directory/name (positional; prompted if omitted)           |
| `--stack=<web\|api>` | Choose the starter stack (or use `--web` / `--api`)                |
| `--no-git`           | Skip initialising a git repository                                 |
| `--no-install`       | Skip installing dependencies                                       |
| `--link`             | Use `workspace:*` for `@mason/*` deps (for in-monorepo dogfooding) |
| `-h`, `--help`       | Show help                                                          |
| `-v`, `--version`    | Show the version                                                   |

The package manager is auto-detected from `npm_config_user_agent` (npm / pnpm / yarn).

## What it generates

A **web** project looks like:

```
blog/
├── package.json                 # deps: @mason/core, @mason/http, @mason/view, @mason/session
├── tsconfig.json
├── .env.example
├── .gitignore
├── README.md
├── resources/
│   └── views/home.mason         # Blade-equivalent template
└── src/
    ├── main.ts                  # boots Application → Router → HttpKernel → serve (node:http)
    ├── config/app.ts
    ├── providers/AppServiceProvider.ts
    ├── controllers/HomeController.ts
    └── routes/web.ts
```

The **api** stack is the same minus `resources/views`, with a JSON `HealthController` and
`@mason/validation` instead of view/session.

## Requirements

- **Node.js 22+** (the framework builds on modern Node built-ins; `@mason/database` uses
  `node:sqlite`).

## A note on installing the generated app

The generated `package.json` pins `@mason/*` at `^0.1.0`, so a plain `npm install` resolves them
**once those packages are published to npm**. Until then:

- Inside the Mason monorepo, scaffold with `--link` to get `workspace:*` ranges that resolve
  through the workspace, or
- Link the local build into the project's `node_modules/@mason/*` (the framework packages ship a
  built `dist/`) and run with `tsx`.

After publishing (`pnpm release`), `npm install && npm run dev` just works, anywhere.

## How it's built

`create-mason-app` is a small Node CLI that dogfoods Mason's own `@mason/console` prompt suite. The
two starter stacks are embedded as data and written through a pure, fs-seam-injected `scaffold()`
function, so the generator is fully unit-tested without touching disk.

## License

[MIT](../LICENSE)

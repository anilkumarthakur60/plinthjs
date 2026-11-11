# Installation

## Introduction

There are two ways to start with Plinth. The scaffolder, `create-plinthjs-app`, generates a complete application with the packages already wired together. Alternatively you can add individual `@plinthjs` packages to a project you already have. This page covers both.

## Requirements

Plinth runs on Node.js. Every package declares `node >= 20` in its `engines` field, but the generated application uses SQLite by default through Node's built-in `node:sqlite` module, which is only available in Node 22 and newer. Use a current Node 22 (or newer) release if you want the default setup to work with no extra steps.

You also need a package manager. The scaffolder detects whether it was started by npm, pnpm, or yarn and uses the same one to install dependencies.

## Creating an application

Run the scaffolder with your package manager's `create` command. You do not need to install anything globally:

```bash
npm create plinthjs-app@latest blog
pnpm create plinthjs-app blog
yarn create plinthjs-app blog
npx create-plinthjs-app blog
```

All four are equivalent. The argument is the project name, which is also the directory that gets created. If you leave the name out, the scaffolder asks for it.

The name must look like an npm package name: lower-case, no more than 214 characters, made of letters, digits, hyphens, dots and underscores, and not starting with a dot or underscore. A name such as `Blog` is rejected with the message `Project name must be lower-case.`. If the target directory already exists and is not empty, the scaffolder stops with an error and writes nothing.

### Choosing a stack

A project is either a web app or a JSON API. Pass a flag to choose, or answer the prompt:

| Flag          | Stack                                                      |
| ------------- | ---------------------------------------------------------- |
| `--web`       | Routes, controllers and a frontend (the default)           |
| `--api`       | Lean JSON controllers with request validation and no views |
| `--stack=web` | Same as `--web`                                            |
| `--stack=api` | Same as `--api`                                            |

```bash
npx create-plinthjs-app blog --web
npx create-plinthjs-app billing-api --api
```

### Choosing a frontend

For the web stack you also choose a frontend:

| Flag                | Frontend                                                                          |
| ------------------- | --------------------------------------------------------------------------------- |
| `--plinth`          | Server-rendered `.plinth` views, with a full authentication starter (the default) |
| `--vue`             | A Vue single-page app bundled by Vite                                             |
| `--react`           | A React single-page app bundled by Vite                                           |
| `--frontend=plinth` | Same as `--plinth`; also accepts `vue` and `react`                                |

A frontend flag implies the web stack, so you do not need to add `--web`:

```bash
npx create-plinthjs-app blog --react
```

If you pass `--api`, any frontend flag is ignored because the API stack has no frontend.

### The other options

| Flag              | What it does                                                                          |
| ----------------- | ------------------------------------------------------------------------------------- |
| `--no-git`        | Do not initialise a git repository                                                    |
| `--no-install`    | Do not install dependencies                                                           |
| `--dry-run`       | Print the files that would be created and write nothing                               |
| `--link`          | Write `workspace:*` for the `@plinthjs/*` dependencies instead of the published range |
| `-h`, `--help`    | Show the help text                                                                    |
| `-v`, `--version` | Show the scaffolder version                                                           |

Unrecognised flags are ignored, and an unrecognised value for `--stack` or `--frontend` is ignored as well, so a typo falls back to the default or to a prompt rather than failing.

`--dry-run` is a good way to see what a stack contains before committing to it:

```bash
npx create-plinthjs-app blog --vue --dry-run
# Would create 68 files in blog/:
#   .editorconfig
#   .gitattributes
#   .env.example
#   ...
```

`--link` is meant for working inside the Plinth monorepo, where the `@plinthjs/*` packages resolve through the workspace. In a normal project you will not use it.

### Prompts and non-interactive use

When the scaffolder is attached to a terminal it asks for anything you did not pass as a flag: the project name, the stack, the frontend (web only), whether to initialise git, and whether to install dependencies now. Each prompt has a default, so pressing Enter accepts it.

When it is not attached to a terminal (in a script or a CI job) it never prompts. It prints a note and falls back to the defaults: the name `my-plinthjs-app`, the `web` stack, and the `plinth` frontend. Pass the flags you care about to be explicit:

```bash
npx create-plinthjs-app shop --api --no-git
```

## What the scaffolder does

When you confirm, the scaffolder runs these steps in order:

1. It writes every file for the chosen stack into the new directory.
2. It creates `.env` from `.env.example` and replaces `APP_KEY` with a freshly generated random key, so the app can boot immediately. You do not need a separate key-generation step.
3. If you did not pass `--no-git` and git is available, it runs `git init` and stages the files. It does not make a commit. If git is not available it prints a note and carries on.
4. If you did not pass `--no-install`, it runs your package manager's install command. If that fails (for example, because you are offline) it prints the command so you can run it yourself.
5. It prints the next steps.

Every step after writing the files is best-effort: a missing git or a failed install is reported as a hint and does not abort the scaffold.

## Running the application

For the default web stack, the next steps are:

```bash
cd blog
npx plinth migrate
npx plinth db:seed
npm run dev
```

`migrate` creates the SQLite database at `storage/database.sqlite` and its tables. `db:seed` creates a demo account. `npm run dev` starts the server, which listens on port 3000 unless you set `PORT`. Open `http://localhost:3000` and sign in with `test@example.com` and `password`.

The API stack has no seeded account. After `migrate`, start it the same way and request the health endpoint:

```bash
npm run dev
curl http://localhost:3000/api/health
```

The Vue and React stacks need Vite running as well. Start the frontend dev server in a second terminal:

```bash
npm run frontend:dev   # in a second terminal
npm run dev
```

`npm run dev` uses `tsx watch`, so the server restarts when you change a source file. Restart it yourself after editing `.env`, because the environment file is read once at startup.

`npx plinth` runs the application's console. Run `npx plinth list` to see every command, including the generators such as `make:controller` and `make:migration`. See [The plinth command](/getting-started/cli) for how it works and [Console](/digging-deeper/console) for writing your own commands.

### Using MySQL instead of SQLite

The generated app is ready for MySQL or MariaDB. Install the driver in your app, which is the one dependency the framework keeps out of its own packages, and switch the connection in `.env`:

```bash
npm install mysql2
```

```bash
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=blog
DB_USERNAME=root
DB_PASSWORD=secret
```

Then run `npx plinth migrate` again. Note that `DB_DATABASE` is the file path for SQLite and the database name for MySQL, so change it when you switch. See [Database](/database/getting-started) for details.

## Installing packages individually

You do not need the scaffolder to use Plinth. Each package is a normal npm package that you can add to any project:

```bash
pnpm add @plinthjs/core @plinthjs/http
pnpm add @plinthjs/cache
```

The packages are written in TypeScript and ship their own declarations, so there are no separate `@types` packages. Both ES modules and CommonJS are supported:

```ts
import { Container } from '@plinthjs/core'
import { arrayCache } from '@plinthjs/cache'
```

Packages depend on each other only when they must, so adding one pulls in just its real dependencies. For example, `@plinthjs/session` depends on `@plinthjs/http`, while `@plinthjs/cache` needs only `@plinthjs/support`. If your code only needs to describe the shape of a service, depend on the types in `@plinthjs/contracts` instead of a concrete package.

::: tip
A published package range of `^0.1.0` is what the scaffolder writes into the generated `package.json`. Because the framework is pre-1.0, check each package's changelog when you upgrade.
:::

## Next steps

Read [Configuration](/getting-started/configuration) to see how the generated app reads its settings, and [Directory Structure](/getting-started/structure) for a tour of the files you just created.

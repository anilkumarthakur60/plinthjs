# The plinth Command

## Introduction

`plinth` is the command line tool for Plinth applications. It comes from the `@plinthjs/cli` package. You use it for everything you do from a terminal: create an application, run it, build and test it, and use its commands (migrations, generators, queue workers, the scheduler and more).

A generated application already depends on it, so inside a project you can run it straight away:

```bash
npx plinth list
npx plinth db migrate
npx plinth add controller PostController --resource
```

With pnpm you can leave out `npx`: `pnpm plinth db migrate`. The generated `package.json` also has a `plinth` script, so `npm run plinth -- db migrate` works too.

## Installing it

The scaffold adds `@plinthjs/cli` and `tsx` to `dependencies`, so a production-only install has them. To add it to an existing project:

```bash
pnpm add @plinthjs/cli tsx
```

To use `plinth` from any folder, including to create new applications, install it globally:

```bash
npm install -g @plinthjs/cli
plinth new blog
```

## Requirements

- **Node.js 22.18 or newer.** Application commands start with `node --import tsx`.
- **The project's dependencies must be installed.** `plinth` itself only finds the project and launches it. The project's own `node_modules`, including `tsx`, are used, not global ones. A freshly cloned project needs `pnpm install` first.
- **`npm` on your PATH for `plinth new`.** It runs `npm exec create-plinthjs-app@latest`, so it always uses the newest scaffolder, and needs network access to the registry. On Windows it starts `npm.cmd` through a shell.

## Commands

| Command                  | What it does                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `plinth new [name]`      | Creates an application, asking what it needs to know. Takes the same flags as `create-plinthjs-app`. |
| `plinth dev`             | Starts the app and restarts it on changes. Also starts Vite when the app has a frontend.             |
| `plinth start`           | Starts the built app. Run `plinth build` first.                                                      |
| `plinth build`           | Builds the app, and its frontend when it has one.                                                    |
| `plinth test [options]`  | Runs the tests. Options go to the test runner: `plinth test --watch`.                                |
| `plinth check`           | Checks the types.                                                                                    |
| `plinth about`           | Shows the project, Node version, console entry and `@plinthjs/*` packages.                           |
| `plinth help [command]`  | Prints the built-in help, or how to use one of the app's commands.                                   |
| `plinth --version`       | Prints the CLI version. Also `-v`.                                                                   |
| `plinth`                 | Prints help and, inside a project, every command the app has.                                        |
| `plinth <anything else>` | Handed to the application's console. See below.                                                      |

```bash
plinth new                      # asks for the name and every choice
plinth new blog                 # asks the rest
plinth new blog --react --mysql # asks only what is left
plinth about
```

`dev`, `start`, `build` and `test` run the scripts of the same name in your `package.json`, and `check` runs `typecheck`, so change a script and the command follows. `dev` and `build` also run `frontend:dev` and `frontend:build` when they exist.

`plinth new` is interactive in a terminal: it asks for the project name, the starter, the frontend, the database, whether to initialise git and install dependencies, which package manager to use, and whether to run the migrations. See [Installation](/getting-started/installation#the-interview) for each question and the flags that answer them ahead of time.

`plinth about` prints something like this:

```
Plinth CLI   0.1.4
Node         v24.18.0
Project      blog
Root         /home/you/blog
Console      /home/you/blog/src/console.ts
tsx          installed
Packages
  @plinthjs/auth  ^0.1.1
  @plinthjs/cli  ^0.1.1
  ...
```

## How application commands run

Every command that is not built in goes to your application's console entry, with the rest of the arguments unchanged. The command runs in the project root and its exit code is passed back, so `plinth` works in scripts and CI:

```bash
plinth db migrate --seed
echo $?   # the exit code of the migrate command
```

Add `--help` to any command to see its arguments and options:

```bash
plinth add model --help
```

Commands are grouped by topic. Give only the topic to see what it has:

```bash
plinth db
plinth add
```

A mistyped command suggests the closest ones. A command that fails prints one line and exits with `1`; add `--verbose` to see the whole error.

The commands come from the framework's packages, registered in your application's `src/routes/console.ts`, and from your own classes in `src/commands`. See [every command in a generated app](/digging-deeper/console#the-commands-in-a-generated-app), and [Console](/digging-deeper/console) for writing your own.

## How it finds your project

`plinth` starts in the current folder and walks upward until it finds a `package.json` that sits next to a console entry. It looks for these files, in this order:

1. `src/console.ts`
2. `src/console.mts`
3. `src/console.js`
4. `src/console.mjs`
5. `console.ts`
6. `console.js`

That means you can run `plinth` from any subfolder of the project. Outside a project, a command other than the built-in ones fails with a message and a hint to run `plinth new <name>`.

## TypeScript and tsx

Applications are written in TypeScript, and their source imports files with `.js` specifiers that point at `.ts` files. Node cannot resolve that on its own, so `plinth` runs a TypeScript entry through [`tsx`](https://www.npmjs.com/package/tsx), which must be installed in the project. If it is missing, the command stops and tells you to install it:

```bash
npm install --save-dev tsx
```

A JavaScript entry (`src/console.js`, for example after a build step) runs directly on Node and needs no `tsx`.

## Using it from code

The package also exports its pieces, which is useful for tests and tooling:

```ts
import { findProject, chooseRunner } from '@plinthjs/cli'

const project = findProject(process.cwd())
// => { root: '/home/you/blog', entry: '/home/you/blog/src/console.ts' }, or null

if (project !== null) {
  chooseRunner(project.root, project.entry)
  // => { kind: 'tsx', args: ['--import', 'tsx', '/home/you/blog/src/console.ts'] }
}
```

`runCli(argv, context)` runs the whole tool with an injected environment (working folder, output, process spawner), so you can test a command line without starting any process.

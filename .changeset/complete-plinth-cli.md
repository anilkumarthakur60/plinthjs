---
'@plinthjs/console': patch
'@plinthjs/database': patch
'@plinthjs/queue': patch
'@plinthjs/cache': patch
'@plinthjs/scheduling': patch
'@plinthjs/http': patch
'@plinthjs/mail': patch
'@plinthjs/repl': patch
'@plinthjs/cli': patch
'@plinthjs/session': patch
'create-plinthjs-app': patch
---

Everything an app does from a terminal is now a `plinth` command, with names of its own: plain words grouped by topic.

- `plinth db migrate`, `plinth add model Post`, `plinth jobs run`, `plinth schedule watch`, `plinth cache clear`, `plinth app routes`. A topic on its own, such as `plinth db`, lists its commands. Your own commands may have several words too.
- `plinth dev`, `start`, `build`, `test` and `check` run the app's scripts, and its frontend's.
- `plinth <command> --help` and `plinth help <command>` explain a command. A mistyped command suggests the closest ones, and a failure prints one line instead of a stack trace (`--verbose` shows it).
- Database: `db migrate --seed`, `undo`, `redo`, `reset`, `rebuild`, `status`, `seed`, `tables`, `describe`, `query` and `empty`. Those that delete data ask first; pass `--force` in scripts.
- Jobs: `jobs run`, `status`, `pause`, `resume`, `restart`, `failed`, `retry`, `discard` and `clear`. `DurableQueue.listen()` resolves to how many jobs it ran.
- The app: `app key`, `config`, `routes`, `logs`, `clean`, `shell`, `pause` and `resume`. Also `schedule try`, `cache drop` and `mail try`.
- Generators for 24 kinds of file. `add model --all` creates a model's migration, controller, factory and seeder too.
- The commands come from the packages (`queueCommands()`, `cacheCommands()`, `generatorCommands()` and others), so a new app no longer carries copies of them. Command classes in `src/commands` are loaded without registering them.
- In a new app `start` runs the built `dist/server.js`, with source maps, and a production-only install includes the `plinth` command.
- Packages no longer list `@plinthjs/support` as a dependency when they do not use it.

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
'create-plinthjs-app': patch
---

Everything an app does from a terminal is now a `plinth` command.

- `plinth dev`, `start`, `build`, `test` and `typecheck` run the app's scripts, and its frontend's.
- `plinth <command> --help` and `plinth help <command>` explain a command. A mistyped command suggests the closest ones, and a failure prints one line instead of a stack trace (`--verbose` shows it).
- New commands: `migrate:fresh`, `migrate:reset`, `db:show`, `db:table`, `db:wipe`, `queue:clear`, `queue:forget`, `queue:flush`, `cache:clear`, `cache:forget`, `schedule:list`, `schedule:run`, `schedule:work`, `config:show`, `mail:test`, `repl`, `down` and `up`. `migrate` takes `--seed`.
- New generators: command, event, factory, listener, mail, notification, policy, provider, request, test and view. `make:model --all` creates a model's migration, controller, factory and seeder too.
- The commands come from the packages (`queueCommands()`, `cacheCommands()`, `generatorCommands()` and others), so a new app no longer carries copies of them. Command classes in `src/commands` are loaded without registering them.
- `migrate:refresh` in a new app asks before it runs; pass `--force` in scripts.

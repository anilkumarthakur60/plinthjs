---
'@plinthjs/cli': patch
'create-plinthjs-app': patch
---

`plinth new` is now an interactive interview, and the scaffolder works in a real terminal.

- The scaffolder asks for the project name, starter, frontend, database (SQLite, MySQL or MariaDB), git, dependency install, package manager (when several are installed) and whether to run the migrations, with arrow-key lists, yes/no answers and a spinner for each step. Every flag answers its question ahead of time, and non-interactive runs (scripts, CI) keep using defaults.
- Fixes the scaffolder reading answers: its synchronous stdin read failed immediately on a terminal and was treated as "end of input", so every question silently took its default and the project was created without asking.
- New flags: `--database`, `--sqlite`, `--mysql`, `--mariadb`, `--pm`, `--git`, `--install`, `--migrate` and `--no-migrate`. A MySQL or MariaDB choice sets `DB_CONNECTION` and a `DB_DATABASE` named after the project in `.env`.
- `plinth new` runs `create-plinthjs-app@latest`, so it always uses the newest scaffolder, and the name is optional.
- `create-plinthjs-app --version` prints the real version (it was stuck at 0.1.0) and the scaffolder has no runtime dependencies.

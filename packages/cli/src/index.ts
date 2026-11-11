/**
 * @plinthjs/cli - the `plinth` command line tool. It finds the application from any folder,
 * runs its console commands, scaffolds new apps, and reports project details.
 */
export { CLI_VERSION, processSpawner, resolveLaunch, runCli } from './cli.js'
export type { CliContext, Io, Launch, Spawner } from './cli.js'
export { CONSOLE_ENTRIES, declaredPlinthPackages, findProject } from './project.js'
export type { Project } from './project.js'
export { chooseRunner, hasTsx } from './runner.js'
export type { Runner } from './runner.js'

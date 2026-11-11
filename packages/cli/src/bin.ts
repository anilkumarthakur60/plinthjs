import { processSpawner, runCli } from './cli.js'

const code = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  io: {
    out: (line) => {
      process.stdout.write(`${line}\n`)
    },
    err: (line) => {
      process.stderr.write(`${line}\n`)
    },
  },
  spawner: processSpawner,
  nodeVersion: process.version,
  nodePath: process.execPath,
})
process.exitCode = code

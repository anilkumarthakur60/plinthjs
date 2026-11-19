#!/usr/bin/env node
/**
 * Checks that every public package is installable as published: publint (the `exports` map,
 * files and entry points) and "are the types wrong" (ESM and CJS resolution of the type
 * declarations under every module mode). Build the packages first (`pnpm build`).
 *
 * Usage:
 *   node scripts/validate-packages.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'

const dirs = [
  ...readdirSync('packages').map((name) => `packages/${name}`),
  'create-plinthjs-app',
].filter((dir) => !JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).private)

const failures = []
for (const dir of dirs) {
  for (const [tool, args] of [
    ['publint', []],
    ['attw', ['--pack', '.', '--format', 'ascii']],
  ]) {
    const result = spawnSync('npx', ['--no', '--', tool, ...args], {
      cwd: dir,
      encoding: 'utf8',
    })
    const ok = result.status === 0
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${tool.padEnd(7)} ${dir}`)
    if (!ok) {
      console.log(result.stdout)
      console.error(result.stderr)
      failures.push(`${tool} ${dir}`)
    }
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`\nAll ${dirs.length} packages passed publint and attw.`)

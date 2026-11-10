#!/usr/bin/env node
/**
 * Registers the GitHub release workflow as the npm trusted publisher for every public
 * workspace package that already exists on npm (npm only allows this for existing names).
 *
 * Run it locally, logged in as the npm account that owns the packages (`npm whoami`).
 * Needs npm >= 11.15. npm asks for 2FA on the first request.
 *
 * Usage:
 *   node scripts/trust-publishers.mjs [--repo owner/repo] [--file release.yml]
 */
import { execFileSync, spawnSync } from 'node:child_process'

const argument = (flag, fallback) => {
  const index = process.argv.indexOf(flag)
  return index === -1 ? fallback : process.argv[index + 1]
}
const repo = argument('--repo', 'anilkumarthakur60/js-framework')
const file = argument('--file', 'release.yml')

const listed = JSON.parse(
  execFileSync('pnpm', ['-r', 'ls', '--depth', '-1', '--json'], { encoding: 'utf8' }),
)
const names = listed.filter((entry) => !entry.private && entry.name).map((entry) => entry.name)

const skipped = []
const failed = []
for (const name of names.toSorted()) {
  const response = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`)
  if (response.status === 404) {
    skipped.push(name)
    continue
  }
  console.log(`trust    ${name}`)
  const result = spawnSync(
    'npm',
    ['trust', 'github', name, '--repo', repo, '--file', file, '--allow-publish', '--yes'],
    { stdio: 'inherit' },
  )
  if (result.status !== 0) failed.push(name)
}

if (skipped.length > 0) {
  console.log(`\nNot on npm yet, so skipped (${skipped.length}): ${skipped.join(', ')}`)
  console.log('Publish them once, then re-run this script.')
}
if (failed.length > 0) {
  console.error(`\nFailed (${failed.length}): ${failed.join(', ')}`)
  process.exit(1)
}

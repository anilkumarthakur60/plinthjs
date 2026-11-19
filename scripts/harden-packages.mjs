#!/usr/bin/env node
/**
 * Locks down publishing for every public workspace package that exists on npm: sets each package
 * to "Require two-factor authentication and disallow tokens" (`npm access set mfa=publish`).
 *
 * After this, no npm token can publish these packages. The GitHub release workflow keeps working,
 * because trusted publishing (OIDC) does not use tokens; a manual publish needs 2FA.
 *
 * Run it only after trusted publishing is verified (a release published through the workflow),
 * locally and logged in as the owning npm account (`npm whoami`). npm asks for approval in the
 * browser (passkey) or for a one-time code.
 *
 * Usage:
 *   node scripts/harden-packages.mjs [--dry-run]
 */
import { execFileSync, spawnSync } from 'node:child_process'

const dryRun = process.argv.includes('--dry-run')

const listed = JSON.parse(
  execFileSync('pnpm', ['-r', 'ls', '--depth', '-1', '--json'], { encoding: 'utf8' }),
)
const names = listed.filter((entry) => !entry.private && entry.name).map((entry) => entry.name)

const skipped = []
const failed = []
let done = 0
for (const name of names.toSorted()) {
  const response = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`)
  if (response.status === 404) {
    skipped.push(name)
    continue
  }
  console.log(`${dryRun ? 'would set' : 'harden   '} ${name}`)
  if (dryRun) continue
  const result = spawnSync('npm', ['access', 'set', 'mfa=publish', name], { stdio: 'inherit' })
  if (result.status === 0) done += 1
  else failed.push(name)
}

if (skipped.length > 0) {
  console.log(`\nNot on npm yet, so skipped (${skipped.length}): ${skipped.join(', ')}`)
}
if (!dryRun) console.log(`\nHardened ${done} of ${names.length - skipped.length} package(s).`)
if (failed.length > 0) {
  console.error(`\nFailed (${failed.length}): ${failed.join(', ')}`)
  process.exit(1)
}

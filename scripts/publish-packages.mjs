#!/usr/bin/env node
/**
 * Publishes every public workspace package whose current version is not on npm yet.
 *
 * Replaces `changeset publish`, which fires every publish at once: a burst of 40+ PUTs trips
 * npm's rate limit (E429) on young accounts. This walks the packages one at a time, in
 * dependency order (so `@plinthjs/support` lands before anything that needs it), skips
 * versions the registry already has, and backs off on E429. It is safe to re-run after a
 * partial failure: finished packages are skipped.
 *
 * Auth is whatever npm resolves: trusted publishing (OIDC) inside GitHub Actions, otherwise
 * `NODE_AUTH_TOKEN` or the local `npm login`.
 *
 * Usage:
 *   node scripts/publish-packages.mjs            publish what is missing
 *   node scripts/publish-packages.mjs --dry-run  only list what would be published
 *
 * Env:
 *   PUBLISH_DELAY_MS   pause after publishing a package that other pending packages depend on,
 *                      so the registry can serve it before its dependents are published (default 3000)
 *   PUBLISH_RETRIES    attempts per package on E429 (default 5)
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const REGISTRY = 'https://registry.npmjs.org'
const dryRun = process.argv.includes('--dry-run')
const delayMs = Number(process.env.PUBLISH_DELAY_MS ?? 3000)
const retries = Number(process.env.PUBLISH_RETRIES ?? 5)

/** Public workspace packages, with their in-workspace dependencies. */
function workspacePackages() {
  const listed = JSON.parse(
    execFileSync('pnpm', ['-r', 'ls', '--depth', '-1', '--json'], { encoding: 'utf8' }),
  )
  const packages = new Map()
  for (const entry of listed) {
    if (entry.private || !entry.name || !entry.version) continue
    const manifest = JSON.parse(readFileSync(join(entry.path, 'package.json'), 'utf8'))
    const deps = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
    packages.set(entry.name, { name: entry.name, version: entry.version, path: entry.path, deps })
  }
  return packages
}

/** Dependencies first, so a package never reaches npm before what it imports. */
function topologicalOrder(packages) {
  const ordered = []
  const state = new Map()
  const visit = (name) => {
    if (state.get(name) === 'done') return
    if (state.get(name) === 'visiting') throw new Error(`Dependency cycle through ${name}`)
    state.set(name, 'visiting')
    for (const dep of packages.get(name).deps) if (packages.has(dep)) visit(dep)
    state.set(name, 'done')
    ordered.push(packages.get(name))
  }
  for (const name of [...packages.keys()].toSorted()) visit(name)
  return ordered
}

async function isPublished({ name, version }) {
  const url = `${REGISTRY}/${name.replace('/', '%2f')}/${version}`
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' } })
      if (response.status === 200) return true
      if (response.status === 404) return false
    } catch {
      // Network blip: fall through to the retry.
    }
    await sleep(2000 * attempt)
  }
  throw new Error(`Could not reach the registry to check ${name}@${version}`)
}

/**
 * npm answers 409 when this exact version is already published or staged, which happens when an
 * earlier run (or a re-run right after a release) publishes it while the registry's own lookup is
 * still catching up. That is "already done", not a failure.
 */
const ALREADY_PUBLISHED =
  /E409|Cannot publish over (?:the )?previously (?:published|staged) version/i

function publishOnce(pkg) {
  const result = spawnSync('pnpm', ['publish', '--no-git-checks', '--access', 'public'], {
    cwd: pkg.path,
    encoding: 'utf8',
  })
  const output = `${result.stdout}${result.stderr}`
  process.stdout.write(
    output
      .split('\n')
      .filter((line) => !line.startsWith('npm warn'))
      .join('\n'),
  )
  return { ok: result.status === 0, output, alreadyThere: ALREADY_PUBLISHED.test(output) }
}

function tag(pkg) {
  const name = `${pkg.name}@${pkg.version}`
  const existing = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${name}`])
  if (existing.status !== 0) execFileSync('git', ['tag', name])
  // changesets/action reads these lines to create the GitHub releases.
  console.log(`New tag: ${name}`)
}

async function main() {
  const order = topologicalOrder(workspacePackages())
  const pending = []
  for (const pkg of order) {
    if (await isPublished(pkg)) console.log(`skip     ${pkg.name}@${pkg.version} (already on npm)`)
    else pending.push(pkg)
  }

  if (pending.length === 0) {
    console.log('Nothing to publish.')
    return
  }
  console.log(`\nTo publish (${pending.length}): ${pending.map((p) => p.name).join(', ')}\n`)
  if (dryRun) return

  const failed = new Set()
  // Only a package that another pending package depends on needs the registry to settle after it
  // is published; leaf packages can go straight to the next publish.
  const needed = new Set(pending.flatMap((pkg) => pkg.deps))
  for (const pkg of pending) {
    const blockedBy = pkg.deps.filter((dep) => failed.has(dep))
    if (blockedBy.length > 0) {
      console.error(`skip     ${pkg.name}: depends on unpublished ${blockedBy.join(', ')}`)
      failed.add(pkg.name)
      continue
    }

    console.log(`publish  ${pkg.name}@${pkg.version}`)
    let published = false
    let alreadyThere = false
    for (let attempt = 1; attempt <= retries && !published; attempt++) {
      const result = publishOnce(pkg)
      const { ok, output } = result
      if (result.alreadyThere) {
        alreadyThere = true
        published = true
        console.log(`skip     ${pkg.name}@${pkg.version} (npm already has this version)`)
        break
      }
      // The registry can lag a moment behind a successful PUT, so trust either signal.
      published = ok || (await isPublished(pkg))
      if (published) break
      if (/E429|Too Many Requests/.test(output) && attempt < retries) {
        const wait = 60_000 * attempt
        console.warn(`rate-limited on ${pkg.name}; retrying in ${wait / 1000}s`)
        await sleep(wait)
        continue
      }
      if (/E404|E403/.test(output)) {
        console.error(
          `npm refused ${pkg.name} (E404/E403). The publishing account lacks rights to this ` +
            'name, the account is suspended, or no trusted publisher / token is configured.',
        )
      }
      break
    }

    // An already-published version was tagged by the run that published it.
    if (published && !alreadyThere) tag(pkg)
    else if (!published) failed.add(pkg.name)
    if (needed.has(pkg.name)) await sleep(delayMs)
  }

  if (failed.size > 0) {
    console.error(`\nNot published (${failed.size}): ${[...failed].join(', ')}`)
    process.exit(1)
  }
  console.log(`\nPublished ${pending.length} package(s).`)
}

await main()

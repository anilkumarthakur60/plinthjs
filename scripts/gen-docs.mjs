#!/usr/bin/env node
// Builds docs/packages/*.md from each package README (the single source of truth) and writes the
// sidebar. The generated files are git-ignored; run through `pnpm docs:dev` / `pnpm docs:build`.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const out = join(root, 'docs/packages')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const items = []
const sources = readdirSync(join(root, 'packages')).map((d) => ({
  dir: join('packages', d),
  slug: d,
}))
sources.push({ dir: 'create-plinthjs-app', slug: 'create-plinthjs-app' })

for (const { dir, slug } of sources.sort((a, b) => a.slug.localeCompare(b.slug))) {
  const readme = join(root, dir, 'README.md')
  const pkgFile = join(root, dir, 'package.json')
  if (!existsSync(readme) || !existsSync(pkgFile)) continue
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
  let body = readFileSync(readme, 'utf8')
  // Templating syntax in prose (`{{ }}`, `<T>`) must not be parsed as Vue; wrap the body.
  body = `---\ntitle: "${pkg.name}"\n---\n\n::: v-pre\n\n${body}\n\n:::\n`
  writeFileSync(join(out, `${slug}.md`), body)
  items.push({ text: pkg.name, link: `/packages/${slug}`, description: pkg.description ?? '' })
}

writeFileSync(join(root, 'docs/.vitepress/packages.json'), JSON.stringify(items, null, 2) + '\n')

const rows = items.map(
  (i) => `| [\`${i.text}\`](${i.link}) | ${i.description.replaceAll('|', '\\|')} |`,
)
writeFileSync(
  join(out, 'index.md'),
  `---\ntitle: Packages\n---\n\n# Packages\n\nEvery package is published under the \`@plinthjs\` npm scope, installs on its own, and has no runtime dependencies beyond the other Plinth packages it names.\n\n| Package | What it does |\n| --- | --- |\n${rows.join('\n')}\n`,
)
console.log(`generated ${items.length} package pages`)

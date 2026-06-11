/**
 * A small dependency-free glob matcher backing {@link import('./contract').Disk.glob} — the
 * Laravel `Filesystem::glob()` equivalent over disk-relative keys. Supports the three familiar
 * wildcards: `*` (any run of characters within a segment), `?` (one character within a segment),
 * and `**` (any number of whole segments, including none). Everything else matches literally.
 */

/** Regex special characters that must be escaped when a glob segment is compiled literally. */
const REGEX_SPECIALS = new Set(['.', '+', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\'])

/** Compile a single glob segment (no `/`) into regex source: `*` → `[^/]*`, `?` → `[^/]`. */
function segmentSource(segment: string): string {
  let out = ''
  for (const char of segment) {
    if (char === '*') out += '[^/]*'
    else if (char === '?') out += '[^/]'
    else out += REGEX_SPECIALS.has(char) ? `\\${char}` : char
  }
  return out
}

/**
 * Compile a glob `pattern` into an anchored {@link RegExp} that matches POSIX-style relative disk
 * keys. A `**` segment spans any number of directories (including zero); within a segment `*`
 * matches any run of non-`/` characters and `?` exactly one.
 */
export function globToRegExp(pattern: string): RegExp {
  const segments = pattern.split('/').filter((segment) => segment !== '' && segment !== '.')
  let source = '^'
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!
    const last = i === segments.length - 1
    if (segment === '**') {
      // Trailing `**` swallows the rest of the key; interior `**` spans whole segments.
      source += last ? '.*' : '(?:[^/]+/)*'
    } else {
      source += segmentSource(segment) + (last ? '' : '/')
    }
  }
  return new RegExp(source + '$')
}

/** Filter `keys` down to those matching the glob `pattern` — the shared `Disk.glob` core. */
export function matchGlob(keys: string[], pattern: string): string[] {
  const regex = globToRegExp(pattern)
  return keys.filter((key) => regex.test(key))
}

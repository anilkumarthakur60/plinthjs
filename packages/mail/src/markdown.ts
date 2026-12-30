/**
 * A dependency-free Markdown renderer for email. It turns one source into an HTML body and a
 * plain-text body.
 *
 * Blocks: headings (`#` to `######`), paragraphs, `-` and `1.` lists, `> ` quotes, fenced code, `---`
 * rules and tables. Two are for email only:
 *
 * - `[Track your order](https://…){.button}` on a line of its own is a button. A second class picks a
 *   colour: `{.button .success}` or `{.button .danger}`.
 * - Lines between `::: panel` and `:::` are set apart in a panel.
 *
 * Inline: `**bold**`, `*italic*`/`_italic_`, `` `code` ``, `[links](https://…)` and `![images](cid:…)`.
 * A backslash before a punctuation character prints that character.
 *
 * Every literal is HTML-escaped, and only web, email and phone links become links. Text from a user
 * can still contain Markdown, such as a link: pass it through {@link escapeMarkdown} first.
 */

/** The two bodies produced by {@link renderMarkdown}. */
export interface RenderedMarkdown {
  /** The HTML body. */
  html: string
  /** The body of the `text/plain` part. */
  text: string
}

/** The parts of a Markdown email that can be styled. */
export type MarkdownElement =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'p'
  | 'a'
  | 'ul'
  | 'ol'
  | 'li'
  | 'blockquote'
  | 'code'
  | 'pre'
  | 'hr'
  | 'img'
  | 'table'
  | 'th'
  | 'td'
  | 'button'
  | 'buttonSuccess'
  | 'buttonDanger'
  | 'panel'

/** Inline CSS for each part. Email programs ignore most style sheets, so styles go on the elements. */
export type MarkdownTheme = Partial<Record<MarkdownElement, string>>

/** The styles a mailer with a `markdown` option starts from. */
export const defaultMarkdownTheme: MarkdownTheme = {
  h1: 'margin:0 0 16px;font-size:22px;line-height:1.3',
  h2: 'margin:24px 0 12px;font-size:18px;line-height:1.3',
  h3: 'margin:24px 0 8px;font-size:16px;line-height:1.3',
  p: 'margin:0 0 16px',
  a: 'color:#0b6e4f',
  ul: 'margin:0 0 16px;padding-left:24px',
  ol: 'margin:0 0 16px;padding-left:24px',
  li: 'margin:0 0 4px',
  blockquote: 'margin:0 0 16px;padding-left:16px;border-left:3px solid #d9dee0;color:#5c666b',
  code: 'font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px',
  pre: 'margin:0 0 16px;padding:12px 16px;border-radius:8px;background:#f3f5f5;overflow-x:auto',
  hr: 'margin:24px 0;border:0;border-top:1px solid #d9dee0',
  img: 'max-width:100%;height:auto',
  table: 'width:100%;margin:0 0 16px;border-collapse:collapse',
  th: 'padding:8px 12px 8px 0;border-bottom:1px solid #d9dee0;text-align:left',
  td: 'padding:8px 12px 8px 0;border-bottom:1px solid #d9dee0;text-align:left',
  button:
    'display:inline-block;padding:11px 18px;border-radius:8px;background:#0b6e4f;color:#ffffff;font-weight:600;text-decoration:none',
  buttonSuccess: 'background:#15803d',
  buttonDanger: 'background:#b42318',
  panel: 'margin:0 0 16px;padding:16px 16px 1px;border-radius:8px;background:#f3f5f5',
}

/** Options for {@link renderMarkdown}. */
export interface MarkdownOptions {
  /** Inline CSS for each element. Without it, elements have no `style`. */
  theme?: MarkdownTheme
}

/** Escape the five characters that are significant in HTML so literals render verbatim. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Make `value` print exactly as it is inside Markdown. Use it for text that comes from a user, so a
 * name such as `[Click here](https://…)` does not become a link in your email.
 */
export function escapeMarkdown(value: string): string {
  return value.replaceAll(/\s*[\r\n]+\s*/g, ' ').replaceAll(/[!-/:-@[-`{-~]/g, String.raw`\$&`)
}

// A label stops at the next `[` and an address at the next `(`, so a line of them is not scanned again
// and again. Escape a bracket in a label with a backslash, and write a parenthesis in an address as %28.
const INLINE =
  /\\([!-/:-@[-`{-~])|`([^`]+)`|!\[((?:\\.|[^[\]\\])*)\]\(([^\s()]+)\)|\[((?:\\.|[^[\]\\])+)\]\(([^\s()]+)\)|\*\*((?:\\.|[^*\\])+)\*\*|\*((?:\\.|[^*\\])+)\*|(?<!\w)_((?:\\.|[^_\\])+)_(?!\w)/g

const BUTTON = /^\[((?:\\.|[^[\]\\])+)\]\(([^\s()]+)\)\{\.button(?: \.(success|danger))?\}$/

const LINK = /^(?:https?:\/\/|mailto:|tel:)/i
const IMAGE = /^(?:https?:\/\/|cid:)/i

/** Turns lines into blocks, collecting the HTML and the plain text side by side. */
class Renderer {
  private readonly html: string[] = []
  private readonly text: string[] = []

  constructor(private readonly theme: MarkdownTheme) {}

  render(lines: readonly string[]): RenderedMarkdown {
    let at = 0
    while (at < lines.length) at = this.block(lines, at)
    return { html: this.html.join('\n'), text: this.text.join('\n\n') }
  }

  /** Render the block that starts at line `at`, and return the line after it. */
  private block(lines: readonly string[], at: number): number {
    const line = lines[at]!.trimEnd()
    if (line.trim() === '') return at + 1

    const heading = /^(#{1,6})\s+(\S.*)$/.exec(line)
    if (heading !== null) {
      const body = this.inline(heading[2]!)
      const tag = `h${String(heading[1]!.length)}` as 'h1'
      this.add(`${this.open(tag)}${body.html}</${tag}>`, body.text)
      return at + 1
    }
    if (/^-{3,}$/.test(line)) {
      this.add(this.open('hr'), '---')
      return at + 1
    }
    if (line.startsWith('```')) return this.fence(lines, at)
    if (line === '::: panel') return this.panel(lines, at)
    const button = BUTTON.exec(line)
    if (button !== null) {
      this.button(button)
      return at + 1
    }
    if (line.startsWith('> ')) {
      const body = this.inline(line.slice(2))
      this.add(`${this.open('blockquote')}${body.html}</blockquote>`, `> ${body.text}`)
      return at + 1
    }
    if (isTable(lines, at)) return this.table(lines, at)
    if (isBullet(line)) return this.list(lines, at, 'ul')
    if (isNumbered(line)) return this.list(lines, at, 'ol')
    return this.paragraph(lines, at)
  }

  private paragraph(lines: readonly string[], start: number): number {
    const bodies: RenderedMarkdown[] = []
    let at = start
    do {
      bodies.push(this.inline(lines[at]!.trimEnd()))
      at += 1
    } while (at < lines.length && !startsBlock(lines, at))
    this.add(
      `${this.open('p')}${bodies.map((b) => b.html).join('<br>')}</p>`,
      bodies.map((b) => b.text).join('\n'),
    )
    return at
  }

  private list(lines: readonly string[], start: number, tag: 'ul' | 'ol'): number {
    const belongs = tag === 'ul' ? isBullet : isNumbered
    const items: RenderedMarkdown[] = []
    let at = start
    while (at < lines.length && belongs(lines[at]!)) {
      items.push(this.inline(lines[at]!.trimEnd().replace(/^(?:[*-]|\d+\.) /, '')))
      at += 1
    }
    this.add(
      `${this.open(tag)}${items.map((i) => `${this.open('li')}${i.html}</li>`).join('')}</${tag}>`,
      items.map((i, n) => `${tag === 'ul' ? '-' : `${String(n + 1)}.`} ${i.text}`).join('\n'),
    )
    return at
  }

  private fence(lines: readonly string[], start: number): number {
    let end = start + 1
    while (end < lines.length && lines[end]!.trimEnd() !== '```') end += 1
    const code = lines.slice(start + 1, end).join('\n')
    this.add(`${this.open('pre')}${this.open('code')}${escapeHtml(code)}</code></pre>`, code)
    return end + 1
  }

  private panel(lines: readonly string[], start: number): number {
    let end = start + 1
    while (end < lines.length && lines[end]!.trimEnd() !== ':::') end += 1
    const inside = new Renderer(this.theme).render(lines.slice(start + 1, end))
    this.add(`${this.open('panel', 'div')}\n${inside.html}\n</div>`, inside.text)
    return end + 1
  }

  private button([, label, url, color]: RegExpExecArray): void {
    const body = this.inline(label!)
    if (!LINK.test(url!)) {
      this.add(`${this.open('p')}${body.html}</p>`, body.text)
      return
    }
    const extra = color === undefined ? undefined : BUTTON_COLORS[color as 'success' | 'danger']
    const style = [this.theme.button, extra === undefined ? undefined : this.theme[extra]]
      .filter((css) => css !== undefined)
      .join(';')
    this.add(
      `${this.open('p')}<a href="${escapeHtml(url!)}"${styleAttribute(style)}>${body.html}</a></p>`,
      `${body.text}: ${url!}`,
    )
  }

  private table(lines: readonly string[], start: number): number {
    const alignment = cells(lines[start + 1]!).map((cell) => alignmentOf(cell))
    const row = (line: string, tag: 'th' | 'td'): RenderedMarkdown => {
      const bodies = cells(line).map((cell) => this.inline(cell))
      const html = bodies
        .map((b, column) => `${this.open(tag, tag, alignment[column])}${b.html}</${tag}>`)
        .join('')
      return { html: `<tr>${html}</tr>`, text: bodies.map((b) => b.text).join(' | ') }
    }
    const head = row(lines[start]!, 'th')
    const rows: RenderedMarkdown[] = []
    let at = start + 2
    while (at < lines.length && lines[at]!.startsWith('|')) {
      rows.push(row(lines[at]!, 'td'))
      at += 1
    }
    this.add(
      `${this.open('table')}<thead>${head.html}</thead><tbody>${rows.map((r) => r.html).join('')}</tbody></table>`,
      [head, ...rows].map((r) => r.text).join('\n'),
    )
    return at
  }

  /** Render the text of one line. */
  private inline(value: string): RenderedMarkdown {
    let html = ''
    let text = ''
    let from = 0
    const literal = (part: string): void => {
      html += escapeHtml(part)
      text += part
    }
    const wrap = (tag: 'strong' | 'em', inner: string): void => {
      const body = this.inline(inner)
      html += `<${tag}>${body.html}</${tag}>`
      text += body.text
    }
    for (const match of value.matchAll(INLINE)) {
      literal(value.slice(from, match.index))
      from = match.index + match[0].length
      const [, escaped, code, alt, source, label, url, bold, star, underscore] = match
      if (escaped !== undefined) literal(escaped)
      else if (code !== undefined) {
        html += `${this.open('code')}${escapeHtml(code)}</code>`
        text += code
      } else if (source !== undefined) {
        const description = this.inline(alt!).text
        if (IMAGE.test(source)) {
          html += `<img src="${escapeHtml(source)}" alt="${escapeHtml(description)}"${styleAttribute(this.theme.img)}>`
          text += description
        } else literal(description)
      } else if (url !== undefined) {
        const body = this.inline(label!)
        if (LINK.test(url)) {
          html += `<a href="${escapeHtml(url)}"${styleAttribute(this.theme.a)}>${body.html}</a>`
          text += body.text === url ? url : `${body.text} (${url.replace(/^(?:mailto|tel):/i, '')})`
        } else {
          html += body.html
          text += body.text
        }
      } else if (bold === undefined) wrap('em', (star ?? underscore)!)
      else wrap('strong', bold)
    }
    literal(value.slice(from))
    return { html, text }
  }

  private open(element: MarkdownElement, tag: string = element, extra?: string): string {
    const style = [this.theme[element], extra].filter((css) => css !== undefined).join(';')
    return `<${tag}${styleAttribute(style)}>`
  }

  private add(html: string, text: string): void {
    this.html.push(html)
    this.text.push(text)
  }
}

const BUTTON_COLORS = { success: 'buttonSuccess', danger: 'buttonDanger' } as const

const styleAttribute = (css: string | undefined): string =>
  css === undefined || css === '' ? '' : ` style="${escapeHtml(css)}"`

const isBullet = (line: string): boolean => line.startsWith('- ') || line.startsWith('* ')
const isNumbered = (line: string): boolean => /^\d+\. /.test(line)

/** The cells of a table row. `\|` is a literal bar. */
function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())
}

function alignmentOf(cell: string): string | undefined {
  if (!cell.endsWith(':')) return undefined
  return cell.startsWith(':') ? 'text-align:center' : 'text-align:right'
}

/** A table is a row starting with `|`, then a row of dashes. */
function isTable(lines: readonly string[], at: number): boolean {
  const next = lines[at + 1]
  return (
    lines[at]!.startsWith('|') &&
    next?.startsWith('|') === true &&
    cells(next).every((cell) => /^:?-+:?$/.test(cell))
  )
}

/** Whether line `at` ends the paragraph before it. */
function startsBlock(lines: readonly string[], at: number): boolean {
  const line = lines[at]!.trimEnd()
  return (
    line.trim() === '' ||
    /^#{1,6}\s+\S/.test(line) ||
    /^-{3,}$/.test(line) ||
    line.startsWith('```') ||
    line === '::: panel' ||
    line.startsWith('> ') ||
    BUTTON.test(line) ||
    isBullet(line) ||
    isNumbered(line) ||
    isTable(lines, at)
  )
}

/**
 * The lines of a Markdown source. A string may be an indented template literal: the indentation all
 * its lines share is removed.
 */
export function markdownLines(source: string | readonly string[]): string[] {
  if (typeof source !== 'string') return [...source]
  const lines = source.split(/\r?\n/)
  const indents = lines
    .filter((line) => line.trim() !== '')
    .map((line) => line.length - line.trimStart().length)
  const shared = Math.min(...indents, Number.MAX_SAFE_INTEGER)
  return lines.map((line) => line.slice(shared))
}

/**
 * Render Markdown into an HTML and a plain-text body. The source is a string or a list of lines. Pure:
 * the same source always gives the same result.
 */
export function renderMarkdown(
  source: string | readonly string[],
  options: MarkdownOptions = {},
): RenderedMarkdown {
  return new Renderer(options.theme ?? {}).render(markdownLines(source))
}

/**
 * A tiny in-house Markdown renderer — the Laravel `Illuminate\Mail\Markdown` equivalent, pared
 * down to a dependency-free core. It turns a list of plain lines into both a rendered HTML body
 * and a plain-text body, so a {@link Mailable} can ship a templated message without an external
 * Markdown library.
 *
 * The supported grammar is deliberately small (the slice Laravel's mail templates lean on most):
 *
 * - `# heading` … `###### heading` — ATX headings, levels 1–6 (`<h1>`…`<h6>`).
 * - `> quote` — a block quote (`<blockquote>`).
 * - `- item` or `* item` — consecutive lines fold into a single `<ul>` of `<li>`s.
 * - blank line — separates paragraphs.
 * - anything else — a paragraph (`<p>`), with consecutive non-blank lines joined by `<br>`.
 *
 * Inline, within any block: `**bold**` → `<strong>`, `*italic*`/`_italic_` → `<em>`, and
 * `` `code` `` → `<code>`. Every literal is HTML-escaped first, so user content can never inject
 * markup. Nothing here performs I/O — rendering is a pure function of its input, deterministic in
 * tests.
 */

/** The two bodies produced by {@link renderMarkdown}: a rendered HTML string and a plain-text one. */
export interface RenderedMarkdown {
  /** The rendered HTML body. */
  html: string
  /** The plain-text body, suitable for the `text/plain` part. */
  text: string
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
 * Walk a line as an alternation of code spans (`` `…` ``) and plain runs, mapping each through the
 * provided transforms. `onCode` formats a code span's inner text; `onText` formats a plain run.
 * Splitting first means emphasis markers inside a code span are never treated as emphasis.
 */
function mapInlineSegments(
  value: string,
  onCode: (code: string) => string,
  onText: (text: string) => string,
): string {
  let out = ''
  for (const match of value.matchAll(/`([^`]+)`|([^`]+)/g)) {
    const [, code, textRun] = match
    out += code === undefined ? onText(textRun!) : onCode(code)
  }
  return out
}

/** Apply the emphasis grammar (`**bold**`, `*italic*`/`_italic_`) to a non-code text segment. */
function renderEmphasis(segment: string): string {
  return segment
    .replaceAll(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/\*([^*]+)\*/g, '<em>$1</em>')
    .replaceAll(/_([^_]+)_/g, '<em>$1</em>')
}

/**
 * Render the inline grammar (`**bold**`, `*italic*`/`_italic_`, `` `code` ``) of an
 * already-HTML-escaped line into HTML. Code spans are emitted verbatim inside `<code>`.
 */
function renderInline(escaped: string): string {
  return mapInlineSegments(escaped, (code) => `<code>${code}</code>`, renderEmphasis)
}

/**
 * Strip the inline markers from a line, leaving the bare text for the plain-text body. Code-span
 * contents are emitted verbatim (markers inside them are not treated as emphasis).
 */
function stripInline(value: string): string {
  return mapInlineSegments(
    value,
    (code) => code,
    (text) =>
      text
        .replaceAll(/\*\*([^*]+)\*\*/g, '$1')
        .replaceAll(/\*([^*]+)\*/g, '$1')
        .replaceAll(/_([^_]+)_/g, '$1'),
  )
}

/** Count the leading `#` run on a heading line (1–6), or `0` when the line is not a heading. */
function headingLevel(line: string): number {
  const match = /^(#{1,6})\s+/.exec(line)
  return match ? match[1]!.length : 0
}

/**
 * Render a list of Markdown lines into matching HTML and plain-text bodies — the
 * `Markdown::render()`/`renderText()` pair, condensed. Pure: the same lines always yield the same
 * {@link RenderedMarkdown}.
 */
export function renderMarkdown(lines: readonly string[]): RenderedMarkdown {
  const html: string[] = []
  const text: string[] = []

  let paragraph: string[] = []
  let listItems: string[] = []

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    html.push(`<p>${paragraph.map((l) => renderInline(escapeHtml(l))).join('<br>')}</p>`)
    text.push(paragraph.map((l) => stripInline(l)).join('\n'))
    paragraph = []
  }

  const flushList = (): void => {
    if (listItems.length === 0) return
    const items = listItems.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join('')
    html.push(`<ul>${items}</ul>`)
    for (const item of listItems) text.push(`- ${stripInline(item)}`)
    listItems = []
  }

  const flushBlocks = (): void => {
    flushParagraph()
    flushList()
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()

    if (line.trim() === '') {
      flushBlocks()
      continue
    }

    const level = headingLevel(line)
    if (level > 0) {
      flushBlocks()
      const body = line.slice(level).trim()
      html.push(`<h${level}>${renderInline(escapeHtml(body))}</h${level}>`)
      text.push(stripInline(body))
      continue
    }

    if (line.startsWith('> ')) {
      flushBlocks()
      const body = line.slice(2)
      html.push(`<blockquote>${renderInline(escapeHtml(body))}</blockquote>`)
      text.push(`> ${stripInline(body)}`)
      continue
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      flushParagraph()
      listItems.push(line.slice(2))
      continue
    }

    flushList()
    paragraph.push(line)
  }

  flushBlocks()

  return { html: html.join('\n'), text: text.join('\n\n') }
}

import path from 'node:path'

import { describeError } from './error-details'

import type { ErrorDetails, ErrorFrame, ErrorSource } from './error-details'
import type { Request } from './request'

/** Values under a name like one of these are not shown. */
const SECRET = /pass|secret|token|key|auth|cookie|session|credential|card|cvv|code/i

/**
 * The page a developer sees for an unexpected error while debugging is on: the message, the code it
 * was thrown from, the stack and the request. It shows source code, so never use it in production.
 */
export function renderErrorPage(
  error: unknown,
  request: Request,
  hidden: readonly string[],
): string {
  const details = describeError(error)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(`${details.name}: ${details.message}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${errorSection(details)}
${requestSection(request, hidden)}
<footer>You see this page because <code>APP_DEBUG</code> is on. Visitors must never see it: turn it off in production.</footer>
</main>
</body>
</html>`
}

/** Escape the characters that are significant in HTML, so text is shown and not run. */
export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function errorSection(error: ErrorDetails, isCause = false): string {
  const { name, message, frames, origin, source, cause } = error
  const own = frames.filter((frame) => frame.inApp)
  const others = frames.filter((frame) => !frame.inApp)
  const tag = isCause ? 'h2' : 'h1'
  return `<section>
<p class="name">${isCause ? 'Caused by ' : ''}${escapeHtml(name)}</p>
<${tag}>${escapeHtml(message === '' ? 'No message' : message)}</${tag}>
${origin === undefined ? '' : `<p class="place">${escapeHtml(place(origin))}</p>`}
${source === undefined || origin === undefined ? '' : codeBlock(source, origin.line)}
${own.length > 0 ? `<h3>Your code</h3>${frameList(own)}` : ''}
${others.length > 0 ? `<details${own.length > 0 ? '' : ' open'}><summary>Packages and Node (${String(others.length)})</summary>${frameList(others)}</details>` : ''}
</section>
${cause === undefined ? '' : errorSection(cause, true)}`
}

function codeBlock(source: ErrorSource, at: number): string {
  const lines = source.lines.map((text, index) => {
    const number = source.start + index
    const attributes = number === at ? ' class="at" aria-current="true"' : ''
    return `<li${attributes}><span>${String(number)}</span><code>${escapeHtml(text)}</code></li>`
  })
  return `<div class="code" tabindex="0" role="region" aria-label="Source code"><ul>${lines.join('')}</ul></div>`
}

function frameList(frames: readonly ErrorFrame[]): string {
  const items = frames.map(
    (frame) =>
      `<li><span>${escapeHtml(frame.name ?? 'anonymous')}</span> <code>${escapeHtml(place(frame))}</code></li>`,
  )
  return `<ul class="frames">${items.join('')}</ul>`
}

function place(frame: ErrorFrame): string {
  const file = frame.inApp ? path.relative(process.cwd(), frame.file) : frame.file
  return `${file}:${String(frame.line)}:${String(frame.column)}`
}

function requestSection(request: Request, hidden: readonly string[]): string {
  return `<section>
<h2>Request</h2>
<p class="place">${escapeHtml(`${request.method()} ${request.path()}`)}</p>
${valueTable('Input', request.all(), hidden)}
${valueTable('Headers', request.headers(), hidden)}
</section>`
}

function valueTable(
  title: string,
  values: Readonly<Record<string, unknown>>,
  hidden: readonly string[],
): string {
  const rows = Object.entries(values).map(
    ([name, value]) =>
      `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(shown(name, value, hidden))}</td></tr>`,
  )
  if (rows.length === 0) return ''
  return `<h3>${title}</h3><div class="scroll" tabindex="0" role="region" aria-label="${title}"><table>${rows.join('')}</table></div>`
}

function shown(name: string, value: unknown, hidden: readonly string[]): string {
  if (hidden.includes(name) || SECRET.test(name)) return '(hidden)'
  if (typeof value === 'string') return value
  // Nested values are checked by their own names.
  const text = JSON.stringify(value, (key, nested: unknown) =>
    key !== '' && (hidden.includes(key) || SECRET.test(key)) ? '(hidden)' : nested,
  ) as string | undefined
  return text ?? 'undefined'
}

const STYLE = `
:root{color-scheme:light dark;--page:#f3f5f5;--card:#fff;--text:#15191b;--muted:#5a6468;--line:#dde2e3;--red:#b42318;--mark:#fdeceb}
@media (prefers-color-scheme:dark){:root{--page:#0f1213;--card:#171b1d;--text:#e8eced;--muted:#9aa5a9;--line:#2b3235;--red:#ff8a80;--mark:#3b1d1b}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:960px;margin:0 auto;padding:32px 16px}
section{margin:0 0 16px;padding:24px;border-radius:12px;background:var(--card)}
h1,h2,h3,p{margin:0}
h1{font-size:24px;line-height:1.3;overflow-wrap:anywhere;white-space:pre-wrap}
h2{font-size:18px;overflow-wrap:anywhere;white-space:pre-wrap}
h3{margin:24px 0 8px;font-size:14px}
code,.place,.code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.name{margin-bottom:4px;color:var(--red);font-weight:600}
.place{margin-top:8px;color:var(--muted);overflow-wrap:anywhere}
.code{margin-top:16px;padding:12px 0;border:1px solid var(--line);border-radius:8px;overflow-x:auto}
.code ul{width:max-content;min-width:100%;margin:0;padding:0;list-style:none}
.code li{display:flex;min-height:20px;padding-right:16px}
.code span{flex:none;width:56px;padding-right:16px;color:var(--muted);text-align:right;user-select:none}
.code code{white-space:pre}
.code .at{background:var(--mark)}
.code .at span{color:var(--red);font-weight:600}
.frames{margin:0;padding:0;list-style:none}
.frames li{padding:8px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
.frames code{display:block;color:var(--muted)}
details{margin-top:24px}
summary{cursor:pointer;font-size:14px;font-weight:600}
details .frames{margin-top:8px}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:8px 16px 8px 0;border-top:1px solid var(--line);text-align:left;vertical-align:top}
th{width:30%;font-weight:500;color:var(--muted)}
td{overflow-wrap:anywhere}
:focus-visible{outline:2px solid currentColor;outline-offset:2px}
footer{padding:0 8px;color:var(--muted);font-size:14px}
`

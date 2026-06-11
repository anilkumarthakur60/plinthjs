/**
 * A dependency-free `multipart/form-data` parser, the body-side complement to {@link UploadedFile}.
 * It operates on the RAW request {@link Buffer} (never a utf8-decoded string, which would corrupt
 * binary file bytes) and splits it into text fields and file parts following RFC 7578 / 2046 CRLF
 * framing. Everything here is best-effort and defensive: a malformed body yields whatever could be
 * recovered (often nothing), and parsing never throws on a normal request.
 */

/** A single text field parsed from a multipart body (a part with no `filename`). */
export interface MultipartField {
  /** The field name from `Content-Disposition; name="…"`. */
  name: string
  /** The field value, decoded from the part body as utf8. */
  value: string
}

/** A single file part parsed from a multipart body (a part carrying a `filename`). */
export interface MultipartFilePart {
  /** The form field name from `Content-Disposition; name="…"`. */
  name: string
  /** The client-supplied `filename="…"` (may be empty for an empty file input). */
  filename: string
  /** The part's declared `Content-Type`, defaulting to `application/octet-stream`. */
  contentType: string
  /** The raw file bytes, sliced from the request buffer with every byte intact. */
  content: Buffer
}

/** The result of {@link parseMultipart}: the text fields and file parts, in document order. */
export interface MultipartParseResult {
  /** Every non-file part, as decoded text fields. */
  fields: MultipartField[]
  /** Every file part, with its raw bytes. */
  files: MultipartFilePart[]
}

/** CRLF, the line terminator multipart framing is built on. */
const CRLF = '\r\n'

/** The blank line (CRLF CRLF) separating a part's header block from its body, as bytes. */
const HEADER_SEPARATOR = Buffer.from(CRLF + CRLF, 'utf8')

/**
 * Extract the `boundary` token from a `multipart/form-data` `Content-Type` header, or `undefined`
 * when the header is absent or carries no boundary. Handles a quoted or unquoted boundary value and
 * is tolerant of surrounding whitespace and parameter ordering.
 */
export function boundaryFromContentType(contentType: string | undefined): string | undefined {
  if (contentType === undefined) return undefined
  const lower = contentType.toLowerCase()
  if (!lower.includes('multipart/form-data')) return undefined
  const match = /;\s*boundary=("([^"]*)"|[^;]+)/i.exec(contentType)
  if (match === null) return undefined
  // Group 2 is the quoted inner value; group 1 is the whole (possibly unquoted) token.
  const raw = match[2] ?? match[1] ?? ''
  return raw.trim().length === 0 ? undefined : raw.trim()
}

/** Parse a part's header block (the text before the blank line) into a lower-cased header map. */
function parseHeaders(headerBlock: string): Map<string, string> {
  const headers = new Map<string, string>()
  for (const line of headerBlock.split(CRLF)) {
    if (line.length === 0) continue
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const name = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (name.length > 0) headers.set(name, value)
  }
  return headers
}

/**
 * Read a parameter (e.g. `name`, `filename`) from a `Content-Disposition` value, supporting both the
 * quoted (`name="x"`) and bare (`name=x`) forms. Returns `undefined` when the parameter is absent.
 */
function dispositionParam(disposition: string, key: string): string | undefined {
  const quoted = new RegExp(`${key}${String.raw`\s*=\s*`}"([^"]*)"`, 'i').exec(disposition)
  if (quoted !== null) return quoted[1]
  const bare = new RegExp(`${key}${String.raw`\s*=\s*`}([^;]+)`, 'i').exec(disposition)
  if (bare === null) return undefined
  return bare[1] === undefined ? undefined : bare[1].trim()
}

/** Build one field/file record from a single part buffer (header block + body), or `undefined`. */
function parsePart(part: Buffer, fields: MultipartField[], files: MultipartFilePart[]): void {
  // The header block is terminated by a blank line (CRLF CRLF); everything after is the body.
  const headerEnd = part.indexOf(HEADER_SEPARATOR)
  if (headerEnd === -1) return
  const headerBlock = part.subarray(0, headerEnd).toString('utf8')
  const body = part.subarray(headerEnd + HEADER_SEPARATOR.length)
  const headers = parseHeaders(headerBlock)
  const disposition = headers.get('content-disposition')
  if (disposition === undefined) return
  const name = dispositionParam(disposition, 'name')
  if (name === undefined) return
  const filename = dispositionParam(disposition, 'filename')
  if (filename === undefined) {
    fields.push({ name, value: body.toString('utf8') })
    return
  }
  files.push({
    name,
    filename,
    contentType: headers.get('content-type') ?? 'application/octet-stream',
    // Copy out of the source buffer so the part owns an independent slice of bytes.
    content: Buffer.from(body),
  })
}

/**
 * Split a raw multipart `Buffer` into its text {@link MultipartField fields} and file
 * {@link MultipartFilePart parts} using `boundary`. Defensive by design: an empty buffer, a missing
 * boundary marker, or any malformed framing yields whatever could be recovered without throwing.
 */
export function parseMultipart(buffer: Buffer, boundary: string): MultipartParseResult {
  const fields: MultipartField[] = []
  const files: MultipartFilePart[] = []
  if (buffer.length === 0 || boundary.length === 0) return { fields, files }

  const delimiter = Buffer.from(`--${boundary}`, 'utf8')
  const positions: number[] = []
  let from = buffer.indexOf(delimiter, 0)
  while (from !== -1) {
    positions.push(from)
    from = buffer.indexOf(delimiter, from + delimiter.length)
  }
  // Fewer than two delimiters means there is no enclosed part to read.
  if (positions.length < 2) return { fields, files }

  for (let i = 0; i < positions.length - 1; i++) {
    let start = positions[i]! + delimiter.length
    const end = positions[i + 1]!
    // The closing delimiter is `--boundary--`; the two trailing dashes mark the end of the body.
    if (buffer[start] === 0x2d && buffer[start + 1] === 0x2d) break
    // Each part begins after the CRLF that follows its opening delimiter.
    if (buffer[start] === 0x0d && buffer[start + 1] === 0x0a) start += 2
    // The part body ends at the CRLF immediately preceding the next delimiter.
    let stop = end
    if (buffer[stop - 2] === 0x0d && buffer[stop - 1] === 0x0a) stop -= 2
    if (stop <= start) continue
    parsePart(buffer.subarray(start, stop), fields, files)
  }

  return { fields, files }
}

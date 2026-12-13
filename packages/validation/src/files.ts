/**
 * Dependency-free file inspection for the file rule family - the slice of PHP's `finfo` /
 * `getimagesize()` that the conventional API relies on for
 * `file`/`image`/`mimes`/`mimetypes`/`dimensions`. Image kinds are sniffed from magic bytes and
 * dimensions are read with small per-format header readers (PNG, JPEG, GIF, WebP, BMP).
 */

/**
 * The structural shape of an uploaded file the rules accept - satisfied by `@plinthjs/http`'s
 * `UploadedFile`. Kept structural so the rules stay decoupled and trivially testable.
 */
export interface FileLike {
  /** The client-supplied original filename. */
  getClientOriginalName(): string
  /** The lower-cased extension from the original name, without the dot. */
  getClientOriginalExtension(): string
  /** The declared (client-supplied) MIME type. */
  getMimeType(): string
  /** The size of the content in bytes. */
  getSize(): number
  /** The raw bytes. */
  get(): Buffer
}

/** Whether a value walks and quacks like an {@link FileLike} uploaded file. */
export function isUploadedFile(value: unknown): value is FileLike {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<Record<keyof FileLike, unknown>>
  return (
    typeof candidate.getClientOriginalName === 'function' &&
    typeof candidate.getClientOriginalExtension === 'function' &&
    typeof candidate.getMimeType === 'function' &&
    typeof candidate.getSize === 'function' &&
    typeof candidate.get === 'function'
  )
}

/** The image kinds the `image`/`dimensions` rules can sniff from content. */
export type ImageType = 'jpeg' | 'png' | 'gif' | 'webp' | 'bmp' | 'svg'

/** The canonical MIME type per sniffed image kind. */
export const MIME_BY_IMAGE_TYPE: Record<ImageType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
}

/** The file extensions associated with each sniffed image kind (for the `mimes` rule). */
export const EXTENSIONS_BY_IMAGE_TYPE: Record<ImageType, string[]> = {
  jpeg: ['jpg', 'jpeg'],
  png: ['png'],
  gif: ['gif'],
  webp: ['webp'],
  bmp: ['bmp'],
  svg: ['svg'],
}

/** Every extension that claims to be an image (`png`, `jpg`, `jpeg`, `gif`, …). */
export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(
  Object.values(EXTENSIONS_BY_IMAGE_TYPE).flat(),
)

/**
 * Sniff the image kind from the leading magic bytes (SVG by content), the dependency-free stand-in
 * for PHP's `finfo`-backed guess the conventional `image` rule uses. Returns `null` when the content is
 * not a recognisable image.
 */
export function detectImageType(content: Buffer): ImageType | null {
  if (content.length >= 8 && content.readUInt32BE(0) === 0x89_50_4e_47) return 'png'
  if (content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) {
    return 'jpeg'
  }
  if (content.length >= 6) {
    const head = content.toString('latin1', 0, 6)
    if (head === 'GIF87a' || head === 'GIF89a') return 'gif'
  }
  if (
    content.length >= 12 &&
    content.toString('latin1', 0, 4) === 'RIFF' &&
    content.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'webp'
  }
  if (content.length >= 2 && content.toString('latin1', 0, 2) === 'BM') return 'bmp'
  if (looksLikeSvg(content)) return 'svg'
  return null
}

/** Whether the content reads as an SVG document (`<svg` near the start, after prologue/comments). */
function looksLikeSvg(content: Buffer): boolean {
  const head = content.toString('utf8', 0, Math.min(content.length, 1024))
  return /<svg[\s>]/i.test(head)
}

/** A sniffed pixel size. */
export interface ImageSize {
  width: number
  height: number
}

/**
 * Read the pixel dimensions out of a PNG/JPEG/GIF/WebP/BMP buffer with small header readers - the
 * dependency-free `getimagesize()` the `dimensions` rule needs. Returns `null` when the format is
 * unknown or the header is malformed.
 */
export function imageDimensions(content: Buffer): ImageSize | null {
  switch (detectImageType(content)) {
    case 'png': {
      return pngDimensions(content)
    }
    case 'jpeg': {
      return jpegDimensions(content)
    }
    case 'gif': {
      return content.length >= 10
        ? { width: content.readUInt16LE(6), height: content.readUInt16LE(8) }
        : null
    }
    case 'bmp': {
      return content.length >= 26
        ? { width: content.readInt32LE(18), height: Math.abs(content.readInt32LE(22)) }
        : null
    }
    case 'webp': {
      return webpDimensions(content)
    }
    default: {
      return null
    }
  }
}

/** PNG: the IHDR chunk carries width/height as big-endian u32 at offsets 16/20. */
function pngDimensions(content: Buffer): ImageSize | null {
  if (content.length < 24 || content.toString('latin1', 12, 16) !== 'IHDR') return null
  return { width: content.readUInt32BE(16), height: content.readUInt32BE(20) }
}

/** JPEG: walk the marker segments until a SOFn frame header carries the dimensions. */
function jpegDimensions(content: Buffer): ImageSize | null {
  let offset = 2
  while (offset + 9 <= content.length) {
    if (content[offset] !== 0xff) return null
    const marker = content[offset + 1]!
    // SOF0-SOF15 carry dimensions, except the non-frame markers DHT (C4), JPG (C8), and DAC (CC).
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isStartOfFrame) {
      return { width: content.readUInt16BE(offset + 7), height: content.readUInt16BE(offset + 5) }
    }
    offset += 2 + content.readUInt16BE(offset + 2)
  }
  return null
}

/** WebP: dimensions live in the VP8 (lossy) / VP8L (lossless) / VP8X (extended) chunk. */
function webpDimensions(content: Buffer): ImageSize | null {
  if (content.length < 30) return null
  const chunk = content.toString('latin1', 12, 16)
  if (chunk === 'VP8 ') {
    return {
      width: content.readUInt16LE(26) & 0x3f_ff,
      height: content.readUInt16LE(28) & 0x3f_ff,
    }
  }
  if (chunk === 'VP8L') {
    if (content[20] !== 0x2f) return null
    const bits = content.readUInt32LE(21)
    return { width: (bits & 0x3f_ff) + 1, height: ((bits >> 14) & 0x3f_ff) + 1 }
  }
  if (chunk === 'VP8X') {
    return { width: content.readUIntLE(24, 3) + 1, height: content.readUIntLE(27, 3) + 1 }
  }
  return null
}

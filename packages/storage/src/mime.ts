/**
 * A small extension → MIME-type map covering the common web/document/media types, backing
 * {@link import('./contract').Disk.mimeType}. most frameworks detect MIME types via the Flysystem
 * MIME-type detector; Plinth stays dependency-free with a curated lookup table keyed on the file
 * extension, falling back to `application/octet-stream` for anything unknown.
 */

/** The fallback MIME type when an extension is unknown - the usual binary catch-all. */
export const DEFAULT_MIME_TYPE = 'application/octet-stream'

/** Lower-cased file extension (no dot) → MIME type, for the common ~40 types. */
const MIME_TYPES: Record<string, string> = {
  // Text & web
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  csv: 'text/csv',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  wasm: 'application/wasm',
  // Images
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  // Audio & video
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  // Archives
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  // Documents
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  // Fonts
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
}

/** The conventional extension (no dot) for a MIME type, or `undefined` when it is not in the table. */
export function extensionForMime(mime: string): string | undefined {
  const base = mime.split(';')[0]!.trim().toLowerCase()
  for (const [extension, type] of Object.entries(MIME_TYPES)) {
    if (type === base) return extension
  }
  return undefined
}

/**
 * Look up the MIME type for `path` from its extension, or `undefined` when unknown. Pure string
 * inspection - the file need not exist.
 */
export function lookupMimeType(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  const extension = name.slice(dot + 1).toLowerCase()
  return MIME_TYPES[extension]
}

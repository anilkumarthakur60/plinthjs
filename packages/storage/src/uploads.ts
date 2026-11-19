/**
 * Shared helpers behind {@link import('./contract').Disk.putFile}/`putFileAs` - resolving the
 * bytes and the storage filename for a {@link PutableFile}. The conventional
 * `FilesystemAdapter::putFile()` naming convention is mirrored: an upload's own `hashName()` wins;
 * otherwise a random 40-hex name is generated (like `Str::random(40)`), preserving the original
 * extension when the upload exposes one.
 */
import { randomBytes } from 'node:crypto'

import { extensionForMime } from './mime'

import type { PutableFile, UploadedFileLike } from './contract'

/** Narrow a {@link PutableFile} to the structural uploaded-file shape. */
function isUploadedFile(file: PutableFile): file is UploadedFileLike {
  return typeof file !== 'string' && !Buffer.isBuffer(file)
}

/** A random 40-character lowercase hex name. */
function randomName(): string {
  return randomBytes(20).toString('hex')
}

/** The lower-cased extension (no dot) of `name`, or `''` when it has none. */
function extensionOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/**
 * The bytes to persist for `file`: strings and Buffers pass through; an uploaded file is read via
 * `buffer()` (or `get()`). Throws a {@link TypeError} when the upload exposes neither accessor.
 */
export function fileContents(file: PutableFile): string | Buffer {
  if (!isUploadedFile(file)) return file
  const contents = file.buffer?.() ?? file.get?.()
  if (contents === undefined) {
    throw new TypeError(
      'Uploaded file exposes neither buffer() nor get(); cannot read its contents.',
    )
  }
  return contents
}

/**
 * The storage filename for `file` when none was given: the upload's own `hashName()` when
 * available, otherwise a random 40-hex name carrying the upload's original extension (when any).
 */
export function storedFileName(file: PutableFile): string {
  if (isUploadedFile(file)) {
    const hashed = file.hashName?.()
    if (hashed !== undefined) return hashed
    const original = file.getClientOriginalName?.()
    let extension = original === undefined ? '' : extensionOf(original)
    if (extension === '') {
      // No usable filename: fall back to the MIME type so the stored name keeps a useful extension.
      const mime = file.getMimeType?.() ?? file.getClientMimeType?.()
      extension = mime === undefined ? '' : (extensionForMime(mime) ?? '')
    }
    if (extension !== '') return `${randomName()}.${extension}`
  }
  return randomName()
}

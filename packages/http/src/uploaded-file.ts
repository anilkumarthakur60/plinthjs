/**
 * `UploadedFile` - a single file received in a `multipart/form-data` request, the conventional
 *. It holds the uploaded bytes in memory together with the
 * client-supplied metadata (original name, MIME type, size) and offers the familiar accessor surface
 * ({@link UploadedFile.getClientOriginalName}, {@link UploadedFile.getMimeType}, …) plus the
 * persistence helpers ({@link UploadedFile.store} / {@link UploadedFile.storeAs} /
 * {@link UploadedFile.move}) that write the bytes to disk via `node:fs`.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** The constructor inputs for an {@link UploadedFile}; mirrors a parsed multipart file part. */
export interface UploadedFileInit {
  /** The client-supplied original filename (`filename="…"`). */
  clientOriginalName: string
  /** The declared `Content-Type` of the part. */
  mimeType: string
  /** The raw uploaded bytes. */
  content: Buffer
}

export class UploadedFile {
  /** The original filename the client supplied. The `getClientOriginalName()` value. */
  readonly clientOriginalName: string
  /** The declared MIME type of the upload. */
  readonly mimeType: string
  /** The size of the uploaded content in bytes. */
  readonly size: number
  /** The uploaded bytes, held in memory. */
  private readonly content: Buffer

  constructor(init: UploadedFileInit) {
    this.clientOriginalName = init.clientOriginalName
    this.mimeType = init.mimeType
    this.content = init.content
    this.size = init.content.byteLength
  }

  /** The raw uploaded bytes. The `get()` content accessor. */
  get(): Buffer {
    return this.content
  }

  /** The raw uploaded bytes - an alias for {@link UploadedFile.get} reading more naturally as bytes. */
  buffer(): Buffer {
    return this.content
  }

  /** The client-supplied original filename. The `$file->getClientOriginalName()` equivalent. */
  getClientOriginalName(): string {
    return this.clientOriginalName
  }

  /**
   * The file extension derived from the client original name (lower-cased, no leading dot), or `''`
   * when the name has none. The `$file->getClientOriginalExtension()` equivalent.
   */
  getClientOriginalExtension(): string {
    return path.extname(this.clientOriginalName).slice(1).toLowerCase()
  }

  /** The declared MIME type of the upload. The `$file->getMimeType()` equivalent. */
  getMimeType(): string {
    return this.mimeType
  }

  /** The size of the uploaded content in bytes. The `$file->getSize()` equivalent. */
  getSize(): number {
    return this.size
  }

  /**
   * Whether the upload is valid - here, simply that it carries a non-empty filename. There are no
   * upload-error codes at this layer.
   */
  isValid(): boolean {
    return this.clientOriginalName.length > 0
  }

  /**
   * Write the upload to `directory` under a generated unique name, creating the directory as needed,
   * and return the full path written. The `$file->store('dir')` equivalent (sans disk abstraction).
   */
  store(directory: string): string {
    return this.storeAs(directory, this.hashName())
  }

  /**
   * Write the upload to `directory` under `name`, creating the directory as needed, and return the
   * full path written. The `$file->storeAs('dir', 'name')` equivalent.
   */
  storeAs(directory: string, name: string): string {
    const destination = path.join(directory, name)
    return this.move(destination)
  }

  /**
   * Write the upload to the exact file path `destination`, creating its parent directory as needed,
   * and return `destination`. The `$file->move()` equivalent - the documented filesystem seam.
   */
  move(destination: string): string {
    mkdirSync(path.dirname(destination), { recursive: true })
    writeFileSync(destination, this.content)
    return destination
  }

  /**
   * The extension the stored file should carry: the real image kind when the bytes are a PNG, JPEG,
   * GIF, WebP or BMP (so an image with an HTML tail uploaded as `x.html` is stored as `.png` and can
   * never be served as a page), otherwise the client original extension. The `guessExtension()`
   * equivalent.
   */
  guessExtension(): string {
    return sniffImageExtension(this.content) ?? this.getClientOriginalExtension()
  }

  /**
   * A unique, unguessable storage filename (40 random hex characters) with {@link guessExtension}'s
   * extension - the conventional `hashName()`. Used by {@link UploadedFile.store}.
   */
  hashName(): string {
    const extension = this.guessExtension()
    const base = randomBytes(20).toString('hex')
    return extension.length > 0 ? `${base}.${extension}` : base
  }
}

/** The extension for image bytes recognised by their magic numbers, or `null`. */
function sniffImageExtension(content: Buffer): string | null {
  if (content.length >= 8 && content.readUInt32BE(0) === 0x89_50_4e_47) return 'png'
  if (content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) {
    return 'jpg'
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
  return null
}

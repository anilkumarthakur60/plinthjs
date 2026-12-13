import { Request } from '@plinthjs/http'
import { describe, expect, it } from 'vitest'

import { FormRequest, validate } from './form-request'
import { ValidationError } from './validator'

import type { RulesMap } from './validator'

const BOUNDARY = '----PlinthFormRequestFiles'

/** A multipart POST with a `title` field and an `avatar` file holding `content` (named `filename`). */
function upload(filename: string, contentType: string, content: Buffer): Request {
  const body = Buffer.concat([
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="title"\r\n\r\nHello\r\n`),
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="avatar"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ])
  return new Request({
    method: 'POST',
    url: '/profile',
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    bodyBuffer: body,
  })
}

const SCRIPT = Buffer.from('<script>alert(1)</script>')

class AvatarRequest extends FormRequest {
  rules(): RulesMap {
    return { title: 'required', avatar: 'nullable|image|max:10' }
  }
}

describe('uploaded files are part of the validated data', () => {
  it('FormRequest applies file rules to an uploaded file (it used to see only text fields)', async () => {
    await expect(
      new AvatarRequest(upload('evil.png', 'image/png', SCRIPT)).validate(),
    ).rejects.toBeInstanceOf(ValidationError)
  })

  it('validate() applies file rules to an uploaded file', async () => {
    await expect(
      validate(upload('evil.png', 'image/png', SCRIPT), { avatar: 'required|image' }),
    ).rejects.toBeInstanceOf(ValidationError)
  })

  it('a required file is satisfied by an upload and returned in the validated data', async () => {
    const data = await validate(upload('notes.txt', 'text/plain', Buffer.from('hi')), {
      title: 'required',
      avatar: 'required|file',
    })
    expect(data['title']).toBe('Hello')
    expect(data['avatar']).toBeDefined()
  })

  it('an empty file input (no file chosen: filename="" and no bytes) counts as no upload', async () => {
    const empty = upload('', 'application/octet-stream', Buffer.alloc(0))
    const data = await validate(empty, { title: 'required', avatar: 'nullable|image' })
    expect(data['title']).toBe('Hello')
    expect(data['avatar'] ?? null).toBeNull()
    await expect(new AvatarRequest(empty).validate()).resolves.toMatchObject({ title: 'Hello' })
    await expect(validate(empty, { avatar: 'required|file' })).rejects.toBeInstanceOf(
      ValidationError,
    )
  })
})

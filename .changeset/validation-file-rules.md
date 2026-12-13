---
'@plinthjs/validation': patch
---

Security: `image`, `mimes` and `mimetypes` no longer trust the client. A file whose bytes are not an image now fails `image`, and fails `mimes`/`mimetypes` when it claims an image extension or `image/*` type (a script uploaded as `evil.png` with `Content-Type: image/png` used to pass).

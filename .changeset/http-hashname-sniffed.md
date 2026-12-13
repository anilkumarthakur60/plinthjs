---
'@plinthjs/http': patch
---

Security: `UploadedFile.hashName()` now takes the extension from the file's bytes when they are an image (new `guessExtension()`), and uses a random 40-hex base instead of `Math.random()`. An image with an HTML tail uploaded as `x.html` used to be stored as `.html` and served as a page.

---
'@plinthjs/validation': patch
---

`validate()` and `FormRequest` now validate uploaded files together with the request input (new `inputWithFiles(request)` helper). Before, file rules on an upload field never saw the file, so `nullable|image` passed for any upload.

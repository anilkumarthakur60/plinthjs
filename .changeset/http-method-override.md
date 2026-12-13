---
'@plinthjs/http': patch
---

The HTTP kernel now honours an HTML form's `_method` field, as the docs for `@method("PUT")` describe: a `POST` with `_method` of `PUT`, `PATCH` or `DELETE` is dispatched as that verb before middleware runs. New `request.realMethod()` / `request.withMethod()`; opt out with `new HttpKernel(router, { methodOverride: false })`.

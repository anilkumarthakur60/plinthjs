---
'@plinthjs/http': patch
---

Errors are now rendered against the request as route middleware passed it on, so a group-level `forceJson` (setting `Accept: application/json`) makes validation errors, 404s from bindings and other exceptions render as JSON. Before, only a global middleware could do that.

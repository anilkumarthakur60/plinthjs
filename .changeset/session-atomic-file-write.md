---
'@plinthjs/session': patch
---

`FileSessionStore.write` is now atomic (temp file + rename). Previously a concurrent request could read a half-written session file, treat it as missing and log the visitor out (e.g. holding Cmd+Shift+R).

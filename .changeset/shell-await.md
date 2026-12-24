---
'@plinthjs/repl': patch
---

`plinth app shell` shows the result of a query instead of a pending promise, and `await` works at the prompt. `Repl.evaluateAsync()` does the same from code.

---
'@plinthjs/auth': patch
'@plinthjs/queue': patch
'create-plinthjs-app': patch
---

A password reset link works once even when it is submitted several times at the same moment. The token is now used up before the password changes, in one database statement. A custom `TokenRepository` needs a `consume` method, and `DatabaseTokenRepository` no longer takes a `hasher`. New apps check the link with `PasswordBroker.tokenIsValid` before showing the form, so a used link leads to asking for a new one.

`plinth jobs run` prints each job as it starts, finishes, goes back on the queue or fails. `work()` and `listen()` take an `onProgress` callback for the same information.

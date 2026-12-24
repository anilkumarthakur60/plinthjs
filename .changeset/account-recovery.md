---
'@plinthjs/auth': patch
'create-plinthjs-app': patch
---

New web apps have complete account pages: forgotten passwords, email confirmation, "Keep me logged in", two-factor authentication with recovery codes, and a settings page for the profile, the password and deleting the account.

- Changing or resetting a password now logs out every other session and remembered device.
- `DatabaseTokenRepository` keeps password-reset tokens in a table, so every server and worker sees them.
- `SessionGuard.remember()` keeps a user's existing token, so being remembered on a phone no longer forgets a laptop. Pass `true` as the second argument to replace the token.
- When sending a reset link fails, the token is dropped, so the next attempt is not refused as too soon.
- Each account page has its own rate limit instead of sharing one.

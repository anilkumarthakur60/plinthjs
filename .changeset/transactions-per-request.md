---
'@plinthjs/database': patch
'@plinthjs/accounts': patch
'@plinthjs/mail': patch
'create-plinthjs-app': patch
---

Transactions that run at the same time no longer affect each other. Before, all requests shared one transaction: when one rolled back, it could undo what another had saved, and on MySQL the statements of a transaction could run on different connections.

- `Connection.transaction()` runs on a connection of its own, taken from the pool with the new optional `Driver.reserve()`. With a single connection (SQLite), transactions take turns, and writes from outside wait for the open one.
- The MySQL driver in a new app supports this, and `DB_POOL` sets how many connections it may open. In an existing app, copy `src/database/mysql-driver.ts` from a new one.
- The MySQL driver in a new app reads dates as the UTC they were saved in, whatever the server's time zone.
- `qrSvg()` in `@plinthjs/accounts` draws a QR code, and the settings page of a new app shows one when setting up two-factor authentication.
- SMTP can sign in with OAuth: `SmtpTransport` takes an `accessToken`, `oauthToken()` renews one from a refresh token, and a new app reads `MAIL_OAUTH_*` from `.env`.

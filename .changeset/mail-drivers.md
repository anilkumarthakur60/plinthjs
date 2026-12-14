---
'@plinthjs/mail': patch
'create-plinthjs-app': patch
---

Mail transports and config-driven mailers. New transports, none needing a client library: `PostmarkTransport`, `ResendTransport`, `MailgunTransport` (sends the raw MIME), `SesTransport` (SES v2, AWS Signature V4), `SendmailTransport` (recipients as arguments, never a shell), and `FailoverTransport` / `RoundRobinTransport` with `retryAfter`. Hosted-service failures throw `MailHttpError` (`status`, `transient`). `MailManager` now builds mailers from the `config/mail.ts` `mailers` map (`transport: 'smtp' | 'sendmail' | 'postmark' | 'resend' | 'mailgun' | 'ses' | 'failover' | 'roundrobin' | 'log' | 'array'`), treats null/empty config values as unset, and `extendTransport()` registers custom transports that receive their config entry. The generated app's mail provider and `config/mail.ts` use it, so every listed mailer works with just environment variables.

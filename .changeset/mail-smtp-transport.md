---
'@plinthjs/mail': patch
---

Add `SmtpTransport`: deliver mail over SMTP with no dependency (only `node:net` and `node:tls`). Supports STARTTLS (`encryption: 'tls'`), implicit TLS (`'ssl'`) and unencrypted local catchers, PLAIN and LOGIN authentication, cc/bcc, HTML + text, attachments from data or a path, and non-ASCII subjects, names and bodies. Certificates are verified, there is no silent downgrade to plain text, and header injection is rejected. `new MailManager({ smtp: { ... } })` registers a built-in `smtp` mailer. Failures reject with an `SmtpError` (`code`, `transient`).

---
'create-plinthjs-app': patch
'@plinthjs/mail': patch
'@plinthjs/cache': patch
---

A generated app now uses its `config/mail.ts` and `config/cache.ts`. New `MailServiceProvider` and `CacheServiceProvider` bind a `MailManager` and a `CacheManager` built from that config under the `MAIL` and `CACHE` tokens, so `MAIL_MAILER=smtp` and `CACHE_STORE` take effect without provider code. `MailManager` takes a `from` option that sets the sender for messages that name none. Fixes the cache manager ignoring a `file` store's `path` from config (it demanded a `fileDirectory` option instead).

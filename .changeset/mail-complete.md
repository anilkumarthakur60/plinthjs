---
'create-plinthjs-app': patch
'@plinthjs/console': patch
'@plinthjs/mail': patch
---

Mail does what an application needs without extra wiring.

- `view()` renders the `.html` files in `src/resources/mail`. It used to send the name of the view as the message. A mailer that cannot render views now refuses to send one.
- `mail().queue()` and `mail().later()` use the app's queue.
- Markdown emails have links, buttons, panels, images, tables, numbered lists and code, with a theme and a layout you can edit. `escapeMarkdown()` makes text from a user safe to include.
- New on mailables: `embed()` for images inside the message, `header()`, `locale()`, `customize()`, `Attachment.fromStorage()`, and attaching any object with `toMailAttachment()`.
- Tags and metadata are sent over SMTP and `sendmail` as headers.
- `mailer.render()` returns the finished message for a preview. More assertions for senders, attachments, tags, headers and text that must not appear.
- New apps have an event dispatcher: listen in `src/bootstrap/listeners.ts` and announce with `emit()`. The mailer waits for `MessageSending` listeners, which may change or stop a message.
- `plinth add mail` creates a Markdown email, or one with a view when you pass `--view`.
- New apps store queued jobs in a `longText` column, so MySQL accepts jobs larger than 64 KB.

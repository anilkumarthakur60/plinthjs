/** Turning a composed message into text and back, so a queue can store it. */
import type { Attachment, EmailMessage } from './mailable'

/** An attachment as {@link packMessage} stores it: bytes become base64. */
type PackedAttachment = Attachment & { base64?: true }

/**
 * A message as JSON. The bodies are already rendered, so the view and its data are left out. Attached
 * bytes are stored in the text; an attachment given as a path or URL is read when the message is sent.
 */
export function packMessage(message: EmailMessage): string {
  const {
    view: _view,
    textView: _textView,
    viewData: _data,
    markdown: _markdown,
    ...rest
  } = message
  const attachments = message.attachments.map((attachment): PackedAttachment => {
    if (attachment.read !== undefined) {
      throw new Error(`Attachment [${attachment.filename}] has to be read before it is packed.`)
    }
    if (typeof attachment.content === 'string') return attachment
    return {
      ...attachment,
      content: Buffer.from(attachment.content).toString('base64'),
      base64: true,
    }
  })
  return JSON.stringify({ ...rest, attachments })
}

/** The message {@link packMessage} stored. Send it with `Mailer.deliver`. */
export function unpackMessage(packed: string): EmailMessage {
  const message = JSON.parse(packed) as Omit<EmailMessage, 'attachments'> & {
    attachments: PackedAttachment[]
  }
  return {
    ...message,
    attachments: message.attachments.map(({ base64, ...attachment }) =>
      base64 === true
        ? {
            ...attachment,
            content: new Uint8Array(Buffer.from(String(attachment.content), 'base64')),
          }
        : attachment,
    ),
  }
}

/** The `mail:test` console command. */
import { Command } from '@plinthjs/console'

import { Mailable } from './mailable'

import type { MailManager } from './manager'
import type { CommandClass } from '@plinthjs/console'

/** `mail:test`, ready to register. `manager` is called when the command runs. */
export function mailCommands(manager: () => MailManager): CommandClass[] {
  return [
    class extends Command {
      static override signature =
        'mail:test {address : Where to send it} {--mailer= : A mailer from config/mail.ts}'
      static override description = 'Send a test email to check the mail settings'

      override async handle(): Promise<number> {
        const address = String(this.argument('address'))
        const option = this.option('mailer')
        const name = typeof option === 'string' ? option : manager().getDefaultMailer()
        await manager()
          .mailer(name)
          .send(
            new Mailable()
              .to(address)
              .subject('Test email')
              .text('This is a test email. If you can read it, your mail settings work.'),
          )
        this.info(`Sent to ${address} with the [${name}] mailer.`)
        return 0
      }
    },
  ]
}

/**
 * Mail contracts — the Laravel `Illuminate\Contracts\Mail` interfaces. A {@link MailableContract}
 * is a self-describing email that configures itself via `build()` and can `render()` itself; a
 * {@link Mailer} dispatches one through whatever transport backs it. Kept transport-agnostic so the
 * sender never cares which delivery mechanism is wired up.
 */

import type { Renderable } from './support'

/**
 * A self-describing email — the `Illuminate\Contracts\Mail\Mailable` equivalent. {@link
 * MailableContract.build} configures the message (recipients, subject, body) before it is sent;
 * {@link Renderable.render} produces its rendered form for previewing or inlining.
 */
export interface MailableContract extends Renderable {
  /** Configure the message before sending. The `build()` equivalent (invoked once by the mailer). */
  build(): void
}

/**
 * The mailer — the `Illuminate\Contracts\Mail\Mailer` equivalent and the `Mail` facade surface.
 * {@link Mailer.send} runs a mailable's lifecycle and dispatches it through the bound transport.
 */
export interface Mailer {
  /** Run a mailable's lifecycle and dispatch it. The `send()` equivalent. */
  send(mailable: MailableContract): Promise<void>
}

import { describe, expect, it } from 'vitest'

import { Mailable } from './mailable'
import { Content, Envelope } from './mailables'

describe('Mailable instance assertions', () => {
  describe('assertHasTo / assertHasCc / assertHasBcc', () => {
    it('passes when the recipient is present, matching by bare email', () => {
      const mailable = new Mailable()
        .to({ email: 'taylor@laravel.com', name: 'Taylor' })
        .cc('cc@app.com')
        .bcc('bcc@app.com')
      expect(() =>
        mailable
          .assertHasTo('taylor@laravel.com')
          .assertHasCc('cc@app.com')
          .assertHasBcc('bcc@app.com'),
      ).not.toThrow()
    })

    it('matches name and email when an Address with a name is expected', () => {
      const mailable = new Mailable().to({ email: 'taylor@laravel.com', name: 'Taylor' })
      expect(() =>
        mailable.assertHasTo({ email: 'taylor@laravel.com', name: 'Taylor' }),
      ).not.toThrow()
      expect(() =>
        mailable.assertHasTo({ email: 'taylor@laravel.com', name: 'Someone Else' }),
      ).toThrow(/Someone Else <taylor@laravel\.com>.*"to"/)
    })

    it('throws a descriptive error naming the class, field, and actual recipients', () => {
      class OrderShipped extends Mailable {}
      expect(() => new OrderShipped().to('a@b.com').assertHasTo('missing@b.com')).toThrow(
        'Expected mailable [OrderShipped] to have [missing@b.com] in "to", but its "to" recipients are: a@b.com.',
      )
      expect(() => new OrderShipped().assertHasCc('x@y.com')).toThrow(
        /"cc" recipients are: \(none\)/,
      )
    })

    it('runs the authoring lifecycle first, so hook recipients are visible', () => {
      class Hooked extends Mailable {
        override envelope(): Envelope {
          return new Envelope({ to: 'hook@app.com' })
        }
      }
      expect(() => new Hooked().assertHasTo('hook@app.com')).not.toThrow()
    })
  })

  describe('assertHasSubject', () => {
    it('passes on an exact match and throws with the actual subject otherwise', () => {
      const mailable = new Mailable().subject('Welcome')
      expect(() => mailable.assertHasSubject('Welcome')).not.toThrow()
      expect(() => mailable.assertHasSubject('Goodbye')).toThrow(
        'Expected mailable [Mailable] to have subject [Goodbye], but it has subject [Welcome].',
      )
    })

    it('reports a missing subject distinctly', () => {
      expect(() => new Mailable().assertHasSubject('Anything')).toThrow(/but it has no subject\./)
    })

    it('sees a subject set via the envelope hook through build()-less authoring', () => {
      class Hooked extends Mailable {
        override envelope(): Envelope {
          return new Envelope({ subject: 'Hooked Subject' })
        }
      }
      expect(() => new Hooked().assertHasSubject('Hooked Subject')).not.toThrow()
    })
  })

  describe('assertSeeInHtml / assertSeeInText', () => {
    it('passes when the body contains the needle', () => {
      const mailable = new Mailable().html('<p>Verify your email</p>').text('Verify your email')
      expect(() =>
        mailable.assertSeeInHtml('Verify your').assertSeeInText('Verify your email'),
      ).not.toThrow()
    })

    it('throws when the needle is missing or the body was never set', () => {
      expect(() => new Mailable().html('<p>Hi</p>').assertSeeInHtml('Bye')).toThrow(
        'Expected mailable [Mailable] HTML body to contain [Bye], but it does not.',
      )
      expect(() => new Mailable().assertSeeInHtml('anything')).toThrow(/HTML body to contain/)
      expect(() => new Mailable().assertSeeInText('anything')).toThrow(
        'Expected mailable [Mailable] text body to contain [anything], but it does not.',
      )
    })

    it('sees bodies produced by the content hook and by markdown', () => {
      class Hooked extends Mailable {
        override content(): Content {
          return new Content({ markdown: ['# Welcome aboard'] })
        }
      }
      const mailable = new Hooked()
      expect(() =>
        mailable.assertSeeInHtml('<h1>Welcome aboard</h1>').assertSeeInText('Welcome aboard'),
      ).not.toThrow()
    })
  })
})

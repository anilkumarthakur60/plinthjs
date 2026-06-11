/**
 * The notifiable contract — the Laravel `Illuminate\Notifications\Notifiable` trait equivalent. A
 * {@link Notifiable} is anything that can receive a notification: typically a User model, but also
 * an {@link AnonymousNotifiable} for "on-demand" routing to a raw address with no model behind it.
 *
 * Two responsibilities: {@link Notifiable.routeNotificationFor} resolves the per-channel delivery
 * target (an email address for `mail`, a phone number for `sms`, and so on), and
 * {@link Notifiable.getKey} returns the entity's primary key — used by the database channel to stamp
 * which recipient a stored notification belongs to.
 */

/**
 * `Notifiable` — a notification recipient, the `Illuminate\Notifications\Notifiable` equivalent.
 * Implemented by application models (a User) and by {@link AnonymousNotifiable} for on-demand sends.
 */
export interface Notifiable {
  /**
   * The delivery target for `channel` — the `routeNotificationFor($driver)` equivalent. Returns the
   * address the channel should deliver to (e.g. an email string for `mail`), or `undefined`/`null`
   * when this recipient has no route for that channel.
   *
   * @param channel The channel name being delivered on (e.g. `mail`, `database`).
   */
  routeNotificationFor(channel: string): unknown

  /**
   * The recipient's primary key — the Eloquent `getKey()` equivalent. Stamped onto database
   * notifications so a stored record can be tied back to who received it.
   */
  getKey(): string | number
}

/**
 * `AnonymousNotifiable` — the `Illuminate\Notifications\AnonymousNotifiable` equivalent. A
 * route-only recipient with no backing model: it carries a `{ channel: target }` map and resolves
 * {@link Notifiable.routeNotificationFor} straight out of it, so you can notify a raw address (e.g.
 * `{ mail: 'a@b.c' }`). Construct via {@link onDemand} for the Laravel `Notification::route(...)`
 * fluent feel.
 */
export class AnonymousNotifiable implements Notifiable {
  /** The synthetic key used for on-demand recipients; they have no real primary key. */
  static readonly KEY = 'anonymous'

  /** The `{ channel: target }` delivery map; private copy so later input mutation never leaks. */
  private readonly routes: Record<string, unknown>

  /**
   * @param routes A `{ channel: target }` map of delivery targets, e.g. `{ mail: 'a@b.c' }`.
   *               Optional, so routes can be added fluently via {@link AnonymousNotifiable.route}.
   */
  constructor(routes: Readonly<Record<string, unknown>> = {}) {
    this.routes = { ...routes }
  }

  /**
   * Add (or replace) the delivery target for one channel — the
   * `AnonymousNotifiable::route($channel, $route)` equivalent. Returns `this` so routes chain:
   * `new AnonymousNotifiable().route('mail', 'a@b.c').route('sms', '+1555…')`.
   *
   * @param channel The channel name to route.
   * @param target  The delivery target for that channel.
   */
  route(channel: string, target: unknown): this {
    this.routes[channel] = target
    return this
  }

  /**
   * The on-demand target for `channel`, read straight from the route map, or `undefined` when the
   * map carries no entry for it — the `AnonymousNotifiable::routeNotificationFor` equivalent.
   *
   * @param channel The channel name being delivered on.
   */
  routeNotificationFor(channel: string): unknown {
    return Object.hasOwn(this.routes, channel) ? this.routes[channel] : undefined
  }

  /** A fixed synthetic key — on-demand recipients have no real primary key. */
  getKey(): string | number {
    return AnonymousNotifiable.KEY
  }
}

/**
 * Build an {@link AnonymousNotifiable} for on-demand routing — the `Notification::route(...)` /
 * `Notification::routes(...)` entry point. Hand it a `{ channel: target }` map and notify a raw
 * address with no model, e.g. `sender.send(onDemand({ mail: 'a@b.c' }), new Welcome())`.
 *
 * @param routes A `{ channel: target }` map of delivery targets.
 */
export function onDemand(routes: Record<string, unknown>): AnonymousNotifiable {
  return new AnonymousNotifiable(routes)
}

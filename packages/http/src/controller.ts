/**
 * `Controller` — the optional convention base for `[Controller, method]` route actions (the Laravel
 * `Illuminate\Routing\Controller`). Controllers are plain classes resolved through the `@plinthjs/core`
 * container, so extending this is not required; it gives a shared, stable base for app-wide
 * controller helpers and a clear type. Route/group middleware is declared on the route, not here.
 */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- intentional extensible base for app controllers (the Laravel Controller marker), not a utility holder
export abstract class Controller {}

/**
 * The benchmark scenarios every server implements identically, so the comparison is fair:
 *
 * - `GET  /hello`         → `{"hello":"world"}` JSON — pure dispatch overhead.
 * - `GET  /r25/12345`     → one of 50 registered parametric routes (`/r0/:id` … `/r49/:id`),
 *                           echoing `{"route":"r25","id":"12345"}` — router scaling.
 * - `GET  /mw`            → a JSON route behind 5 pass-through middlewares — pipeline overhead.
 * - `POST /echo`          → echo a small JSON body back — body read + parse + serialize.
 */
export const PORTS = { plinth: 4001, fastify: 4002, express: 4003 } as const

export const ROUTE_COUNT = 50

export type ServerName = keyof typeof PORTS

/**
 * `@plinthjs/contracts` — the interface-only foundation, the `Illuminate\Contracts` equivalent. This
 * package is zero-runtime and dependency-free: it exports the structural interfaces and type aliases
 * other Plinth packages depend on to decouple from one another. The only runtime export is
 * {@link VERSION}.
 */

export type { Arrayable, Jsonable, Objectable, Renderable } from './support'
export type { HasErrorBag, HasHttpStatus } from './http'
export type { HashOptions, Hasher } from './hashing'
export type { Encrypter } from './encryption'
export type {
  Authenticatable,
  Credentials,
  Guard,
  Rememberable,
  StatefulGuard,
  UserProvider,
} from './auth'
export type { CacheRepository, CacheStore } from './cache'
export type { JobMiddleware, Queueable, QueueJob, ShouldQueue } from './queue'
export type { Mailer, MailableContract } from './mail'
export type { Disk } from './filesystem'
export type { Container, Identifier, Newable } from './container'
export type { Cast, CastEncrypter } from './casts'

/** The Plinth version this build of `contracts` ships with. */
export const VERSION = '0.1.0'

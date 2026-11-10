/**
 * `Hasher` — password hashing over `node:crypto`'s `scryptSync`.
 * The Laravel `Illuminate\Hashing\HashManager` / `Hash` facade equivalent.
 *
 * NOTE ON ALGORITHM: Laravel defaults to bcrypt and offers argon2i/argon2id. Both are native
 * dependencies in Node. To keep Plinth dependency-free, this port uses scrypt — a memory-hard
 * KDF built into `node:crypto`. It is a standardized, well-regarded password hash and an
 * acceptable substitute for the port. Hashes are self-describing
 * (`scrypt$<N>$<r>$<p>$<saltB64>$<hashB64>`) so parameters can be tuned and detected over time.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/** The algorithm tag stored in every hash, so the format can evolve without ambiguity. */
const ALGORITHM = 'scrypt'
/** Field separator inside a hash string. `$` never appears in base64url-free base64 we emit. */
const SEPARATOR = '$'
/** Random salt length, in bytes. */
const SALT_BYTES = 16
/** Derived key (hash) length, in bytes. */
const KEY_LENGTH = 64

/**
 * Tunable scrypt cost parameters. The Laravel hashing `options` (`rounds`/`memory`/`time`)
 * equivalent, expressed in scrypt's own terms.
 */
export interface HashOptions {
  /** CPU/memory cost parameter `N`; must be a power of two. Default `16384` (2^14). */
  cost?: number
  /** Block size `r`. Default `8`. */
  blockSize?: number
  /** Parallelization `p`. Default `1`. */
  parallelism?: number
}

/** The resolved scrypt parameters after defaults are applied. */
interface ResolvedOptions {
  cost: number
  blockSize: number
  parallelism: number
}

const DEFAULTS: ResolvedOptions = { cost: 16_384, blockSize: 8, parallelism: 1 }

/** scrypt's `maxmem` ceiling scales with `128 * N * r`; give it generous headroom. */
function maxmem(opts: ResolvedOptions): number {
  return 256 * opts.cost * opts.blockSize + 1024 * 1024
}

function resolve(options?: HashOptions): ResolvedOptions {
  return {
    cost: options?.cost ?? DEFAULTS.cost,
    blockSize: options?.blockSize ?? DEFAULTS.blockSize,
    parallelism: options?.parallelism ?? DEFAULTS.parallelism,
  }
}

/** The parsed components of a self-describing hash string. */
interface ParsedHash {
  algorithm: string
  options: ResolvedOptions
  salt: Buffer
  hash: Buffer
}

/** Thrown by {@link Hasher.info}-style parsing when a hash string is not in the expected format. */
export class InvalidHashError extends Error {
  override readonly name = 'InvalidHashError'

  constructor(message = 'The given hash is not a valid Plinth scrypt hash.') {
    super(message)
  }
}

/** Parse a `scrypt$N$r$p$salt$hash` string, or return `null` if it does not match. */
function parse(hash: string): ParsedHash | null {
  const parts = hash.split(SEPARATOR)
  if (parts.length !== 6) return null

  const [algorithm, nRaw, rRaw, pRaw, saltB64, hashB64] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ]
  if (algorithm !== ALGORITHM) return null

  const cost = Number(nRaw)
  const blockSize = Number(rRaw)
  const parallelism = Number(pRaw)
  if (!Number.isInteger(cost) || !Number.isInteger(blockSize) || !Number.isInteger(parallelism)) {
    return null
  }
  if (cost <= 0 || blockSize <= 0 || parallelism <= 0) return null

  return {
    algorithm,
    options: { cost, blockSize, parallelism },
    salt: Buffer.from(saltB64, 'base64'),
    hash: Buffer.from(hashB64, 'base64'),
  }
}

/**
 * Password hasher backed by scrypt. The Laravel `Hash` facade equivalent.
 */
export class Hasher {
  private readonly options: ResolvedOptions

  /** @param options Default cost parameters applied when {@link make} is called without overrides. */
  constructor(options?: HashOptions) {
    this.options = resolve(options)
  }

  /**
   * Hash a password with a fresh random 16-byte salt, returning a self-describing string of the
   * form `scrypt$<N>$<r>$<p>$<saltB64>$<hashB64>`. The Laravel `Hash::make()` equivalent.
   */
  make(password: string, options?: HashOptions): string {
    const opts = options ? resolve(options) : this.options
    const salt = randomBytes(SALT_BYTES)
    const derived = scryptSync(password, salt, KEY_LENGTH, {
      N: opts.cost,
      r: opts.blockSize,
      p: opts.parallelism,
      maxmem: maxmem(opts),
    })

    return [
      ALGORITHM,
      opts.cost,
      opts.blockSize,
      opts.parallelism,
      salt.toString('base64'),
      derived.toString('base64'),
    ].join(SEPARATOR)
  }

  /**
   * Verify a password against a hash in constant time. Returns `false` for a wrong password or a
   * malformed hash. The Laravel `Hash::check()` equivalent.
   */
  check(password: string, hash: string): boolean {
    const parsed = parse(hash)
    if (parsed === null || parsed.hash.length === 0) return false

    let computed: Buffer
    try {
      computed = scryptSync(password, parsed.salt, parsed.hash.length, {
        N: parsed.options.cost,
        r: parsed.options.blockSize,
        p: parsed.options.parallelism,
        maxmem: maxmem(parsed.options),
      })
    } catch {
      return false
    }

    if (computed.length !== parsed.hash.length) return false
    return timingSafeEqual(computed, parsed.hash)
  }

  /**
   * Determine whether a hash should be re-computed because its cost parameters differ from the
   * given (or default) options. The Laravel `Hash::needsRehash()` equivalent.
   */
  needsRehash(hash: string, options?: HashOptions): boolean {
    const parsed = parse(hash)
    if (parsed === null) return true

    const target = options ? resolve(options) : this.options
    return (
      parsed.options.cost !== target.cost ||
      parsed.options.blockSize !== target.blockSize ||
      parsed.options.parallelism !== target.parallelism
    )
  }

  /**
   * Extract the algorithm and cost parameters from a hash, or `null` if it is not a valid Plinth
   * scrypt hash. The Laravel `Hash::info()` equivalent.
   */
  info(hash: string): { algorithm: string; options: HashOptions } | null {
    const parsed = parse(hash)
    if (parsed === null) return null
    return { algorithm: parsed.algorithm, options: { ...parsed.options } }
  }

  /**
   * Determine whether a value is already a Plinth scrypt hash — i.e. it parses as the
   * self-describing `scrypt$N$r$p$salt$hash` format with a non-empty salt and digest. The Laravel
   * `Hash::isHashed()` equivalent.
   */
  isHashed(value: string): boolean {
    const parsed = parse(value)
    return parsed !== null && parsed.salt.length > 0 && parsed.hash.length > 0
  }

  /**
   * Verify that the given (or default) cost parameters are sane — `cost` a power of two greater
   * than one, `blockSize`/`parallelism` positive integers — and that a test hash actually
   * round-trips under them. The Laravel `Hash::verifyConfiguration()` equivalent.
   */
  verifyConfiguration(options?: HashOptions): boolean {
    const opts = options ? resolve(options) : this.options
    if (!isPowerOfTwo(opts.cost) || opts.cost < 2) return false
    if (!Number.isInteger(opts.blockSize) || opts.blockSize < 1) return false
    if (!Number.isInteger(opts.parallelism) || opts.parallelism < 1) return false

    try {
      const probe = 'plinth-verify-configuration'
      return this.check(probe, this.make(probe, opts))
    } catch {
      return false
    }
  }
}

/** True when `value` is a positive-integer power of two (1, 2, 4, …). */
function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && Number.isInteger(Math.log2(value))
}

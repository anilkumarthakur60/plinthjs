/**
 * Attribute casting — the `Illuminate\Database\Eloquent\Concerns\HasAttributes` cast machinery.
 *
 * A model's `static casts` maps attribute names to a {@link CastType}. On read (`getAttribute`)
 * the stored DB-shaped value is run through {@link castGet}; on write (`setAttribute`) the inbound
 * value is run through {@link castSet} so the model always stores the DB-shaped value (the Laravel
 * `$casts` round-trip). A model with **no** declared casts never touches this module, so raw
 * attribute values pass through untouched.
 */

import type { Model } from './model'

/** A custom cast object (the Laravel `CastsAttributes` interface). */
export interface Cast {
  /** Transform the DB-shaped value into its in-memory representation. */
  get(value: unknown, model: Model): unknown
  /** Transform an in-memory value back into its DB-shaped representation. */
  set(value: unknown, model: Model): unknown
}

/** The built-in cast names, or a custom {@link Cast} object (the Laravel `$casts` value set). */
export type CastType =
  | 'int'
  | 'integer'
  | 'float'
  | 'real'
  | 'boolean'
  | 'bool'
  | 'string'
  | 'json'
  | 'array'
  | 'object'
  | 'date'
  | 'datetime'
  | Cast

/** Whether a {@link CastType} is a custom {@link Cast} object rather than a built-in name. */
function isCastObject(cast: CastType): cast is Cast {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive runtime guard: castGet/castSet are public, a JS caller may pass null (typeof null === 'object')
  return typeof cast === 'object' && cast !== null
}

/**
 * Apply the read side of a cast (the Laravel `castAttribute` equivalent). `null`/`undefined` pass
 * through untouched for every built-in cast, mirroring Eloquent.
 */
export function castGet(cast: CastType, value: unknown, model: Model): unknown {
  if (isCastObject(cast)) return cast.get(value, model)
  if (value === null || value === undefined) return value

  switch (cast) {
    case 'int':
    case 'integer': {
      return typeof value === 'bigint' ? value : Math.trunc(Number(value))
    }
    case 'float':
    case 'real': {
      return Number(value)
    }
    case 'boolean':
    case 'bool': {
      return coerceBoolean(value)
    }
    case 'string': {
      // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Laravel `(string)` cast: coerce any value verbatim
      return String(value)
    }
    case 'json':
    case 'array':
    case 'object': {
      return parseJson(value)
    }
    case 'date':
    case 'datetime': {
      return toDate(value)
    }
  }
}

/**
 * Apply the write side of a cast (the Laravel `setAttribute` serialisation). The result is what
 * the model stores and what is later sent to the database, so JSON casts serialise to a string and
 * dates serialise to an ISO-8601 string.
 */
export function castSet(cast: CastType, value: unknown, model: Model): unknown {
  if (isCastObject(cast)) return cast.set(value, model)
  if (value === null || value === undefined) return value

  switch (cast) {
    case 'int':
    case 'integer': {
      return typeof value === 'bigint' ? value : Math.trunc(Number(value))
    }
    case 'float':
    case 'real': {
      return Number(value)
    }
    case 'boolean':
    case 'bool': {
      return coerceBoolean(value) ? 1 : 0
    }
    case 'string': {
      // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Laravel `(string)` cast: coerce any value verbatim
      return String(value)
    }
    case 'json':
    case 'array':
    case 'object': {
      return typeof value === 'string' ? value : JSON.stringify(value)
    }
    case 'date':
    case 'datetime': {
      // eslint-disable-next-line @typescript-eslint/no-base-to-string -- date cast set-side fallback: stringify a non-Date value verbatim
      return value instanceof Date ? value.toISOString() : String(value)
    }
  }
}

/** SQLite stores booleans as 0/1; coerce those plus the usual truthy/string forms. */
function coerceBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number' || typeof value === 'bigint') return Number(value) !== 0
  if (typeof value === 'string') return value !== '' && value !== '0' && value !== 'false'
  return Boolean(value)
}

/** Parse a JSON string into a value; pass through non-string values (already decoded). */
function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** Coerce a stored value (ISO string, epoch millis, or `Date`) into a `Date`. */
function toDate(value: unknown): Date {
  if (value instanceof Date) return value
  if (typeof value === 'number' || typeof value === 'bigint') return new Date(Number(value))
  return new Date(String(value))
}

/**
 * A custom cast restricting a column to a fixed set of backing values (the Laravel backed-enum
 * cast). `get` returns the stored value when it is a member (else `null`, like `tryFrom`); `set`
 * stores a member and throws on anything else, catching bad writes early. Pass a string enum as
 * `enumCast(Object.values(MyEnum))`.
 */
export function enumCast(values: readonly (string | number)[]): Cast {
  const allowed = new Set<unknown>(values)
  return {
    get(value) {
      if (value === null || value === undefined) return null
      return allowed.has(value) ? value : null
    },
    set(value) {
      if (value === null || value === undefined) return null
      if (!allowed.has(value)) {
        throw new Error(
          `Invalid enum value [${describeValue(value)}]; expected one of: ${values.join(', ')}.`,
        )
      }
      return value
    },
  }
}

/** The minimal encrypt/decrypt surface {@link encryptedCast} needs (an `@plinthjs/encryption` `Encrypter`). */
export interface CastEncrypter {
  encrypt(value: unknown): string
  decrypt(payload: string): unknown
}

/**
 * A custom cast that transparently encrypts a column at rest (the Laravel `encrypted` cast): `set`
 * encrypts the in-memory value to ciphertext, `get` decrypts it back. `null` passes through.
 */
export function encryptedCast(encrypter: CastEncrypter): Cast {
  return {
    get(value) {
      if (value === null || value === undefined) return null
      return typeof value === 'string' ? encrypter.decrypt(value) : value
    },
    set(value) {
      if (value === null || value === undefined) return null
      return encrypter.encrypt(value)
    },
  }
}

/** A short, base-to-string-safe description of a value for cast error messages. */
function describeValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return value.toString()
  }
  return typeof value
}

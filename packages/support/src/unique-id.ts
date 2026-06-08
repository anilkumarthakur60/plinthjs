/**
 * Unique identifier generators — the Laravel `Str::uuid()` / `Str::orderedUuid()` / `Str::ulid()`
 * equivalents, built on `node:crypto` (no external dependencies).
 *
 * {@link uuid} is a random RFC 4122 v4 UUID. {@link uuid7} (aliased {@link orderedUuid}) is a
 * time-ordered RFC 9562 v7 UUID — lexically sortable by creation time and monotonic within the
 * process even for calls landing in the same millisecond. {@link ulid} is a Crockford-Base32 ULID
 * with the same monotonic guarantee. {@link isUuid} / {@link isUlid} validate the respective formats.
 */

import { randomFillSync, randomUUID } from 'node:crypto'

/** Crockford's Base32 alphabet (excludes I, L, O, U), used for ULID encoding. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A random RFC 4122 version 4 UUID. */
export function uuid(): string {
  return randomUUID()
}

// --- time-ordered UUID v7 -------------------------------------------------------------------------

/** Reusable 16-byte scratch buffer for v7 generation; never handed out (only its hex copy is). */
const v7Buffer = new Uint8Array(16)
let lastV7Ms = -1

/** Write a 48-bit big-endian millisecond timestamp into bytes 0–5 of `buf`. */
function writeTime48(buf: Uint8Array, ms: number): void {
  buf[0] = Math.floor(ms / 2 ** 40) & 0xff
  buf[1] = Math.floor(ms / 2 ** 32) & 0xff
  buf[2] = Math.floor(ms / 2 ** 24) & 0xff
  buf[3] = (ms >>> 16) & 0xff
  buf[4] = (ms >>> 8) & 0xff
  buf[5] = ms & 0xff
}

/** Stamp the version nibble (7) and the variant bits (10) without disturbing the random payload. */
function stampVersionVariant(buf: Uint8Array): void {
  buf[6] = (buf[6]! & 0x0f) | 0x70
  buf[8] = (buf[8]! & 0x3f) | 0x80
}

/** Increment bytes `[from..end]` of `buf` as a big-endian counter; returns false on full overflow. */
function incrementRange(buf: Uint8Array, from: number): boolean {
  for (let i = buf.length - 1; i >= from; i--) {
    if (buf[i]! < 0xff) {
      buf[i]! += 1
      return true
    }
    buf[i] = 0
  }
  return false
}

/** Format a 16-byte buffer as a canonical 8-4-4-4-12 lowercase-hex UUID string. */
function formatUuid(buf: Uint8Array): string {
  let hex = ''
  for (const b of buf) hex += b.toString(16).padStart(2, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * A time-ordered RFC 9562 version 7 UUID. Successive calls are strictly increasing — within a single
 * millisecond the 56-bit tail counter is incremented rather than re-randomized, so the output stays
 * monotonic (and therefore lexically sortable) under bursts.
 */
export function uuid7(): string {
  const now = Date.now()
  if (now > lastV7Ms) {
    lastV7Ms = now
    randomFillSync(v7Buffer)
    writeTime48(v7Buffer, now)
    stampVersionVariant(v7Buffer)
  } else if (!incrementRange(v7Buffer, 9)) {
    // exhausted the 56-bit same-millisecond counter — advance virtual time and re-seed the tail
    lastV7Ms += 1
    writeTime48(v7Buffer, lastV7Ms)
    randomFillSync(v7Buffer.subarray(6))
    stampVersionVariant(v7Buffer)
  }
  return formatUuid(v7Buffer)
}

/** Alias of {@link uuid7} — a time-ordered, lexically sortable UUID (Laravel's `Str::orderedUuid`). */
export function orderedUuid(): string {
  return uuid7()
}

// --- ULID -----------------------------------------------------------------------------------------

/** Reusable 10-byte randomness buffer for ULID generation. */
const ulidRandom = new Uint8Array(10)
let lastUlidMs = -1

/** Encode a 48-bit millisecond timestamp as the 10-character Crockford-Base32 ULID time component. */
function encodeUlidTime(ms: number): string {
  let out = ''
  let t = ms
  for (let i = 0; i < 10; i++) {
    out = CROCKFORD[t % 32]! + out
    t = Math.floor(t / 32)
  }
  return out
}

/** Encode 10 random bytes (80 bits) as the 16-character Crockford-Base32 ULID randomness component. */
function encodeUlidRandom(bytes: Uint8Array): string {
  let bits = 0n
  for (const b of bytes) bits = (bits << 8n) | BigInt(b)
  let out = ''
  for (let i = 0; i < 16; i++) {
    out = CROCKFORD[Number(bits & 31n)]! + out
    bits >>= 5n
  }
  return out
}

/**
 * A Crockford-Base32 ULID: a 48-bit timestamp followed by 80 bits of randomness, monotonic within
 * the process (same-millisecond calls increment the randomness rather than re-rolling it).
 */
export function ulid(): string {
  const now = Date.now()
  if (now > lastUlidMs) {
    lastUlidMs = now
    randomFillSync(ulidRandom)
  } else if (!incrementRange(ulidRandom, 0)) {
    lastUlidMs += 1
    randomFillSync(ulidRandom)
  }
  return encodeUlidTime(lastUlidMs) + encodeUlidRandom(ulidRandom)
}

// --- validation -----------------------------------------------------------------------------------

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ULID_PATTERN = /^[0-7][0-9abcdefghjkmnpqrstvwxyz]{25}$/i

/** True when `value` is a string in canonical UUID form (any version, case-insensitive). */
export function isUuid(value: unknown): boolean {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

/** True when `value` is a string in canonical 26-character Crockford-Base32 ULID form. */
export function isUlid(value: unknown): boolean {
  return typeof value === 'string' && ULID_PATTERN.test(value)
}

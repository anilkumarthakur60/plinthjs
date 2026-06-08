import { describe, expect, it } from 'vitest'

import { encodeCommand, RedisError, RespParser, toText } from './resp'

import type { RedisReply } from './resp'

/** Feed a whole buffer to a fresh parser and return the replies it yields. */
function parseAll(bytes: Buffer): (RedisReply | RedisError)[] {
  return new RespParser().feed(bytes)
}

/** Feed a single buffer and assert it yields exactly one reply, returning it. */
function parseOne(bytes: Buffer): RedisReply | RedisError {
  const replies = parseAll(bytes)
  expect(replies).toHaveLength(1)
  return replies[0]!
}

describe('encodeCommand', () => {
  it('encodes a command as a RESP array of bulk strings (exact bytes)', () => {
    const encoded = encodeCommand(['SET', 'k', 'v'])
    expect(encoded.toString('utf8')).toBe('*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$1\r\nv\r\n')
    expect(encoded).toBeInstanceOf(Buffer)
  })

  it('stringifies numeric arguments by their decimal text length', () => {
    const encoded = encodeCommand(['EXPIRE', 'k', 120])
    expect(encoded.toString('utf8')).toBe('*3\r\n$6\r\nEXPIRE\r\n$1\r\nk\r\n$3\r\n120\r\n')
    // The "$3" length reflects the 3 characters of "120", not the number.
    expect(encoded.toString('utf8')).toContain('$3\r\n120\r\n')
  })

  it('writes Buffer arguments verbatim, preserving binary-safe bytes', () => {
    const binary = Buffer.from([0x00, 0xff, 0x0d, 0x0a])
    const encoded = encodeCommand(['SET', 'k', binary])
    // Length prefix is the byte length (4); the raw bytes survive untouched.
    expect(encoded.includes(Buffer.from('$4\r\n', 'utf8'))).toBe(true)
    expect(encoded.includes(binary)).toBe(true)
  })

  it('encodes the array header with the argument count', () => {
    expect(encodeCommand(['PING']).toString('utf8')).toBe('*1\r\n$4\r\nPING\r\n')
    expect(encodeCommand(['GET', 'a']).toString('utf8').startsWith('*2\r\n')).toBe(true)
  })
})

describe('RespParser reply types', () => {
  it('parses a simple string (+OK)', () => {
    const reply = parseOne(Buffer.from('+OK\r\n', 'utf8'))
    expect(reply).toBe('OK')
    expect(typeof reply).toBe('string')
  })

  it('parses an error (-ERR) into a RedisError carrying the message and prefix', () => {
    const reply = parseOne(Buffer.from('-ERR unknown command\r\n', 'utf8'))
    expect(reply).toBeInstanceOf(RedisError)
    const error = reply as RedisError
    expect(error.message).toBe('ERR unknown command')
    expect(error.prefix).toBe('ERR')
  })

  it('exposes the WRONGTYPE prefix on typed errors', () => {
    const reply = parseOne(Buffer.from('-WRONGTYPE Operation against a key\r\n', 'utf8'))
    expect((reply as RedisError).prefix).toBe('WRONGTYPE')
    expect((reply as RedisError).name).toBe('RedisError')
  })

  it('parses an integer (:5)', () => {
    const reply = parseOne(Buffer.from(':5\r\n', 'utf8'))
    expect(reply).toBe(5)
    expect(typeof reply).toBe('number')
  })

  it('parses a negative integer', () => {
    expect(parseOne(Buffer.from(':-2\r\n', 'utf8'))).toBe(-2)
    expect(parseOne(Buffer.from(':0\r\n', 'utf8'))).toBe(0)
  })

  it('parses a bulk string of declared length', () => {
    const reply = parseOne(Buffer.from('$3\r\nfoo\r\n', 'utf8'))
    expect(reply).toBe('foo')
    expect(typeof reply).toBe('string')
  })

  it('parses an empty bulk string ($0)', () => {
    expect(parseOne(Buffer.from('$0\r\n\r\n', 'utf8'))).toBe('')
  })

  it('preserves a bulk string that itself contains CRLF bytes', () => {
    const reply = parseOne(Buffer.from('$4\r\na\r\nb\r\n', 'utf8'))
    expect(reply).toBe('a\r\nb')
    expect((reply as string).length).toBe(4)
  })

  it('parses a null bulk string ($-1) as null', () => {
    const reply = parseOne(Buffer.from('$-1\r\n', 'utf8'))
    expect(reply).toBeNull()
  })

  it('parses an array (*2 of bulk strings)', () => {
    const reply = parseOne(Buffer.from('*2\r\n$3\r\nfoo\r\n$3\r\nbar\r\n', 'utf8'))
    expect(reply).toStrictEqual(['foo', 'bar'])
    expect(Array.isArray(reply)).toBe(true)
  })

  it('parses an empty array (*0) and a null array (*-1)', () => {
    expect(parseOne(Buffer.from('*0\r\n', 'utf8'))).toStrictEqual([])
    expect(parseOne(Buffer.from('*-1\r\n', 'utf8'))).toBeNull()
  })

  it('parses a mixed array of integers and bulk strings', () => {
    const reply = parseOne(Buffer.from('*2\r\n:1\r\n$2\r\nhi\r\n', 'utf8'))
    expect(reply).toStrictEqual([1, 'hi'])
  })

  it('parses a nested array (array of arrays)', () => {
    const frame = '*2\r\n*2\r\n:1\r\n:2\r\n*1\r\n$1\r\nx\r\n'
    const reply = parseOne(Buffer.from(frame, 'utf8'))
    expect(reply).toStrictEqual([[1, 2], ['x']])
    expect((reply as RedisReply[])[0]).toStrictEqual([1, 2])
  })
})

describe('RespParser RESP3 extras', () => {
  it('parses a RESP3 boolean (#t / #f)', () => {
    expect(parseOne(Buffer.from('#t\r\n', 'utf8'))).toBe(true)
    expect(parseOne(Buffer.from('#f\r\n', 'utf8'))).toBe(false)
  })

  it('parses a RESP3 null (_)', () => {
    expect(parseOne(Buffer.from('_\r\n', 'utf8'))).toBeNull()
  })

  it('parses a RESP3 double (,3.14) and its infinities', () => {
    expect(parseOne(Buffer.from(',3.14\r\n', 'utf8'))).toBeCloseTo(3.14)
    expect(parseOne(Buffer.from(',inf\r\n', 'utf8'))).toBe(Number.POSITIVE_INFINITY)
  })

  it('parses a RESP3 map (%) into a record', () => {
    const frame = '%2\r\n$1\r\na\r\n:1\r\n$1\r\nb\r\n:2\r\n'
    const reply = parseOne(Buffer.from(frame, 'utf8'))
    expect(reply).toStrictEqual({ a: 1, b: 2 })
  })
})

describe('RespParser incremental framing', () => {
  it('parses a reply split across two chunks exactly once, when both have arrived', () => {
    const parser = new RespParser()
    const first = parser.feed(Buffer.from('$3\r\nfo', 'utf8'))
    // The frame is incomplete after the first chunk: no reply yet, bytes buffered.
    expect(first).toStrictEqual([])
    expect(parser.pending).toBeGreaterThan(0)

    const second = parser.feed(Buffer.from('o\r\n', 'utf8'))
    expect(second).toStrictEqual(['foo'])
    expect(parser.pending).toBe(0)
  })

  it('handles a split right at the type byte / length boundary', () => {
    const parser = new RespParser()
    expect(parser.feed(Buffer.from('*2\r\n$3\r\nfoo\r\n', 'utf8'))).toStrictEqual([])
    expect(parser.feed(Buffer.from('$3\r\nbar\r\n', 'utf8'))).toStrictEqual([['foo', 'bar']])
  })

  it('retains leftover bytes after one reply for the next reply', () => {
    const parser = new RespParser()
    // A complete +OK followed by the start of a second frame.
    const replies = parser.feed(Buffer.from('+OK\r\n:4', 'utf8'))
    expect(replies).toStrictEqual(['OK'])
    // The ":4" tail is buffered and completes on the next chunk.
    expect(parser.pending).toBe(2)
    expect(parser.feed(Buffer.from('2\r\n', 'utf8'))).toStrictEqual([42])
  })

  it('returns multiple complete replies from a single chunk', () => {
    const replies = parseAll(Buffer.from('+OK\r\n:1\r\n$2\r\nhi\r\n', 'utf8'))
    expect(replies).toStrictEqual(['OK', 1, 'hi'])
    expect(replies).toHaveLength(3)
  })

  it('reset() discards a buffered partial frame', () => {
    const parser = new RespParser()
    parser.feed(Buffer.from('$3\r\nfo', 'utf8'))
    expect(parser.pending).toBeGreaterThan(0)
    parser.reset()
    expect(parser.pending).toBe(0)
  })
})

describe('RedisError', () => {
  it('derives a null prefix from an empty message', () => {
    expect(new RedisError('').prefix).toBeNull()
    expect(new RedisError('').message).toBe('')
  })

  it('is an instanceof Error with name RedisError', () => {
    const error = new RedisError('NOSCRIPT No matching script')
    expect(error).toBeInstanceOf(Error)
    expect(error.prefix).toBe('NOSCRIPT')
  })
})

describe('toText', () => {
  it('passes strings through and coerces scalars', () => {
    expect(toText('hi')).toBe('hi')
    expect(toText(7)).toBe('7')
    expect(toText(true)).toBe('true')
  })

  it('maps null to the empty string and JSON-encodes aggregates', () => {
    expect(toText(null)).toBe('')
    expect(toText([1, 2])).toBe('[1,2]')
  })
})

import { describe, expect, it } from 'vitest'

import { parseInput, parseSignature } from './signature'

describe('parseSignature - command name', () => {
  it('extracts the name preceding the first token', () => {
    expect(parseSignature('mail:send {user}').name).toBe('mail:send')
  })

  it('extracts a bare name with no tokens', () => {
    const parsed = parseSignature('migrate')
    expect(parsed.name).toBe('migrate')
    expect(parsed.arguments).toEqual([])
    expect(parsed.options).toEqual([])
  })

  it('trims whitespace around the name', () => {
    expect(parseSignature('  cache:clear  ').name).toBe('cache:clear')
  })

  it('throws when the signature has no command name', () => {
    expect(() => parseSignature('{user}')).toThrow(/missing a command name/)
  })
})

describe('parseSignature - argument tokens', () => {
  it('parses a required argument', () => {
    const [arg] = parseSignature('cmd {user}').arguments
    expect(arg).toEqual({ name: 'user', required: true, isArray: false, default: undefined })
  })

  it('parses an optional argument {arg?}', () => {
    const [arg] = parseSignature('cmd {user?}').arguments
    expect(arg).toEqual({ name: 'user', required: false, isArray: false, default: undefined })
  })

  it('parses an argument with a default {arg=default}', () => {
    const [arg] = parseSignature('cmd {user=guest}').arguments
    expect(arg).toEqual({ name: 'user', required: false, isArray: false, default: 'guest' })
  })

  it('parses a default that itself contains an equals sign', () => {
    const [arg] = parseSignature('cmd {dsn=key=value}').arguments
    expect(arg?.default).toBe('key=value')
  })

  it('parses a variadic argument {arg*}', () => {
    const [arg] = parseSignature('cmd {names*}').arguments
    expect(arg).toEqual({ name: 'names', required: false, isArray: true, default: [] })
  })

  it('preserves multiple arguments in declaration order', () => {
    const parsed = parseSignature('cmd {a} {b?} {c=z}')
    expect(parsed.arguments.map((a) => a.name)).toEqual(['a', 'b', 'c'])
  })

  it('throws when a variadic argument is not the last argument', () => {
    expect(() => parseSignature('cmd {names*} {trailing}')).toThrow(/must be the last argument/)
  })

  it('strips an inline " : description" suffix', () => {
    const [arg] = parseSignature('cmd {user : The user id}').arguments
    expect(arg?.name).toBe('user')
    expect(arg?.required).toBe(true)
  })
})

describe('parseSignature - option tokens', () => {
  it('parses a boolean flag {--flag}', () => {
    const [opt] = parseSignature('cmd {--queue}').options
    expect(opt).toEqual({ name: 'queue', takesValue: false, isBoolean: true, default: false })
  })

  it('parses a value option with no default {--name=}', () => {
    const [opt] = parseSignature('cmd {--id=}').options
    expect(opt).toEqual({ name: 'id', takesValue: true, isBoolean: false, default: undefined })
  })

  it('parses a value option with a default {--name=default}', () => {
    const [opt] = parseSignature('cmd {--times=1}').options
    expect(opt).toEqual({ name: 'times', takesValue: true, isBoolean: false, default: '1' })
  })

  it('strips an inline description from an option', () => {
    const [opt] = parseSignature('cmd {--queue : Push onto the queue}').options
    expect(opt?.name).toBe('queue')
    expect(opt?.isBoolean).toBe(true)
  })

  it('preserves multiple options in declaration order', () => {
    const parsed = parseSignature('cmd {--a} {--b=} {--c=3}')
    expect(parsed.options.map((o) => o.name)).toEqual(['a', 'b', 'c'])
  })
})

describe('parseSignature - the full example signature', () => {
  it('splits name, arguments, and options', () => {
    const parsed = parseSignature('mail:send {user} {--queue} {--id=} {--times=1} {extra*}')
    expect(parsed.name).toBe('mail:send')
    expect(parsed.arguments.map((a) => a.name)).toEqual(['user', 'extra'])
    expect(parsed.options.map((o) => o.name)).toEqual(['queue', 'id', 'times'])
    expect(parsed.arguments[0]?.required).toBe(true)
    expect(parsed.arguments[1]?.isArray).toBe(true)
  })
})

describe('parseInput - argument binding', () => {
  it('binds a required argument by position', () => {
    const parsed = parseSignature('cmd {user}')
    const input = parseInput(['taylor'], parsed)
    expect(input.arguments).toEqual({ user: 'taylor' })
  })

  it('binds positional arguments in order', () => {
    const parsed = parseSignature('cmd {a} {b}')
    const input = parseInput(['one', 'two'], parsed)
    expect(input.arguments).toEqual({ a: 'one', b: 'two' })
  })

  it('applies an argument default when omitted', () => {
    const parsed = parseSignature('cmd {user=guest}')
    expect(parseInput([], parsed).arguments).toEqual({ user: 'guest' })
  })

  it('omits an optional argument that has no default', () => {
    const parsed = parseSignature('cmd {user?}')
    expect(parseInput([], parsed).arguments).toEqual({})
  })

  it('collects the remaining tokens into a variadic argument', () => {
    const parsed = parseSignature('cmd {first} {rest*}')
    const input = parseInput(['a', 'b', 'c'], parsed)
    expect(input.arguments).toEqual({ first: 'a', rest: ['b', 'c'] })
  })

  it('binds an empty array for a variadic argument with no remaining tokens', () => {
    const parsed = parseSignature('cmd {rest*}')
    expect(parseInput([], parsed).arguments).toEqual({ rest: [] })
  })

  it('throws when a required argument is missing', () => {
    const parsed = parseSignature('cmd {user}')
    expect(() => parseInput([], parsed)).toThrow(/missing: "user"/)
  })

  it('names the first missing required argument', () => {
    const parsed = parseSignature('cmd {a} {b}')
    expect(() => parseInput(['only'], parsed)).toThrow(/missing: "b"/)
  })
})

describe('parseInput - option binding', () => {
  it('sets a present boolean flag to true', () => {
    const parsed = parseSignature('cmd {--queue}')
    expect(parseInput(['--queue'], parsed).options).toEqual({ queue: true })
  })

  it('defaults an absent boolean flag to false', () => {
    const parsed = parseSignature('cmd {--queue}')
    expect(parseInput([], parsed).options).toEqual({ queue: false })
  })

  it('binds a value option in --name=value form', () => {
    const parsed = parseSignature('cmd {--id=}')
    expect(parseInput(['--id=42'], parsed).options).toEqual({ id: '42' })
  })

  it('binds a value option in --name value form', () => {
    const parsed = parseSignature('cmd {--id=}')
    expect(parseInput(['--id', '42'], parsed).options).toEqual({ id: '42' })
  })

  it('applies a value option default when omitted', () => {
    const parsed = parseSignature('cmd {--times=1}')
    expect(parseInput([], parsed).options).toEqual({ times: '1' })
  })

  it('overrides a value option default when supplied', () => {
    const parsed = parseSignature('cmd {--times=1}')
    expect(parseInput(['--times=5'], parsed).options).toEqual({ times: '5' })
  })

  it('leaves a value option with no default undefined when omitted', () => {
    const parsed = parseSignature('cmd {--id=}')
    expect(parseInput([], parsed).options['id']).toBeUndefined()
  })

  it('binds a --name=value with an empty value to the empty string', () => {
    const parsed = parseSignature('cmd {--id=}')
    expect(parseInput(['--id='], parsed).options).toEqual({ id: '' })
  })

  it('throws when a flag is given a value', () => {
    const parsed = parseSignature('cmd {--queue}')
    expect(() => parseInput(['--queue=yes'], parsed)).toThrow(/is a flag/)
  })

  it('throws when an unknown option is supplied', () => {
    const parsed = parseSignature('cmd {--queue}')
    expect(() => parseInput(['--unknown'], parsed)).toThrow(/does not exist/)
  })

  it('throws when a value option is missing its value at the end', () => {
    const parsed = parseSignature('cmd {--id=}')
    expect(() => parseInput(['--id'], parsed)).toThrow(/requires a value/)
  })

  it('throws when a value option is followed by another option instead of a value', () => {
    const parsed = parseSignature('cmd {--id=} {--queue}')
    expect(() => parseInput(['--id', '--queue'], parsed)).toThrow(/requires a value/)
  })
})

describe('parseInput - mixed arguments and options', () => {
  it('binds options interleaved with positionals', () => {
    const parsed = parseSignature('mail:send {user} {--queue} {--times=1}')
    const input = parseInput(['--queue', 'taylor', '--times=3'], parsed)
    expect(input.arguments).toEqual({ user: 'taylor' })
    expect(input.options).toEqual({ queue: true, times: '3' })
  })

  it('does not treat an option value as a positional argument', () => {
    const parsed = parseSignature('cmd {file} {--out=}')
    const input = parseInput(['--out', 'dist', 'src.ts'], parsed)
    expect(input.arguments).toEqual({ file: 'src.ts' })
    expect(input.options).toEqual({ out: 'dist' })
  })
})

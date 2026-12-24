/**
 * Signature parsing. A command's `signature`
 * string (e.g. `'mail send {user} {--queue} {--id=} {--times=1} {extra*}'`) is split into the
 * command name plus typed argument and option definitions, then bound to an argv token list at
 * dispatch time.
 *
 * Supported argument tokens inside `{ ... }`:
 *   - `{arg}`          a required positional argument
 *   - `{arg?}`         an optional positional argument
 *   - `{arg=default}`  an optional positional argument with a default
 *   - `{arg*}`         a variadic positional argument collecting the remaining tokens (an array)
 *
 * Supported option tokens (prefixed `--`):
 *   - `{--flag}`         a boolean flag (present/absent)
 *   - `{--name=}`        an option that takes a value (no default)
 *   - `{--name=default}` an option that takes a value with a default
 *
 * Any token may end with ` : some text`, which `--help` shows: `{--force : Overwrite the file}`.
 */

/** A parsed positional argument definition. */
export interface ArgumentDefinition {
  /** The argument name as referenced in `handle()`. */
  name: string
  /** Whether the argument must be supplied (false when optional, defaulted, or variadic). */
  required: boolean
  /** Whether the argument collects the remaining tokens into an array (`{arg*}`). */
  isArray: boolean
  /** The text after ` : ` in the signature, shown by `--help`. */
  description?: string
  /** The default value used when the argument is omitted, or `undefined` when there is none. */
  default: string | string[] | undefined
}

/** A parsed option definition. */
export interface OptionDefinition {
  /** The option name (without the leading `--`). */
  name: string
  /** Whether the option consumes a value (`{--name=}`); `false` for a boolean flag (`{--flag}`). */
  takesValue: boolean
  /** Whether the option is a boolean flag - the inverse of {@link OptionDefinition.takesValue}. */
  isBoolean: boolean
  /** The text after ` : ` in the signature, shown by `--help`. */
  description?: string
  /** The default value when the option is omitted: `false` for flags, or the configured string. */
  default: string | boolean | undefined
}

/** A fully parsed signature - the command name plus its argument and option definitions. */
export interface ParsedSignature {
  /** The command name (the part before the first `{` token), e.g. `mail send`. */
  name: string
  /** The positional argument definitions, in declaration order. */
  arguments: ArgumentDefinition[]
  /** The option definitions, in declaration order. */
  options: OptionDefinition[]
}

/** Matches each `{ ... }` token in a signature string. */
const TOKEN_PATTERN = /\{\s*(.*?)\s*\}/g

/**
 * Parse a command signature string into its name plus typed argument/option definitions.
 *
 * @throws if a variadic argument is not the last argument, or a token is malformed.
 */
export function parseSignature(signature: string): ParsedSignature {
  const name = extractName(signature)
  const args: ArgumentDefinition[] = []
  const options: OptionDefinition[] = []

  for (const raw of extractTokens(signature)) {
    if (raw.startsWith('--')) {
      options.push({ ...parseOptionToken(raw.slice(2)), ...describe(raw) })
    } else {
      args.push({ ...parseArgumentToken(raw), ...describe(raw) })
    }
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg.isArray && i !== args.length - 1) {
      throw new Error(
        `Variadic argument [${arg.name}] must be the last argument in signature [${signature}].`,
      )
    }
  }

  return { name, arguments: args, options }
}

/** Pull the command name - everything up to the first `{` token - off the front of a signature. */
function extractName(signature: string): string {
  const brace = signature.indexOf('{')
  const name = (brace === -1 ? signature : signature.slice(0, brace)).trim()
  if (name === '') {
    throw new Error(`Console signature [${signature}] is missing a command name.`)
  }
  return name
}

/** Collect the inner text of every `{ ... }` token in a signature, in order. */
function extractTokens(signature: string): string[] {
  const tokens: string[] = []
  // Reset lastIndex defensively since the regex is module-scoped and `g`-flagged.
  TOKEN_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null = TOKEN_PATTERN.exec(signature)
  while (match !== null) {
    const inner = match[1]!.trim()
    if (inner !== '') tokens.push(inner)
    match = TOKEN_PATTERN.exec(signature)
  }
  return tokens
}

/** Parse a positional argument token (the text inside `{ ... }`, minus surrounding braces). */
function parseArgumentToken(token: string): ArgumentDefinition {
  // Strip a trailing description (` : ...`) the conventional allows; only the head defines the shape.
  const head = splitDescription(token)

  if (head.endsWith('?*') || head.endsWith('*?')) {
    return { name: head.slice(0, -2), required: false, isArray: true, default: [] }
  }
  if (head.endsWith('*')) {
    return { name: head.slice(0, -1), required: false, isArray: true, default: [] }
  }
  if (head.endsWith('?')) {
    return { name: head.slice(0, -1), required: false, isArray: false, default: undefined }
  }
  const eq = head.indexOf('=')
  if (eq !== -1) {
    return {
      name: head.slice(0, eq),
      required: false,
      isArray: false,
      default: head.slice(eq + 1),
    }
  }
  return { name: head, required: true, isArray: false, default: undefined }
}

/** Parse an option token's body (the text after the leading `--`). */
function parseOptionToken(body: string): OptionDefinition {
  const head = splitDescription(body)
  const eq = head.indexOf('=')

  if (eq === -1) {
    // `{--flag}` - a boolean flag, absent by default.
    return { name: head, takesValue: false, isBoolean: true, default: false }
  }

  const optName = head.slice(0, eq)
  const rawDefault = head.slice(eq + 1)
  // `{--name=}` has no default; `{--name=value}` carries one.
  const def = rawDefault === '' ? undefined : rawDefault
  return { name: optName, takesValue: true, isBoolean: false, default: def }
}

/** The ` : description` suffix of a token, when it has one. */
function describe(token: string): { description?: string } {
  const idx = token.indexOf(' : ')
  return idx === -1 ? {} : { description: token.slice(idx + 3).trim() }
}

/** Drop a ` : description` suffix the conventional permits inside tokens, returning the shape-defining head. */
function splitDescription(token: string): string {
  const idx = token.indexOf(' : ')
  return (idx === -1 ? token : token.slice(0, idx)).trim()
}

/** The argv tokens bound to a command's declared arguments and options - the `InputInterface` data. */
export interface BoundInput {
  /** Positional arguments by name; variadic arguments hold a `string[]`. */
  arguments: Record<string, string | string[]>
  /** Options by name; flags hold a `boolean`, value options a `string`. */
  options: Record<string, string | boolean>
}

/**
 * Bind a list of argv `tokens` to a {@link ParsedSignature}, returning the resolved arguments and
 * options.
 *
 * Options may appear in any position and in either `--name=value` or `--name value` form; boolean
 * flags take no value. Everything that is not an option is consumed positionally in declaration
 * order, with a trailing variadic argument collecting the remainder. Defaults fill omitted
 * arguments/options, and required arguments that are still missing raise a clear error.
 *
 * @throws if a value is given to a boolean flag, an unknown option is supplied, a value option is
 *         missing its value, or a required argument is absent.
 */
export function parseInput(tokens: string[], parsed: ParsedSignature): BoundInput {
  const optionsByName = new Map(parsed.options.map((o) => [o.name, o] as const))
  const resolvedOptions: Record<string, string | boolean> = {}
  const positionals: string[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (!token.startsWith('--')) {
      positionals.push(token)
      continue
    }

    const body = token.slice(2)
    const eq = body.indexOf('=')
    const optName = eq === -1 ? body : body.slice(0, eq)
    const def = optionsByName.get(optName)
    if (!def) {
      throw new Error(
        `The "--${optName}" option does not exist. ` +
          `Known options: ${optionNames(parsed.options)}.`,
      )
    }

    if (def.isBoolean) {
      if (eq !== -1) {
        throw new Error(`The "--${optName}" option is a flag and does not accept a value.`)
      }
      resolvedOptions[optName] = true
      continue
    }

    // A value option: take it from `--name=value`, else the following token (`--name value`).
    if (eq === -1) {
      const next = tokens[i + 1]
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`The "--${optName}" option requires a value.`)
      }
      resolvedOptions[optName] = next
      i++ // consume the value token
    } else {
      resolvedOptions[optName] = body.slice(eq + 1)
    }
  }

  // Fill option defaults for anything not supplied on the command line. Boolean flags default to
  // `false`; a value option with a configured default takes it. A value option with no default is
  // left absent from the map (its accessor reads back `undefined`) rather than coerced to a boolean.
  for (const def of parsed.options) {
    if (def.name in resolvedOptions) continue
    if (def.isBoolean) {
      resolvedOptions[def.name] = false
    } else if (def.default !== undefined) {
      resolvedOptions[def.name] = def.default
    }
  }

  const resolvedArguments = bindArguments(positionals, parsed.arguments)
  return { arguments: resolvedArguments, options: resolvedOptions }
}

/** Assign the collected positional tokens to the declared argument definitions. */
function bindArguments(
  positionals: string[],
  defs: ArgumentDefinition[],
): Record<string, string | string[]> {
  const resolved: Record<string, string | string[]> = {}
  let cursor = 0

  for (const def_ of defs) {
    const def = def_

    if (def.isArray) {
      // A variadic argument greedily consumes every remaining token.
      const rest = positionals.slice(cursor)
      resolved[def.name] = rest.length > 0 ? rest : (def.default as string[])
      cursor = positionals.length
      continue
    }

    if (cursor < positionals.length) {
      resolved[def.name] = positionals[cursor]!
      cursor++
      continue
    }

    if (def.required) {
      throw new Error(`Not enough arguments (missing: "${def.name}").`)
    }
    if (def.default !== undefined) {
      resolved[def.name] = def.default
    }
  }

  return resolved
}

/** Comma-separated list of known option names, for error messages. */
function optionNames(options: OptionDefinition[]): string {
  return options.length > 0 ? options.map((o) => `--${o.name}`).join(', ') : '(none)'
}

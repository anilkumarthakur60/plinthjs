/** Helpers for what the server prints while you develop. */

/** Whether to colour the output: in a terminal, unless `NO_COLOR` or `FORCE_COLOR` says otherwise. */
export function usesColor(stream: { isTTY?: boolean }): boolean {
  if (process.env['NO_COLOR']) return false
  const forced = process.env['FORCE_COLOR']
  return forced ? forced !== '0' : stream.isTTY === true
}

/** Escape control characters except line breaks and tabs, so printed text cannot control the terminal. */
export function printable(text: string): string {
  return text.replaceAll(/\p{Cc}/gu, (char) =>
    char === '\n' || char === '\t'
      ? char
      : `%${char.codePointAt(0)!.toString(16).toUpperCase().padStart(2, '0')}`,
  )
}

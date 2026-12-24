/**
 * A QR code encoder, for showing a two-factor key that an authenticator app can scan. It writes text
 * as bytes at error correction level M, which survives about 15% damage.
 */

/** Error correction bytes per block at level M, by version (1 to 40). */
const CHECK_BYTES = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28,
  28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
]
/** Number of blocks at level M, by version (1 to 40). */
const BLOCKS = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26,
  28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
]

/** Whether the module at a row and column is flipped, for each of the eight masks. */
const MASKS: readonly ((row: number, column: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
]

/** The modules of a QR code for `text`, row by row; `true` is dark. */
export function qrModules(text: string): boolean[][] {
  const data = new TextEncoder().encode(text)
  const version = versionFor(data.length)
  const bits = codeBits(withErrorCorrection(dataBytes(data, version), version))
  let best: { modules: boolean[][]; penalty: number } | undefined
  for (let mask = 0; mask < MASKS.length; mask += 1) {
    const modules = draw(version, bits, mask)
    const penalty = penaltyOf(modules)
    if (best === undefined || penalty < best.penalty) best = { modules, penalty }
  }
  return best!.modules
}

/** Options for {@link qrSvg}. */
export interface QrSvgOptions {
  /** What a screen reader says. Defaults to `QR code`. */
  label?: string
}

/**
 * A QR code for `text` as an `<svg>` element, black on white with the margin scanners need. It has no
 * size of its own, so set its width in CSS.
 */
export function qrSvg(text: string, options: QrSvgOptions = {}): string {
  const modules = qrModules(text)
  const size = modules.length + 8
  let path = ''
  for (const [y, row] of modules.entries()) {
    for (const [x, dark] of row.entries()) {
      if (dark) path += `M${String(x + 4)} ${String(y + 4)}h1v1h-1z`
    }
  }
  const label = (options.label ?? 'QR code')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(size)} ${String(size)}" role="img" aria-label="${label}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${String(size)}v${String(size)}H0z"/><path d="${path}"/></svg>`
}

/** Every module that is not part of a pattern or of the format and version information. */
function capacityBits(version: number): number {
  let bits = (16 * version + 128) * version + 64
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2
    bits -= (25 * align - 10) * align - 55
    if (version >= 7) bits -= 36
  }
  return bits
}

function dataCapacity(version: number): number {
  return Math.floor(capacityBits(version) / 8) - CHECK_BYTES[version - 1]! * BLOCKS[version - 1]!
}

function versionFor(length: number): number {
  for (let version = 1; version <= 40; version += 1) {
    if (Math.ceil((4 + lengthBits(version)) / 8) + length <= dataCapacity(version)) return version
  }
  throw new RangeError('The text is too long for a QR code.')
}

function lengthBits(version: number): number {
  return version < 10 ? 8 : 16
}

/** The mode, the length and the text, padded to fill the version. */
function dataBytes(data: Uint8Array, version: number): number[] {
  const bits: number[] = []
  const push = (value: number, count: number): void => {
    for (let bit = count - 1; bit >= 0; bit -= 1) bits.push((value >>> bit) & 1)
  }
  push(0b0100, 4)
  push(data.length, lengthBits(version))
  for (const byte of data) push(byte, 8)
  const capacity = dataCapacity(version) * 8
  push(0, Math.min(4, capacity - bits.length))
  push(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8)
  const bytes: number[] = []
  for (let index = 0; index < bits.length; index += 8) {
    let byte = 0
    for (const bit of bits.slice(index, index + 8)) byte = (byte << 1) | bit
    bytes.push(byte)
  }
  return bytes
}

/** Split the data into blocks, add each block's check bytes, and interleave them. */
function withErrorCorrection(data: readonly number[], version: number): number[] {
  const count = BLOCKS[version - 1]!
  const checkLength = CHECK_BYTES[version - 1]!
  const total = Math.floor(capacityBits(version) / 8)
  const shortBlocks = count - (total % count)
  const shortLength = Math.floor(total / count) - checkLength
  const divisor = generator(checkLength)
  const blocks: number[][] = []
  const checks: number[][] = []
  let at = 0
  for (let index = 0; index < count; index += 1) {
    const length = shortLength + (index < shortBlocks ? 0 : 1)
    const block = data.slice(at, at + length)
    at += length
    blocks.push(block)
    checks.push(remainder(block, divisor))
  }
  const result: number[] = []
  for (let index = 0; index <= shortLength; index += 1) {
    for (const block of blocks) if (index < block.length) result.push(block[index]!)
  }
  for (let index = 0; index < checkLength; index += 1) {
    for (const check of checks) result.push(check[index]!)
  }
  return result
}

/** Multiply in the field QR codes use: GF(256) with the polynomial 0x11D. */
function multiply(x: number, y: number): number {
  let z = 0
  for (let bit = 7; bit >= 0; bit -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x1_1d)
    z ^= ((y >>> bit) & 1) * x
  }
  return z
}

/** The Reed-Solomon generator polynomial of `degree`, without its leading 1. */
function generator(degree: number): number[] {
  const result = Array.from({ length: degree }, (_, index): number =>
    index === degree - 1 ? 1 : 0,
  )
  let root = 1
  for (let round = 0; round < degree; round += 1) {
    for (let index = 0; index < degree; index += 1) {
      result[index] = multiply(result[index]!, root) ^ (result[index + 1] ?? 0)
    }
    root = multiply(root, 2)
  }
  return result
}

function remainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = divisor.map(() => 0)
  for (const byte of data) {
    const factor = byte ^ result.shift()!
    result.push(0)
    for (const [index, value] of divisor.entries()) result[index]! ^= multiply(value, factor)
  }
  return result
}

function codeBits(bytes: readonly number[]): number[] {
  return bytes.flatMap((byte) => Array.from({ length: 8 }, (_, bit) => (byte >>> (7 - bit)) & 1))
}

/** The rows and columns where the small alignment squares are centred. */
function alignmentCentres(version: number): number[] {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const last = version * 4 + 10
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2
  return [6, ...Array.from({ length: count - 1 }, (_, index) => last - (count - 2 - index) * step)]
}

/** Draw one candidate: the fixed patterns, then the code itself through `mask`. */
function draw(version: number, bits: readonly number[], mask: number): boolean[][] {
  const size = version * 4 + 17
  const modules = Array.from({ length: size }, () => Array.from({ length: size }, () => false))
  const fixed = Array.from({ length: size }, () => Array.from({ length: size }, () => false))
  const set = (row: number, column: number, dark: boolean): void => {
    if (row < 0 || column < 0 || row >= size || column >= size) return
    modules[row]![column] = dark
    fixed[row]![column] = true
  }

  for (let index = 0; index < size; index += 1) {
    set(6, index, index % 2 === 0)
    set(index, 6, index % 2 === 0)
  }
  // The three large corner squares, with their light border.
  const corners: [number, number][] = [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ]
  for (const [row, column] of corners) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy))
        set(row + dy, column + dx, ring !== 2 && ring !== 4)
      }
    }
  }
  const centres = alignmentCentres(version)
  const last = size - 7
  for (const row of centres) {
    for (const column of centres) {
      if ((row === 6 && (column === 6 || column === last)) || (row === last && column === 6))
        continue
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          set(row + dy, column + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
        }
      }
    }
  }
  drawFormat(size, mask, set)
  if (version >= 7) drawVersion(size, version, set)

  // The code goes up and down in columns two wide, from the bottom right.
  let next = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step += 1) {
      const upward = ((right + 1) & 2) === 0
      const row = upward ? size - 1 - step : step
      for (const column of [right, right - 1]) {
        if (fixed[row]![column]!) continue
        const dark = (bits[next] ?? 0) === 1
        next += 1
        modules[row]![column] = dark !== MASKS[mask]!(row, column)
      }
    }
  }
  return modules
}

type SetModule = (row: number, column: number, dark: boolean) => void

/** The error correction level and the mask, written twice. Level M is 0 in the first two bits. */
function drawFormat(size: number, mask: number, set: SetModule): void {
  let rest = mask
  for (let index = 0; index < 10; index += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x5_37)
  const value = ((mask << 10) | rest) ^ 0x54_12
  const bit = (index: number): boolean => ((value >>> index) & 1) === 1
  for (let index = 0; index <= 5; index += 1) set(index, 8, bit(index))
  set(7, 8, bit(6))
  set(8, 8, bit(7))
  set(8, 7, bit(8))
  for (let index = 9; index < 15; index += 1) set(8, 14 - index, bit(index))
  for (let index = 0; index < 8; index += 1) set(8, size - 1 - index, bit(index))
  for (let index = 8; index < 15; index += 1) set(size - 15 + index, 8, bit(index))
  set(size - 8, 8, true)
}

function drawVersion(size: number, version: number, set: SetModule): void {
  let rest = version
  for (let index = 0; index < 12; index += 1) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f_25)
  const value = (version << 12) | rest
  for (let index = 0; index < 18; index += 1) {
    const dark = ((value >>> index) & 1) === 1
    const far = size - 11 + (index % 3)
    const near = Math.floor(index / 3)
    set(near, far, dark)
    set(far, near, dark)
  }
}

/** How hard a candidate is to scan: long runs, solid squares, false corners, and uneven shades. */
function penaltyOf(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length
  const columns = modules.map((_, index) => modules.map((row) => row[index]!))
  let penalty = 0
  for (const line of [...modules, ...columns]) {
    const text = line.map((dark) => (dark ? '1' : '0')).join('')
    for (const [run] of text.matchAll(/1{5,}|0{5,}/g)) penalty += run.length - 2
    for (const _ of text.matchAll(/(?=10111010000|00001011101)/g)) penalty += 40
  }
  let dark = 0
  for (const [y, row] of modules.entries()) {
    for (const [x, value] of row.entries()) {
      if (value) dark += 1
      if (
        value === row[x + 1] &&
        value === modules[y + 1]?.[x] &&
        value === modules[y + 1]?.[x + 1]
      ) {
        penalty += 3
      }
    }
  }
  return penalty + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10
}

/**
 * @mason/console — the Laravel `Illuminate\Console` / Artisan equivalent.
 *
 * A command base ({@link Command}) whose static `signature` is parsed into typed arguments and
 * options ({@link parseSignature}/{@link parseInput}), an injectable {@link Output} (with the
 * test-friendly {@link BufferedOutput}), and a {@link Kernel} that registers, resolves, and
 * dispatches commands — plus a built-in `list` command. All output flows through an injected sink,
 * so nothing here touches `process` or the real console unless you let it.
 */

import { Kernel } from './kernel'

/** The Mason version this build of `console` ships with. */
export const VERSION = '0.1.0'

export { Command, type CommandClass } from './command'
export { createKernel, Kernel } from './kernel'
export {
  BufferedOutput,
  Output,
  type OutputOptions,
  type OutputSink,
  type OutputStyle,
} from './output'
export {
  type ArgumentDefinition,
  type BoundInput,
  type OptionDefinition,
  type ParsedSignature,
  parseInput,
  parseSignature,
} from './signature'

/**
 * Convenience: a fresh {@link Kernel} (with the built-in `list` command pre-registered). The
 * Laravel container-bound Artisan application quick-start equivalent.
 */
export function consoleKernel(): Kernel {
  return new Kernel()
}

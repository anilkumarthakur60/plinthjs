/**
 * @plinthjs/console.
 *
 * A command base ({@link Command}) whose static `signature` is parsed into typed arguments and
 * options ({@link parseSignature}/{@link parseInput}), injectable {@link Input}/{@link Output} seams
 * (with the test-friendly {@link ArrayInput}/{@link BufferedOutput}), interactive prompts and a
 * table renderer on the command, a {@link GeneratorCommand} base that writes rendered stubs through a
 * {@link Filesystem} seam (with a {@link MakeClassCommand} example), and a {@link Kernel} that
 * registers, resolves, and dispatches commands - plus a built-in `list` command. All I/O flows
 * through injected seams, so nothing here touches `process` or the real console/disk unless you let
 * it.
 */

import { Kernel } from './kernel'

/** The Plinth version this build of `console` ships with. */
export const VERSION = '0.1.0'

export { Command, type CommandClass, type CommandRunner } from './command'
export { type Filesystem, InMemoryFilesystem, NodeFilesystem } from './filesystem'
export { GeneratorCommand, renderStub } from './generator-command'
export {
  type AppCommandsOptions,
  appCommands,
  KeyGenerateCommand,
  type ReadableConfig,
} from './app-commands'
export { devCommand, type DevCommandOptions, type DevProcesses } from './dev-command'
export { ArrayInput, Input, type InputOptions, type InputSource } from './input'
export { StdinInput, type StdinInputOptions } from './stdin-input'
export { createKernel, Kernel, type KernelOptions } from './kernel'
export { loadCommands } from './load-commands'
export { MakeClassCommand } from './make-class-command'
export { generatorCommands, type GeneratorCommandsOptions } from './make-commands'
export {
  BufferedOutput,
  Output,
  type OutputOptions,
  type OutputSink,
  type OutputStyle,
  ProgressBar,
} from './output'
export {
  alert,
  confirm as promptConfirm,
  type ConfirmPromptOptions,
  error as promptError,
  info,
  intro,
  multiselect,
  type MultiselectPromptOptions,
  note,
  noteWith,
  type NoteType,
  outro,
  password,
  pause,
  type PausePromptOptions,
  progress,
  type ProgressPromptOptions,
  type PromptOptions,
  type PromptValidator,
  search,
  type SearchPromptOptions,
  select,
  type SelectPromptOptions,
  spin,
  spinWith,
  suggest,
  text,
  textarea,
  type TextareaPromptOptions,
  type TextPromptOptions,
  warning,
} from './prompts'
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
 * the conventional container-bound console application quick-start equivalent.
 */
export function consoleKernel(): Kernel {
  return new Kernel()
}

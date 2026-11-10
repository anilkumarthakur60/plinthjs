/**
 * @plinthjs/process — the Laravel `Illuminate\Process` equivalent: a dependency-free OS process runner
 * built on Node's `child_process`.
 *
 * The {@link Process} factory (the Laravel `Process` facade) starts a {@link PendingProcess} — a
 * fluent builder for command, cwd, env, timeout, stdin, and options — which {@link PendingProcess.run}s
 * to a {@link ProcessResult} or {@link PendingProcess.start}s into an observable {@link InvokedProcess}.
 * {@link Process.pool} runs several processes concurrently, returning {@link ProcessPoolResults}.
 * {@link ProcessFailedError} is thrown by `ProcessResult.throw()`. In tests, {@link Process.fake} swaps
 * a recording {@link ProcessFake} that returns stubbed results and offers `assertRan`-style assertions.
 *
 * Command semantics mirror Laravel: a **string** command runs through a shell (`shell: true`, so
 * pipes/globs work), while an **array** command is passed as argv with **no** shell (safer, no
 * interpolation).
 */

/** The Plinth version this build of `process` ships with. */
export const VERSION = '0.1.0'

export { Process, type PoolCallback } from './factory'
export {
  type CommandPredicate,
  clearFake,
  type FakeProcessResult,
  fakeResult,
  type FakeStub,
  type FakeStubs,
  ProcessFake,
  type RecordedProcess,
} from './fake'
export {
  type ChildLike,
  describeCommand,
  InvokedProcess,
  type OutputHandler,
  type OutputType,
  PendingProcess,
  type ProcessCommand,
  ProcessFailedError,
  ProcessPool,
  ProcessPoolResults,
  ProcessResult,
  type ProcessRunner,
  type ReadableLike,
  type ResolvedProcess,
  type WritableLike,
} from './process'

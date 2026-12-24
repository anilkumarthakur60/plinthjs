/** How `jobs pause`, `jobs resume` and `jobs restart` reach the workers running on the same server. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

interface ControlState {
  paused?: boolean
  /** When a restart was last asked for, in epoch milliseconds. */
  restart?: number
}

/** Requests to workers, kept in a small file they read once a second. */
export class WorkerControl {
  constructor(private readonly file = 'storage/framework/workers.json') {}

  paused(): boolean {
    return this.read().paused === true
  }

  /** Whether a restart was asked for after `time` (epoch milliseconds). */
  restartedSince(time: number): boolean {
    return (this.read().restart ?? 0) > time
  }

  pause(): void {
    this.write({ ...this.read(), paused: true })
  }

  resume(): void {
    this.write({ ...this.read(), paused: false })
  }

  restart(): void {
    this.write({ ...this.read(), restart: Date.now() })
  }

  private read(): ControlState {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as ControlState
    } catch {
      return {} // No file yet, or one that is being written.
    }
  }

  private write(state: ControlState): void {
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(state))
  }
}

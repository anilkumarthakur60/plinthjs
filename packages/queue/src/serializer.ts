/**
 * Turns jobs into JSON and back, for queues that keep them outside the process. A job is stored as
 * its registered name plus its own fields, and rebuilt by restoring those fields onto the class's
 * prototype, so the constructor does not run again.
 */

import { Job } from './job'

/** A concrete job class. */
export interface JobClass {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any constructor signature is fine: it is never called
  new (...args: any[]): Job
  jobName?: string
}

/** A job as a durable queue stores it. */
export interface JobPayload {
  /** The name the class is registered under. */
  job: string
  /** The job's own fields. */
  data: Record<string, unknown>
  /** The jobs to run after this one, in order. */
  chain?: JobPayload[]
}

/** Bookkeeping fields of {@link Job} that belong to the running process, not to the stored job. */
const TRANSIENT = new Set(['releaseDelaySeconds', 'attachedBatch', 'chainLink'])

/** The job classes a durable queue may store and run. */
export class JobRegistry {
  private readonly classes = new Map<string, JobClass>()

  constructor(classes: readonly JobClass[] = []) {
    for (const jobClass of classes) this.register(jobClass)
  }

  /** Add a job class. Two different classes may not share a name. */
  register(jobClass: JobClass): this {
    const name = nameOf(jobClass)
    const existing = this.classes.get(name)
    if (existing !== undefined && existing !== jobClass) {
      throw new Error(`Two job classes are named [${name}]. Give one a static jobName.`)
    }
    this.classes.set(name, jobClass)
    return this
  }

  /** The names of every registered class. */
  names(): string[] {
    return [...this.classes.keys()]
  }

  /** Describe a job, and the chain it carries, as plain JSON data. */
  serialize(job: Job, chain: readonly Job[] = []): JobPayload {
    const name = nameOf(job.constructor as JobClass)
    if (this.classes.get(name) !== job.constructor) {
      throw new Error(`Job [${name}] is not registered. Add its class to the JobRegistry.`)
    }
    const data: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(job)) {
      if (TRANSIENT.has(key) || value === undefined) continue
      assertStorable(value, `${name}.${key}`)
      data[key] = value
    }
    return {
      job: name,
      data,
      ...(chain.length === 0 ? {} : { chain: chain.map((next) => this.serialize(next)) }),
    }
  }

  /** Rebuild the job a payload describes. */
  deserialize(payload: JobPayload): Job {
    const jobClass = this.classes.get(payload.job)
    if (jobClass === undefined) {
      throw new Error(`Job [${payload.job}] is not registered. Add its class to the JobRegistry.`)
    }
    return Object.assign(Object.create(jobClass.prototype as object) as Job, payload.data)
  }
}

function nameOf(jobClass: JobClass): string {
  return jobClass.jobName ?? jobClass.name
}

/** Reject anything JSON would silently change or drop, naming the field at fault. */
function assertStorable(value: unknown, path: string): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value)) return
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) assertStorable(item, `${path}[${String(index)}]`)
    return
  }
  if (typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) {
      for (const [key, item] of Object.entries(value)) {
        if (item !== undefined) assertStorable(item, `${path}.${key}`)
      }
      return
    }
  }
  throw new Error(
    `Job field [${path}] cannot be stored on a queue. Use strings, finite numbers, booleans, null, arrays and plain objects; pass an id instead of a model or a Date.`,
  )
}

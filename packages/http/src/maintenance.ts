/** Maintenance mode: `plinth app pause` writes a file, and the middleware answers 503 while it exists. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { HttpException } from './exceptions'

import type { Middleware } from './middleware'

/** Where maintenance mode is recorded unless told otherwise, relative to the working folder. */
export const MAINTENANCE_FILE = 'storage/framework/down.json'

/** What visitors are told while the application is down. */
export interface MaintenanceState {
  message?: string
  /** Seconds after which a client may try again, sent as `Retry-After`. */
  retry?: number
}

/** Take the application down for every process that shares `file`. */
export function enterMaintenance(
  state: MaintenanceState = {},
  file: string = MAINTENANCE_FILE,
): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(state))
}

/** Bring the application back up. */
export function leaveMaintenance(file: string = MAINTENANCE_FILE): void {
  rmSync(file, { force: true })
}

/** The current state, or `undefined` when the application is up. */
export function maintenanceState(file: string = MAINTENANCE_FILE): MaintenanceState | undefined {
  let contents: string
  try {
    contents = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  try {
    return JSON.parse(contents) as MaintenanceState
  } catch {
    return {} // Unreadable, but the file is there: the application is down.
  }
}

/** Answer `503` while the application is down, except for the paths in `except` (`request.is`). */
export function maintenanceMode(
  options: { file?: string; except?: readonly string[] } = {},
): Middleware {
  return (request, next) => {
    const state = maintenanceState(options.file)
    if (state === undefined || options.except?.some((pattern) => request.is(pattern)) === true) {
      return next(request)
    }
    throw new HttpException(
      503,
      state.message ?? 'Service Unavailable',
      state.retry === undefined ? {} : { 'Retry-After': String(state.retry) },
    )
  }
}

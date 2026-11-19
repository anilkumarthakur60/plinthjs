/**
 * Errors shared by the model and the query builders. Kept in their own module so the builders can
 * throw them without importing `model.ts` (which imports the builders).
 */

/** Thrown by `findOrFail`/`firstOrFail` when no matching row exists. */
export class ModelNotFoundError extends Error {
  constructor(model: string, id?: unknown) {
    super(
      id === undefined
        ? `No query results for model [${model}].`
        : `No query results for model [${model}] ${stringifyKey(id)}.`,
    )
    this.name = 'ModelNotFoundError'
  }
}

/** Stringify a primary-key value for error messages without falling back to `[object Object]`. */
function stringifyKey(id: unknown): string {
  if (typeof id === 'string') return id
  if (typeof id === 'number' || typeof id === 'bigint' || typeof id === 'boolean') {
    return id.toString()
  }
  return JSON.stringify(id)
}

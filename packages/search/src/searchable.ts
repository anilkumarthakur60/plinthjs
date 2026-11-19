/**
 * The `Searchable` contract - the conventional API trait equivalent. A searchable model
 * exposes three things to the search subsystem: the index it lives in ({@link Searchable.searchableAs}),
 * its stable primary key ({@link Searchable.getSearchKey}), and the flat document that actually gets
 * indexed ({@link Searchable.toSearchableArray}). Engines never touch the model directly; they only
 * ever see these three projections, so the same record can back any engine.
 *
 * The {@link makeSearchable} helper wraps a plain record into a {@link Searchable} so callers that
 * just have data (not a class) can still feed the engines - the `Searchable` defaults the conventional derives
 * from the model's table name and key, expressed for plain objects.
 */

/** A search key - a record's stable identity within its index. Follows the usual `getSearchKey()`. */
export type SearchKey = string | number

/** A single indexed document: a flat bag of field values, the `toSearchableArray()` return shape. */
export type SearchableDocument = Record<string, unknown>

/**
 * The `Searchable` contract. Anything implementing this can be imported into an {@link Engine} and
 * matched by a {@link Builder}. The three methods are the only surface engines depend on.
 */
export interface Searchable {
  /** The index this record belongs to - e.g. a table/collection name. */
  searchableAs: () => string
  /** This record's stable key within its index - the value engines store and return from `keys()`. */
  getSearchKey: () => SearchKey
  /** The flat document to index for this record - the fields matching/constraints run against. */
  toSearchableArray: () => SearchableDocument
}

/**
 * Options for {@link makeSearchable}, describing how to derive the three {@link Searchable} projections
 * from a plain record.
 */
export interface MakeSearchableOptions {
  /** The index name to report from `searchableAs()`. */
  index: string
  /** The document field holding the record's key. Defaults to `'id'`. */
  key?: string
  /**
   * Projects the record into its searchable document. Defaults to the record itself (shallow-copied),
   * matching the conventional default `toSearchableArray()` of the full attribute set.
   */
  toDocument?: (record: SearchableDocument) => SearchableDocument
}

/** Reads the `key` field from a record and coerces it to a {@link SearchKey}, erroring when absent. */
function deriveKey(record: SearchableDocument, key: string): SearchKey {
  const raw = record[key]
  if (typeof raw === 'string' || typeof raw === 'number') return raw
  throw new Error(`Searchable record is missing a [${key}] search key.`)
}

/**
 * Wrap a plain record into a {@link Searchable}, deriving the index from `options.index`, the key from
 * `options.key` (default `'id'`), and the document from `options.toDocument` (default: a shallow copy
 * of the record). The `Searchable` the usual implementation synthesizes from a model, expressed for plain data.
 */
export function makeSearchable(
  record: SearchableDocument,
  options: MakeSearchableOptions,
): Searchable {
  const keyField = options.key ?? 'id'
  const project =
    options.toDocument ?? ((value: SearchableDocument): SearchableDocument => ({ ...value }))
  return {
    searchableAs: (): string => options.index,
    getSearchKey: (): SearchKey => deriveKey(record, keyField),
    toSearchableArray: (): SearchableDocument => project(record),
  }
}

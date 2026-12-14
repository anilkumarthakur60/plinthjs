/**
 * A minimal in-memory MongoDB collection for tests: only the filters and updates `MongoDbStore`
 * sends (it is a model of MongoDB semantics, not MongoDB itself).
 */

import type { MongoCacheDocument, MongoCollectionLike } from './mongodb-store'

const duplicate = (): Error => Object.assign(new Error('E11000 duplicate key'), { code: 11_000 })

export function fakeMongoCollection(): MongoCollectionLike & {
  docs: Map<string, MongoCacheDocument>
} {
  const docs = new Map<string, MongoCacheDocument>()
  const matches = (doc: MongoCacheDocument, filter: Record<string, unknown>): boolean => {
    if (filter['_id'] !== undefined) {
      const id = filter['_id']
      if (
        typeof id === 'string'
          ? doc._id !== id
          : !new RegExp((id as { $regex: string }).$regex).test(doc._id)
      )
        return false
    }
    if (filter['value'] !== undefined && doc.value !== filter['value']) return false
    const expires = filter['expiresAt'] as { $lte?: Date } | undefined
    if (expires?.$lte !== undefined && !(doc.expiresAt !== null && doc.expiresAt <= expires.$lte))
      return false
    const either = filter['$or'] as { expiresAt: null | { $gt: Date } }[] | undefined
    if (either !== undefined) {
      const live = either.some((clause) =>
        clause.expiresAt === null
          ? doc.expiresAt === null
          : doc.expiresAt !== null && doc.expiresAt > clause.expiresAt.$gt,
      )
      if (!live) return false
    }
    return true
  }
  const find = (filter: Record<string, unknown>): MongoCacheDocument | undefined =>
    [...docs.values()].find((doc) => matches(doc, filter))
  return {
    docs,
    async findOne(filter) {
      return find(filter) ?? null
    },
    async replaceOne(filter, replacement) {
      const id = filter['_id'] as string
      docs.set(id, replacement)
      return {}
    },
    async insertOne(document) {
      if (docs.has(document._id)) throw duplicate()
      docs.set(document._id, document)
      return {}
    },
    async deleteOne(filter) {
      const hit = find(filter)
      if (hit === undefined) return { deletedCount: 0 }
      docs.delete(hit._id)
      return { deletedCount: 1 }
    },
    async deleteMany(filter) {
      for (const doc of docs.values()) if (matches(doc, filter)) docs.delete(doc._id)
      return {}
    },
    async updateOne(filter, update) {
      const hit = find(filter)
      if (hit === undefined) return { matchedCount: 0 }
      hit.expiresAt = (update['$set'] as { expiresAt: Date | null }).expiresAt
      return { matchedCount: 1 }
    },
    async findOneAndUpdate(filter, update) {
      const hit = find(filter)
      const by = (update['$inc'] as { value: number }).value
      if (hit === undefined) {
        if (docs.has(filter['_id'] as string)) throw duplicate() // an expired document holds the _id
        const created = { _id: filter['_id'] as string, value: by, expiresAt: null }
        docs.set(created._id, created)
        return created
      }
      if (typeof hit.value !== 'number')
        throw Object.assign(new Error('Cannot apply $inc to a value of non-numeric type'), {
          code: 14,
        })
      hit.value += by
      return hit
    },
  }
}

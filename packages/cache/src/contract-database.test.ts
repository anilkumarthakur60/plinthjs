import { sqliteConnection } from '@plinthjs/database'

import { DatabaseStore } from './database-store'
import { contract } from './store-contract'

contract('database (SQLite)', async () => {
  const db = sqliteConnection()
  await db.statement(
    'create table cache (cache_key varchar(255) primary key, value text not null, expires_at bigint null)',
  )
  return { store: new DatabaseStore(db) }
})

/**
 * Coverage for the column-type gaps this port shipped without: the increments family
 * (`increments`/`integerIncrements`/`tinyIncrements`/`smallIncrements`/`mediumIncrements`/
 * `bigIncrements`, and `id()` as `bigIncrements('id')`), precision arguments on the date/time
 * types plus `float()`/`binary()`, the timezone-aware date/time twins (and the real Postgres bug
 * they used to carry — see the dedicated `describe` below), and the morphs variants
 * (`numericMorphs`/`nullableNumericMorphs`/`nullableUuidMorphs`/`nullableUlidMorphs`, plus the
 * `after` parameter on all eight morphs methods). Exact type strings per dialect throughout —
 * this file's whole reason to exist is what concrete SQL each logical type compiles to.
 */
import { describe, expect, it } from 'vitest'

import {
  Blueprint,
  MySqlSchemaGrammar,
  PostgresSchemaGrammar,
  SqlServerSchemaGrammar,
  SqliteSchemaGrammar,
} from './schema'

describe('The increments family — every size increments() alone could not express', () => {
  const mysql = new MySqlSchemaGrammar()
  const pg = new PostgresSchemaGrammar()
  const sqlserver = new SqlServerSchemaGrammar()
  const sqlite = new SqliteSchemaGrammar()

  it('increments()/integerIncrements() are the 4-byte size the reference framework documents — INT, not BIGINT', () => {
    const b = new Blueprint('t')
    const a = b.increments('a')
    const c = b.integerIncrements('c')
    for (const col of [a, c]) {
      expect(mysql.columnType(col)).toBe('INT UNSIGNED')
      expect(pg.columnType(col)).toBe('SERIAL')
      expect(sqlserver.columnType(col)).toBe('INT')
      expect(sqlite.columnType(col)).toBe('INTEGER')
    }
  })

  it('tinyIncrements() is TINYINT-sized (SMALLSERIAL on Postgres, which has no tinyserial)', () => {
    const col = new Blueprint('t').tinyIncrements('a')
    expect(mysql.columnType(col)).toBe('TINYINT UNSIGNED')
    expect(pg.columnType(col)).toBe('SMALLSERIAL')
    expect(sqlserver.columnType(col)).toBe('TINYINT')
    expect(sqlite.columnType(col)).toBe('INTEGER')
  })

  it('smallIncrements() is SMALLINT-sized', () => {
    const col = new Blueprint('t').smallIncrements('a')
    expect(mysql.columnType(col)).toBe('SMALLINT UNSIGNED')
    expect(pg.columnType(col)).toBe('SMALLSERIAL')
    expect(sqlserver.columnType(col)).toBe('SMALLINT')
    expect(sqlite.columnType(col)).toBe('INTEGER')
  })

  it('mediumIncrements() is MEDIUMINT-sized (plain SERIAL/INT on Postgres/SQL Server, which have no 3-byte type)', () => {
    const col = new Blueprint('t').mediumIncrements('a')
    expect(mysql.columnType(col)).toBe('MEDIUMINT UNSIGNED')
    expect(pg.columnType(col)).toBe('SERIAL')
    expect(sqlserver.columnType(col)).toBe('INT')
    expect(sqlite.columnType(col)).toBe('INTEGER')
  })

  it('bigIncrements() is BIGINT-sized, and id() is exactly bigIncrements("id")', () => {
    const big = new Blueprint('t').bigIncrements('a')
    expect(mysql.columnType(big)).toBe('BIGINT UNSIGNED')
    expect(pg.columnType(big)).toBe('BIGSERIAL')
    expect(sqlserver.columnType(big)).toBe('BIGINT')
    expect(sqlite.columnType(big)).toBe('INTEGER')

    const idBlueprint = new Blueprint('users')
    idBlueprint.id()
    const bigBlueprint = new Blueprint('users')
    bigBlueprint.bigIncrements('id')
    expect(mysql.compileCreate('users', idBlueprint)).toBe(
      mysql.compileCreate('users', bigBlueprint),
    )
  })

  it('every increments size compiles as a full auto-increment primary key on MySQL', () => {
    const b = new Blueprint('t')
    b.tinyIncrements('a')
    b.smallIncrements('b')
    b.mediumIncrements('c')
    b.bigIncrements('d')
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`a` TINYINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY')
    expect(sql).toContain('`b` SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY')
    expect(sql).toContain('`c` MEDIUMINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY')
    expect(sql).toContain('`d` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY')
  })

  it('a non-BIGINT increments column is still implicitly NOT NULL on Postgres (every serial flavour, not only BIGSERIAL)', () => {
    const b = new Blueprint('t')
    b.tinyIncrements('id')
    expect(pg.compileCreate('t', b)).toBe('CREATE TABLE "t" ("id" SMALLSERIAL PRIMARY KEY)')
  })

  it('SQLite collapses every increments size to the same inline AUTOINCREMENT form', () => {
    const b = new Blueprint('t')
    b.mediumIncrements('id')
    expect(sqlite.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" ("id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL)',
    )
  })
})

describe('Precision arguments', () => {
  const mysql = new MySqlSchemaGrammar()
  const pg = new PostgresSchemaGrammar()
  const sqlserver = new SqlServerSchemaGrammar()
  const sqlite = new SqliteSchemaGrammar()

  it('dateTime/timestamp/time carry precision through on MySQL: DATETIME(3), TIMESTAMP(6), TIME(2)', () => {
    const b = new Blueprint('t')
    b.dateTime('a', 3)
    b.timestamp('b', 6)
    b.time('c', 2)
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`a` DATETIME(3) NOT NULL')
    expect(sql).toContain('`b` TIMESTAMP(6) NOT NULL')
    expect(sql).toContain('`c` TIME(2) NOT NULL')
  })

  it('...unset stays exactly as before this port had precision at all', () => {
    const b = new Blueprint('t')
    b.dateTime('a')
    b.timestamp('b')
    b.time('c')
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`a` DATETIME NOT NULL')
    expect(sql).toContain('`b` TIMESTAMP NOT NULL')
    expect(sql).toContain('`c` TIME NOT NULL')
  })

  it('Postgres and SQL Server plumb precision the same way', () => {
    const b = new Blueprint('t')
    b.timestamp('a')
    b.timestamp('b', 3)
    expect(pg.compileCreate('t', b)).toContain('"a" TIMESTAMP NOT NULL')
    expect(pg.compileCreate('t', b)).toContain('"b" TIMESTAMP(3) NOT NULL')

    const c = new Blueprint('t')
    c.timestamp('a')
    c.timestamp('b', 4)
    expect(sqlserver.compileCreate('t', c)).toContain('[a] DATETIME2 NOT NULL')
    expect(sqlserver.compileCreate('t', c)).toContain('[b] DATETIME2(4) NOT NULL')
  })

  it('SQLite ignores precision entirely — no SQL-level representation for it, matching the reference framework', () => {
    const b = new Blueprint('t')
    b.dateTime('a', 3)
    expect(sqlite.compileCreate('t', b)).toBe('CREATE TABLE "t" ("a" DATETIME NOT NULL)')
  })

  it('float(precision) switches MySQL/Postgres/SQL Server to FLOAT(p); unset keeps the existing DOUBLE/DOUBLE PRECISION default', () => {
    const b = new Blueprint('t')
    const plain = b.float('plain')
    const precise = b.float('precise', 10)
    expect(mysql.columnType(plain)).toBe('DOUBLE')
    expect(mysql.columnType(precise)).toBe('FLOAT(10)')
    expect(pg.columnType(plain)).toBe('DOUBLE PRECISION')
    expect(pg.columnType(precise)).toBe('FLOAT(10)')
    expect(sqlserver.columnType(plain)).toBe('FLOAT')
    expect(sqlserver.columnType(precise)).toBe('FLOAT(10)')
    // SQLite's typeFloat ignores precision entirely, matching the reference framework SQLiteGrammar.
    expect(sqlite.columnType(plain)).toBe('FLOAT')
    expect(sqlite.columnType(precise)).toBe('FLOAT')
  })

  it('binary(length, fixed) sizes VARBINARY/BINARY on MySQL and SQL Server; Postgres/SQLite ignore both', () => {
    const b = new Blueprint('t')
    const plain = b.binary('plain')
    const sized = b.binary('sized', 16)
    const fixedSized = b.binary('fixedSized', 16, true)

    expect(mysql.columnType(plain)).toBe('BLOB')
    expect(mysql.columnType(sized)).toBe('VARBINARY(16)')
    expect(mysql.columnType(fixedSized)).toBe('BINARY(16)')

    expect(sqlserver.columnType(plain)).toBe('VARBINARY(MAX)')
    expect(sqlserver.columnType(sized)).toBe('VARBINARY(16)')
    expect(sqlserver.columnType(fixedSized)).toBe('BINARY(16)')

    expect(pg.columnType(plain)).toBe('BYTEA')
    expect(pg.columnType(sized)).toBe('BYTEA')
    expect(sqlite.columnType(plain)).toBe('BLOB')
    expect(sqlite.columnType(sized)).toBe('BLOB')
  })
})

describe('timestamps()/softDeletes()/datetimes() composites carry precision through', () => {
  const mysql = new MySqlSchemaGrammar()

  it('timestamps(precision) sets it on both created_at and updated_at', () => {
    const b = new Blueprint('t')
    b.timestamps(3)
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`created_at` TIMESTAMP(3) NULL')
    expect(sql).toContain('`updated_at` TIMESTAMP(3) NULL')
  })

  it('nullableTimestamps() is an alias for timestamps()', () => {
    const a = new Blueprint('t')
    a.timestamps(2)
    const b = new Blueprint('t')
    b.nullableTimestamps(2)
    expect(mysql.compileCreate('t', a)).toBe(mysql.compileCreate('t', b))
  })

  it('datetimes(precision) adds nullable created_at/updated_at DATETIME columns', () => {
    const b = new Blueprint('t')
    b.datetimes(3)
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`created_at` DATETIME(3) NULL')
    expect(sql).toContain('`updated_at` DATETIME(3) NULL')
  })

  it('softDeletes(column, precision) and softDeletesDatetime(column, precision) carry both through', () => {
    const b = new Blueprint('t')
    b.softDeletes('removed_at', 3)
    b.softDeletesDatetime('archived_at', 2)
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`removed_at` TIMESTAMP(3) NULL')
    expect(sql).toContain('`archived_at` DATETIME(2) NULL')
  })
})

describe('The Postgres timezone bug: Tz forms used to alias their plain twin and lose the offset', () => {
  const pg = new PostgresSchemaGrammar()

  it('timestampTz() emits WITH TIME ZONE — not silently TIMESTAMP WITHOUT TIME ZONE like timestamp()', () => {
    const b = new Blueprint('t')
    b.timestamp('plain')
    b.timestampTz('aware')
    const sql = pg.compileCreate('t', b)
    expect(sql).toContain('"plain" TIMESTAMP NOT NULL')
    expect(sql).toContain('"aware" TIMESTAMP WITH TIME ZONE NOT NULL')
  })

  it('dateTimeTz() and timeTz() get the same real WITH TIME ZONE treatment', () => {
    const b = new Blueprint('t')
    b.dateTimeTz('a')
    b.timeTz('b')
    const sql = pg.compileCreate('t', b)
    expect(sql).toContain('"a" TIMESTAMP WITH TIME ZONE NOT NULL')
    expect(sql).toContain('"b" TIME WITH TIME ZONE NOT NULL')
  })

  it('precision composes with the tz form as TIMESTAMP(3) WITH TIME ZONE, not TIMESTAMP WITH TIME ZONE(3)', () => {
    const col = new Blueprint('t').timestampTz('aware', 3)
    expect(pg.columnType(col)).toBe('TIMESTAMP(3) WITH TIME ZONE')
  })

  it('softDeletesTz()/timestampsTz() route through the real timestampTz(), not the old aliasing softDeletes()/timestamps()', () => {
    const b = new Blueprint('t')
    b.softDeletesTz()
    b.timestampsTz()
    const sql = pg.compileCreate('t', b)
    expect(sql).toContain('"deleted_at" TIMESTAMP WITH TIME ZONE')
    expect(sql).toContain('"created_at" TIMESTAMP WITH TIME ZONE')
    expect(sql).toContain('"updated_at" TIMESTAMP WITH TIME ZONE')
  })

  it('nullableTimestampsTz() is an alias for timestampsTz()', () => {
    const a = new Blueprint('t')
    a.timestampsTz(3)
    const b = new Blueprint('t')
    b.nullableTimestampsTz(3)
    expect(pg.compileCreate('t', a)).toBe(pg.compileCreate('t', b))
  })
})

describe('The Tz forms on the other three dialects — real distinct types, matching the reference framework exactly', () => {
  it('MySQL has no tz-aware date/time type, so Tz forms fall back to the same keyword as their plain twin (documented no-op)', () => {
    const mysql = new MySqlSchemaGrammar()
    const b = new Blueprint('t')
    b.timestamp('plain')
    b.timestampTz('aware')
    const sql = mysql.compileCreate('t', b)
    expect(sql).toContain('`plain` TIMESTAMP NOT NULL')
    expect(sql).toContain('`aware` TIMESTAMP NOT NULL')
  })

  it('SQL Server gets a real tz-aware type: DATETIMEOFFSET, distinct from DATETIME2', () => {
    const sqlserver = new SqlServerSchemaGrammar()
    const b = new Blueprint('t')
    b.timestamp('plain')
    b.timestampTz('aware')
    const sql = sqlserver.compileCreate('t', b)
    expect(sql).toContain('[plain] DATETIME2 NOT NULL')
    expect(sql).toContain('[aware] DATETIMEOFFSET NOT NULL')
  })

  it('SQLite ignores tz-awareness entirely, matching the reference framework SQLiteGrammar', () => {
    const sqlite = new SqliteSchemaGrammar()
    const b = new Blueprint('t')
    b.timestamp('plain')
    b.timestampTz('aware')
    expect(sqlite.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" ("plain" DATETIME NOT NULL, "aware" DATETIME NOT NULL)',
    )
  })
})

describe('Morphs variants', () => {
  const mysql = new MySqlSchemaGrammar()

  it('numericMorphs()/nullableNumericMorphs() are exactly what morphs()/nullableMorphs() already used', () => {
    const numeric = new Blueprint('taggables')
    numeric.numericMorphs('taggable')
    const plain = new Blueprint('taggables')
    plain.morphs('taggable')
    expect(mysql.compileCreate('taggables', numeric)).toBe(mysql.compileCreate('taggables', plain))

    const nullableNumeric = new Blueprint('taggables')
    nullableNumeric.nullableNumericMorphs('taggable')
    const nullablePlain = new Blueprint('taggables')
    nullablePlain.nullableMorphs('taggable')
    expect(mysql.compileCreate('taggables', nullableNumeric)).toBe(
      mysql.compileCreate('taggables', nullablePlain),
    )
  })

  it('nullableUuidMorphs() is the nullable twin of uuidMorphs()', () => {
    const b = new Blueprint('taggables')
    b.nullableUuidMorphs('taggable')
    const sql = mysql.compileCreate('taggables', b)
    expect(sql).toContain('`taggable_type` VARCHAR(255) NULL')
    expect(sql).toContain('`taggable_id` CHAR(36) NULL')
  })

  it('nullableUlidMorphs() is the nullable twin of ulidMorphs()', () => {
    const b = new Blueprint('taggables')
    b.nullableUlidMorphs('taggable')
    const sql = mysql.compileCreate('taggables', b)
    expect(sql).toContain('`taggable_type` VARCHAR(255) NULL')
    expect(sql).toContain('`taggable_id` CHAR(26) NULL')
  })

  it('the third `after` param positions {name}_type after the given column and {name}_id right after {name}_type — on all eight morphs methods', () => {
    const variants: ((b: Blueprint) => void)[] = [
      (b) => b.morphs('taggable', undefined, 'title'),
      (b) => b.nullableMorphs('taggable', undefined, 'title'),
      (b) => b.numericMorphs('taggable', undefined, 'title'),
      (b) => b.nullableNumericMorphs('taggable', undefined, 'title'),
      (b) => b.uuidMorphs('taggable', undefined, 'title'),
      (b) => b.nullableUuidMorphs('taggable', undefined, 'title'),
      (b) => b.ulidMorphs('taggable', undefined, 'title'),
      (b) => b.nullableUlidMorphs('taggable', undefined, 'title'),
    ]
    for (const declare of variants) {
      const b = new Blueprint('taggables')
      b.string('title')
      declare(b)
      const sql = mysql.compileCreate('taggables', b)
      expect(sql).toMatch(/`taggable_type`[^,]*AFTER `title`/)
      expect(sql).toMatch(/`taggable_id`[^,]*AFTER `taggable_type`/)
    }
  })

  it('omitting `after` leaves no AFTER clause at all — unchanged from before the parameter existed', () => {
    const b = new Blueprint('taggables')
    b.morphs('taggable')
    expect(mysql.compileCreate('taggables', b)).not.toContain('AFTER')
  })
})

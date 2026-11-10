import { describe, expect, it } from 'vitest'

import { Blueprint, Schema, SqlServerSchemaGrammar } from './schema'

describe('SqlServerSchemaGrammar — identifiers, types, and CREATE TABLE', () => {
  const grammar = new SqlServerSchemaGrammar()

  it('wraps identifiers in [brackets], escaping an embedded ]', () => {
    expect(grammar.wrap('users')).toBe('[users]')
    expect(grammar.wrap('weird]name')).toBe('[weird]]name]')
  })

  it('compiles id() as BIGINT IDENTITY(1,1) PRIMARY KEY, not AUTO_INCREMENT', () => {
    const blueprint = new Blueprint('users')
    blueprint.id()
    blueprint.string('name')
    blueprint.string('email').unique()
    blueprint.boolean('active').default(true)
    blueprint.integer('age').nullable()
    expect(grammar.compileCreate('users', blueprint)).toBe(
      'CREATE TABLE [users] (' +
        '[id] BIGINT NOT NULL IDENTITY(1,1) PRIMARY KEY, ' +
        '[name] NVARCHAR(255) NOT NULL, ' +
        '[email] NVARCHAR(255) NOT NULL UNIQUE, ' +
        "[active] BIT NOT NULL DEFAULT '1', " +
        '[age] INT NULL)',
    )
  })

  it('has no AUTO_INCREMENT keyword anywhere', () => {
    const blueprint = new Blueprint('t')
    blueprint.id()
    expect(grammar.compileCreate('t', blueprint)).not.toContain('AUTO_INCREMENT')
  })

  it('booleans are BIT, not a native boolean', () => {
    const blueprint = new Blueprint('t')
    blueprint.boolean('flag')
    expect(grammar.compileCreate('t', blueprint)).toContain('[flag] BIT NOT NULL')
  })

  it('enum compiles to nvarchar(255) constrained by a CHECK with N-prefixed literals', () => {
    const blueprint = new Blueprint('posts')
    blueprint.enum('status', ['draft', 'published'])
    expect(grammar.compileCreate('posts', blueprint)).toContain(
      `[status] NVARCHAR(255) CHECK ([status] IN (N'draft', N'published')) NOT NULL`,
    )
  })

  it('set() has no SQL Server equivalent and throws', () => {
    const blueprint = new Blueprint('t')
    blueprint.set('flags', ['a', 'b'])
    expect(() => grammar.compileCreate('t', blueprint)).toThrow(/SET/)
  })

  it('text/tinyText use nvarchar(255) or nvarchar(max); string defaults to nvarchar(255)', () => {
    const blueprint = new Blueprint('t')
    blueprint.string('a')
    blueprint.tinyText('b')
    blueprint.text('c')
    blueprint.mediumText('d')
    blueprint.longText('e')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[a] NVARCHAR(255) NOT NULL')
    expect(sql).toContain('[b] NVARCHAR(255) NOT NULL')
    expect(sql).toContain('[c] NVARCHAR(MAX) NOT NULL')
    expect(sql).toContain('[d] NVARCHAR(MAX) NOT NULL')
    expect(sql).toContain('[e] NVARCHAR(MAX) NOT NULL')
  })

  it('uuid is a native UNIQUEIDENTIFIER; ulid falls back to a fixed NCHAR', () => {
    const blueprint = new Blueprint('t')
    blueprint.uuid('id')
    blueprint.ulid()
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[id] UNIQUEIDENTIFIER NOT NULL')
    expect(sql).toContain('[ulid] NCHAR(26) NOT NULL')
  })

  it('dateTime/timestamp compile to DATETIME2, never TIMESTAMP (a different type on SQL Server)', () => {
    const blueprint = new Blueprint('t')
    blueprint.dateTime('a')
    blueprint.timestamp('b')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[a] DATETIME2 NOT NULL')
    expect(sql).toContain('[b] DATETIME2 NOT NULL')
    expect(sql).not.toContain('TIMESTAMP')
  })

  it('date/time/year and json/jsonb map onto SQL Server-native equivalents', () => {
    const blueprint = new Blueprint('t')
    blueprint.date('a')
    blueprint.time('b')
    blueprint.year('c')
    blueprint.json('d')
    blueprint.jsonb('e')
    blueprint.ipAddress()
    blueprint.macAddress()
    blueprint.binary('f')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[a] DATE NOT NULL')
    expect(sql).toContain('[b] TIME NOT NULL')
    expect(sql).toContain('[c] INT NOT NULL')
    expect(sql).toContain('[d] NVARCHAR(MAX) NOT NULL')
    expect(sql).toContain('[e] NVARCHAR(MAX) NOT NULL')
    expect(sql).toContain('[ip_address] NVARCHAR(45) NOT NULL')
    expect(sql).toContain('[mac_address] NVARCHAR(17) NOT NULL')
    expect(sql).toContain('[f] VARBINARY(MAX) NOT NULL')
  })

  it('decimal/float/double compile with DOUBLE PRECISION, matching the reference framework exactly', () => {
    const blueprint = new Blueprint('t')
    blueprint.decimal('price', 10, 4)
    blueprint.float('a')
    blueprint.double('b')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[price] DECIMAL(10, 4) NOT NULL')
    expect(sql).toContain('[a] FLOAT NOT NULL')
    expect(sql).toContain('[b] DOUBLE PRECISION NOT NULL')
  })

  it('every literal DEFAULT is quoted as a string, even a numeric one (SQL Server converts on insert)', () => {
    const blueprint = new Blueprint('t')
    blueprint.integer('count').default(0)
    blueprint.string('label').default('hi')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain(`[count] INT NOT NULL DEFAULT '0'`)
    expect(sql).toContain(`[label] NVARCHAR(255) NOT NULL DEFAULT 'hi'`)
  })

  it('useCurrent() picks a type-appropriate cast for date/year, and CURRENT_TIMESTAMP otherwise', () => {
    const blueprint = new Blueprint('t')
    blueprint.timestamp('created_at').useCurrent()
    blueprint.date('today').useCurrent()
    blueprint.year('this_year').useCurrent()
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[created_at] DATETIME2 NOT NULL DEFAULT CURRENT_TIMESTAMP')
    expect(sql).toContain('[today] DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE)')
    expect(sql).toContain('[this_year] INT NOT NULL DEFAULT CAST(YEAR(GETDATE()) AS INTEGER)')
  })

  it('collation() adds a COLLATE modifier', () => {
    const blueprint = new Blueprint('t')
    blueprint.string('name').collation('SQL_Latin1_General_CP1_CI_AS')
    expect(grammar.compileCreate('t', blueprint)).toContain(
      '[name] NVARCHAR(255) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL',
    )
  })

  it('generated columns declare no base type: AS (...) PERSISTED for storedAs, bare AS (...) for virtualAs', () => {
    const blueprint = new Blueprint('t')
    blueprint.integer('total').storedAs('[a] + [b]')
    blueprint.integer('display').virtualAs('[a] * 2')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('[total] AS ([a] + [b]) PERSISTED')
    expect(sql).toContain('[display] AS ([a] * 2)')
    expect(sql).not.toContain('[total] INT')
    expect(sql).not.toContain('[display] INT')
  })

  it('foreign keys compile inline via the shared FOREIGN KEY(...) REFERENCES ... clause', () => {
    const blueprint = new Blueprint('posts')
    blueprint.id()
    blueprint.foreignId('user_id').constrained().cascadeOnDelete()
    const sql = grammar.compileCreate('posts', blueprint)
    expect(sql).toContain('FOREIGN KEY([user_id]) REFERENCES [users]([id]) ON DELETE cascade')
  })

  it('a temporary table is named with a # prefix, not a TEMPORARY keyword', () => {
    const blueprint = new Blueprint('scratch')
    blueprint.temporary()
    blueprint.id()
    const sql = grammar.compileCreate('scratch', blueprint)
    expect(sql).toContain('CREATE TABLE [#scratch]')
    expect(sql).not.toContain('TEMPORARY')
  })
})

describe('SqlServerSchemaGrammar — guarded create/drop (no IF NOT EXISTS on this dialect)', () => {
  const grammar = new SqlServerSchemaGrammar()

  it('compileCreateIfNotExists guards with OBJECT_ID, since SQL Server has no CREATE TABLE IF NOT EXISTS', () => {
    const blueprint = new Blueprint('users')
    blueprint.id()
    expect(grammar.compileCreateIfNotExists('users', blueprint)).toBe(
      `IF OBJECT_ID(N'[users]', 'U') IS NULL CREATE TABLE [users] ([id] BIGINT NOT NULL IDENTITY(1,1) PRIMARY KEY)`,
    )
  })

  it('compileDropIfExists guards with OBJECT_ID, matching the reference framework', () => {
    expect(grammar.compileDropIfExists('users')).toBe(
      `IF OBJECT_ID(N'[users]', 'U') IS NOT NULL DROP TABLE [users]`,
    )
  })

  it('compileDrop is a plain DROP TABLE', () => {
    expect(grammar.compileDrop('users')).toBe('DROP TABLE [users]')
  })
})

describe('SqlServerSchemaGrammar — ALTER TABLE ADD/ALTER COLUMN', () => {
  const grammar = new SqlServerSchemaGrammar()

  it('compileAdd uses singular ADD, not ADD COLUMN', () => {
    const blueprint = new Blueprint('users')
    blueprint.string('nickname').nullable()
    expect(grammar.compileAdd('users', blueprint)).toBe(
      'ALTER TABLE [users] ADD [nickname] NVARCHAR(255) NULL',
    )
  })

  it('compileChange drops the existing default constraint by name before ALTER COLUMN', () => {
    const blueprint = new Blueprint('users')
    const column = blueprint.string('name', 100).change()
    const statements = grammar.compileChange('users', column)
    expect(statements).toHaveLength(2)
    expect(statements[0]).toContain('DECLARE @sql NVARCHAR(MAX)')
    expect(statements[0]).toContain("OBJECT_ID(N'[users]')")
    expect(statements[0]).toContain("[name] in ('name')")
    expect(statements[0]).toContain('[default_object_id] <> 0')
    expect(statements[1]).toBe('ALTER TABLE [users] ALTER COLUMN [name] NVARCHAR(100) NOT NULL')
    // change() never inlines a DEFAULT — SQL Server can't attach one to ALTER COLUMN directly.
    expect(statements[1]).not.toContain('DEFAULT')
  })

  it('compileChange re-adds a new default as its own ADD DEFAULT ... FOR statement', () => {
    const blueprint = new Blueprint('users')
    const column = blueprint.integer('age').default(18).change()
    const statements = grammar.compileChange('users', column)
    expect(statements).toHaveLength(3)
    expect(statements[2]).toBe(`ALTER TABLE [users] ADD DEFAULT '18' FOR [age]`)
  })

  it('the exact drop-default-constraint dynamic SQL, verified in full for one column', () => {
    const blueprint = new Blueprint('users')
    const column = blueprint.string('name').change()
    const [dropDefault] = grammar.compileChange('users', column)
    expect(dropDefault).toBe(
      `DECLARE @sql NVARCHAR(MAX) = ''; ` +
        `SELECT @sql += 'ALTER TABLE [users] DROP CONSTRAINT ' + OBJECT_NAME([default_object_id]) + ';' ` +
        `FROM sys.columns ` +
        `WHERE [object_id] = OBJECT_ID(N'[users]') AND [name] in ('name') AND [default_object_id] <> 0; ` +
        `EXEC(@sql)`,
    )
  })
})

describe('SqlServerSchemaGrammar — indexes', () => {
  const grammar = new SqlServerSchemaGrammar()

  it('compiles plain, unique, and spatial indexes', () => {
    const blueprint = new Blueprint('users')
    blueprint.index(['a', 'b'])
    blueprint.unique('email')
    blueprint.spatialIndex('location')
    const sql = grammar.compileIndexes('users', blueprint)
    expect(sql).toContain('CREATE INDEX [users_a_b_index] ON [users] ([a], [b])')
    expect(sql).toContain('CREATE UNIQUE INDEX [users_email_unique] ON [users] ([email])')
    expect(sql).toContain(
      'CREATE SPATIAL INDEX [users_location_spatialindex] ON [users] ([location])',
    )
  })

  it('fullText has no equivalent (no full-text catalog set up here) and throws clearly', () => {
    const blueprint = new Blueprint('users')
    blueprint.fullText('bio')
    expect(() => grammar.compileIndexes('users', blueprint)).toThrow(/full-text/)
  })
})

describe('SqlServerSchemaGrammar — structural commands', () => {
  const grammar = new SqlServerSchemaGrammar()

  it('dropIndex/dropUnique compile as DROP INDEX ... ON [table]', () => {
    const blueprint = new Blueprint('users')
    blueprint.dropIndex('users_email_index')
    blueprint.dropUnique(['email'])
    expect(grammar.compileCommands('users', blueprint)).toEqual([
      'DROP INDEX [users_email_index] ON [users]',
      'DROP INDEX [users_email_unique] ON [users]',
    ])
  })

  it('dropForeign compiles as ALTER TABLE ... DROP CONSTRAINT', () => {
    const blueprint = new Blueprint('posts')
    blueprint.dropForeign('posts_user_id_foreign')
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'ALTER TABLE [posts] DROP CONSTRAINT [posts_user_id_foreign]',
    ])
  })

  it('dropPrimary compiles as ALTER TABLE ... DROP CONSTRAINT when given an explicit name', () => {
    const blueprint = new Blueprint('users')
    blueprint.dropPrimary('users_pkey')
    expect(grammar.compileCommands('users', blueprint)).toEqual([
      'ALTER TABLE [users] DROP CONSTRAINT [users_pkey]',
    ])
  })

  it('dropPrimary without an explicit name throws — SQL Server auto-names the constraint', () => {
    const blueprint = new Blueprint('users')
    blueprint.dropPrimary()
    expect(() => grammar.compileCommands('users', blueprint)).toThrow(/auto-names/)
  })

  it("renameColumn compiles via sp_rename ... N'COLUMN'", () => {
    const blueprint = new Blueprint('users')
    blueprint.renameColumn('old', 'new')
    expect(grammar.compileCommands('users', blueprint)).toEqual([
      `sp_rename N'[users].[old]', [new], N'COLUMN'`,
    ])
  })

  it("renameIndex compiles via sp_rename ... N'INDEX'", () => {
    const blueprint = new Blueprint('users')
    blueprint.renameIndex('a', 'b')
    expect(grammar.compileCommands('users', blueprint)).toEqual([
      `sp_rename N'[users].[a]', [b], N'INDEX'`,
    ])
  })

  it("dropColumn drops the columns' default constraints first, then the columns", () => {
    const blueprint = new Blueprint('users')
    blueprint.dropColumn(['nickname', 'bio'])
    const statements = grammar.compileCommands('users', blueprint)
    expect(statements).toHaveLength(2)
    expect(statements[0]).toContain("[name] in ('nickname', 'bio')")
    expect(statements[1]).toBe('ALTER TABLE [users] DROP COLUMN [nickname], [bio]')
  })
})

describe('SqlServerSchemaGrammar — defects the verifier caught', () => {
  it('is reachable through the Schema facade for both driver spellings', async () => {
    // It was written, exported and tested, and reachable from nothing: the grammar registry had
    // no key for it, so every SQL Server connection fell through to the base grammar and emitted
    // double-quoted, SQLite-flavoured DDL.
    for (const dialect of ['sqlsrv', 'mssql']) {
      const statements: string[] = []
      const connection = {
        dialect,
        statement: async (sql: string) => {
          statements.push(sql)
          return { changes: 0, lastInsertId: 0 }
        },
        select: async () => [],
      } as unknown as ConstructorParameters<typeof Schema>[0]

      await new Schema(connection).create('users', (t) => {
        t.id()
        t.string('email')
      })

      expect(statements[0]).toContain('[users]')
      expect(statements[0]).toContain('IDENTITY(1,1)')
      expect(statements[0]).not.toContain('"users"')
    }
  })

  it('does not emit a SQLite PRAGMA for foreign-key toggling', () => {
    const grammar = new SqlServerSchemaGrammar()
    expect(grammar.compileDisableForeignKeyConstraints()).not.toContain('PRAGMA')
    expect(grammar.compileEnableForeignKeyConstraints()).not.toContain('PRAGMA')
    // The doubled CHECK is deliberate: the second validates existing rows, without which the
    // constraint comes back untrusted and the optimiser ignores it.
    expect(grammar.compileEnableForeignKeyConstraints()).toContain('WITH CHECK CHECK')
  })
})

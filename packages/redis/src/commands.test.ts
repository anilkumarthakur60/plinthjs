import { describe, expect, it } from 'vitest'

import { makeConnection } from './fake-socket'

describe('string commands (extended)', () => {
  it('mget writes prefixed keys and preserves nulls in the reply', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.mget('a', 'b', 'c')
    expect(socket.written()).toContain(
      '*4\r\n$4\r\nMGET\r\n$3\r\np:a\r\n$3\r\np:b\r\n$3\r\np:c\r\n',
    )
    socket.reply('*3\r\n$1\r\n1\r\n$-1\r\n$1\r\n3\r\n')
    expect(await pending).toStrictEqual(['1', null, '3'])
  })

  it('mset flattens the record into prefixed key/value pairs', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.mset({ a: '1', b: 2 })
    expect(socket.writeAt(0)).toBe(
      '*5\r\n$4\r\nMSET\r\n$3\r\np:a\r\n$1\r\n1\r\n$3\r\np:b\r\n$1\r\n2\r\n',
    )
    socket.reply('+OK\r\n')
    expect(await pending).toBe('OK')
  })

  it('msetnx resolves a boolean from the 0/1 reply', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const refused = connection.msetnx({ a: '1' })
    expect(socket.written()).toContain('$6\r\nMSETNX\r\n')
    socket.reply(':0\r\n')
    expect(await refused).toBe(false)

    const written = connection.msetnx({ a: '1' })
    socket.reply(':1\r\n')
    expect(await written).toBe(true)
  })

  it('getset returns the previous value and getdel the deleted one', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const swapping = connection.getset('k', 'new')
    expect(socket.written()).toContain('$6\r\nGETSET\r\n$1\r\nk\r\n$3\r\nnew\r\n')
    socket.reply('$3\r\nold\r\n')
    expect(await swapping).toBe('old')

    const deleting = connection.getdel('k')
    expect(socket.writeAt(1)).toBe('*2\r\n$6\r\nGETDEL\r\n$1\r\nk\r\n')
    socket.reply('$3\r\nnew\r\n')
    expect(await deleting).toBe('new')
  })

  it('getex encodes each expiry mode', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const p1 = connection.getex('k', { ex: 60 })
    socket.reply('$1\r\nv\r\n')
    expect(await p1).toBe('v')
    expect(socket.writeAt(0)).toBe('*4\r\n$5\r\nGETEX\r\n$1\r\nk\r\n$2\r\nEX\r\n$2\r\n60\r\n')

    const p2 = connection.getex('k', { persist: true })
    socket.reply('$1\r\nv\r\n')
    await p2
    expect(socket.writeAt(1)).toBe('*3\r\n$5\r\nGETEX\r\n$1\r\nk\r\n$7\r\nPERSIST\r\n')

    const p3 = connection.getex('missing', { exat: 1_700_000_000 })
    socket.reply('$-1\r\n')
    expect(await p3).toBeNull()
    expect(socket.writeAt(2)).toContain('$4\r\nEXAT\r\n$10\r\n1700000000\r\n')

    const p4 = connection.getex('k', { px: 1500, pxat: 2 })
    socket.reply('$1\r\nv\r\n')
    await p4
    expect(socket.writeAt(3)).toContain('$2\r\nPX\r\n$4\r\n1500\r\n$4\r\nPXAT\r\n$1\r\n2\r\n')
  })

  it('append and strlen resolve integers', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const appending = connection.append('k', 'tail')
    expect(socket.written()).toContain('$6\r\nAPPEND\r\n$1\r\nk\r\n$4\r\ntail\r\n')
    socket.reply(':9\r\n')
    expect(await appending).toBe(9)

    const measuring = connection.strlen('k')
    socket.reply(':9\r\n')
    expect(await measuring).toBe(9)
  })

  it('setnx resolves a boolean and setrange/getrange handle byte windows', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const setting = connection.setnx('k', 'v')
    expect(socket.written()).toContain('$5\r\nSETNX\r\n')
    socket.reply(':1\r\n')
    expect(await setting).toBe(true)

    const overwriting = connection.setrange('k', 5, 'world')
    expect(socket.writeAt(1)).toBe('*4\r\n$8\r\nSETRANGE\r\n$1\r\nk\r\n$1\r\n5\r\n$5\r\nworld\r\n')
    socket.reply(':10\r\n')
    expect(await overwriting).toBe(10)

    const slicing = connection.getrange('k', 0, 4)
    socket.reply('$5\r\nhello\r\n')
    expect(await slicing).toBe('hello')

    const empty = connection.getrange('missing', 0, -1)
    socket.reply('$0\r\n\r\n')
    expect(await empty).toBe('')
  })

  it('incrbyfloat parses the bulk-string float reply into a number', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.incrbyfloat('k', 0.5)
    expect(socket.written()).toContain('$11\r\nINCRBYFLOAT\r\n$1\r\nk\r\n$3\r\n0.5\r\n')
    socket.reply('$4\r\n10.5\r\n')
    const result = await pending
    expect(result).toBe(10.5)
    expect(typeof result).toBe('number')
  })
})

describe('key commands', () => {
  it('keys applies the prefix to the pattern', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.keys('user:*')
    expect(socket.writeAt(0)).toBe('*2\r\n$4\r\nKEYS\r\n$8\r\np:user:*\r\n')
    socket.reply('*2\r\n$3\r\np:a\r\n$3\r\np:b\r\n')
    expect(await pending).toStrictEqual(['p:a', 'p:b'])
  })

  it('scan encodes MATCH/COUNT/TYPE and decodes the cursor page', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.scan(0, { match: 'user:*', count: 100, type: 'string' })
    expect(socket.writeAt(0)).toBe(
      '*8\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nMATCH\r\n$6\r\nuser:*\r\n$5\r\nCOUNT\r\n$3\r\n100\r\n$4\r\nTYPE\r\n$6\r\nstring\r\n',
    )
    socket.reply('*2\r\n$2\r\n17\r\n*2\r\n$1\r\na\r\n$1\r\nb\r\n')
    expect(await pending).toStrictEqual({ cursor: '17', keys: ['a', 'b'] })
  })

  it('scanIterator walks pages until the cursor wraps to 0', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    socket.respondWith(
      '*2\r\n$1\r\n7\r\n*2\r\n$1\r\na\r\n$1\r\nb\r\n',
      '*2\r\n$1\r\n0\r\n*1\r\n$1\r\nc\r\n',
    )
    const keys: string[] = []
    for await (const key of connection.scanIterator({ match: 'x*' })) keys.push(key)
    expect(keys).toStrictEqual(['a', 'b', 'c'])
    expect(socket.writeAt(0)).toContain('$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nMATCH\r\n$2\r\nx*\r\n')
    expect(socket.writeAt(1)).toContain('$4\r\nSCAN\r\n$1\r\n7\r\n')
  })

  it('type/rename/renamenx/randomkey resolve their reply shapes (prefix on both keys)', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const typing = connection.type('k')
    socket.reply('+zset\r\n')
    expect(await typing).toBe('zset')

    const renaming = connection.rename('old', 'new')
    expect(socket.writeAt(1)).toBe('*3\r\n$6\r\nRENAME\r\n$5\r\np:old\r\n$5\r\np:new\r\n')
    socket.reply('+OK\r\n')
    expect(await renaming).toBe('OK')

    const guarded = connection.renamenx('old', 'new')
    expect(socket.writeAt(2)).toContain('$8\r\nRENAMENX\r\n$5\r\np:old\r\n$5\r\np:new\r\n')
    socket.reply(':0\r\n')
    expect(await guarded).toBe(false)

    const sampling = connection.randomkey()
    socket.reply('$3\r\np:k\r\n')
    expect(await sampling).toBe('p:k')
  })

  it('touch and unlink count over prefixed keys', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const touching = connection.touch('a', 'b')
    expect(socket.writeAt(0)).toBe('*3\r\n$5\r\nTOUCH\r\n$3\r\np:a\r\n$3\r\np:b\r\n')
    socket.reply(':2\r\n')
    expect(await touching).toBe(2)

    const unlinking = connection.unlink('a', 'b')
    expect(socket.writeAt(1)).toBe('*3\r\n$6\r\nUNLINK\r\n$3\r\np:a\r\n$3\r\np:b\r\n')
    socket.reply(':1\r\n')
    expect(await unlinking).toBe(1)
  })

  it('pexpire/expireat/pexpireat/persist resolve booleans and pttl the remaining ms', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const p1 = connection.pexpire('k', 1500)
    expect(socket.writeAt(0)).toBe('*3\r\n$7\r\nPEXPIRE\r\n$1\r\nk\r\n$4\r\n1500\r\n')
    socket.reply(':1\r\n')
    expect(await p1).toBe(true)

    const p2 = connection.expireat('k', 1_700_000_000)
    expect(socket.writeAt(1)).toContain('$8\r\nEXPIREAT\r\n$1\r\nk\r\n$10\r\n1700000000\r\n')
    socket.reply(':1\r\n')
    expect(await p2).toBe(true)

    const p3 = connection.pexpireat('k', 1_700_000_000_000)
    expect(socket.writeAt(2)).toContain('$9\r\nPEXPIREAT\r\n')
    socket.reply(':0\r\n')
    expect(await p3).toBe(false)

    const p4 = connection.pttl('k')
    socket.reply(':1499\r\n')
    expect(await p4).toBe(1499)

    const p5 = connection.persist('k')
    socket.reply(':1\r\n')
    expect(await p5).toBe(true)
  })

  it('dbsize resolves the key count', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.dbsize()
    expect(socket.writeAt(0)).toBe('*1\r\n$6\r\nDBSIZE\r\n')
    socket.reply(':42\r\n')
    expect(await pending).toBe(42)
  })
})

describe('hash commands (extended)', () => {
  it('hexists/hsetnx resolve booleans and hincrby/hincrbyfloat numbers', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const checking = connection.hexists('h', 'f')
    expect(socket.writeAt(0)).toBe('*3\r\n$7\r\nHEXISTS\r\n$1\r\nh\r\n$1\r\nf\r\n')
    socket.reply(':1\r\n')
    expect(await checking).toBe(true)

    const guarding = connection.hsetnx('h', 'f', 'v')
    socket.reply(':0\r\n')
    expect(await guarding).toBe(false)

    const incrementing = connection.hincrby('h', 'n', 5)
    expect(socket.writeAt(2)).toContain('$7\r\nHINCRBY\r\n$1\r\nh\r\n$1\r\nn\r\n$1\r\n5\r\n')
    socket.reply(':6\r\n')
    expect(await incrementing).toBe(6)

    const floating = connection.hincrbyfloat('h', 'n', 0.5)
    socket.reply('$3\r\n6.5\r\n')
    expect(await floating).toBe(6.5)
  })

  it('hkeys/hvals/hlen decode arrays and the field count', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const fields = connection.hkeys('h')
    socket.reply('*2\r\n$1\r\na\r\n$1\r\nb\r\n')
    expect(await fields).toStrictEqual(['a', 'b'])

    const values = connection.hvals('h')
    socket.reply('*2\r\n$1\r\n1\r\n$1\r\n2\r\n')
    expect(await values).toStrictEqual(['1', '2'])

    const counting = connection.hlen('h')
    socket.reply(':2\r\n')
    expect(await counting).toBe(2)
  })

  it('hmget preserves nulls for missing fields', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.hmget('h', 'a', 'nope', 'b')
    expect(socket.writeAt(0)).toBe(
      '*5\r\n$5\r\nHMGET\r\n$1\r\nh\r\n$1\r\na\r\n$4\r\nnope\r\n$1\r\nb\r\n',
    )
    socket.reply('*3\r\n$1\r\n1\r\n$-1\r\n$1\r\n2\r\n')
    expect(await pending).toStrictEqual(['1', null, '2'])
  })

  it('hrandfield returns one field without a count and an array with one', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const single = connection.hrandfield('h')
    expect(socket.writeAt(0)).toBe('*2\r\n$10\r\nHRANDFIELD\r\n$1\r\nh\r\n')
    socket.reply('$1\r\na\r\n')
    expect(await single).toBe('a')

    const many = connection.hrandfield('h', 2)
    expect(socket.writeAt(1)).toBe('*3\r\n$10\r\nHRANDFIELD\r\n$1\r\nh\r\n$1\r\n2\r\n')
    socket.reply('*2\r\n$1\r\na\r\n$1\r\nb\r\n')
    expect(await many).toStrictEqual(['a', 'b'])

    const missing = connection.hrandfield('nope')
    socket.reply('$-1\r\n')
    expect(await missing).toBeNull()
  })

  it('hscan decodes the cursor page into entries and hscanIterator walks all pairs', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const paging = connection.hscan('h', 0, { match: 'f*', count: 50 })
    expect(socket.writeAt(0)).toBe(
      '*7\r\n$5\r\nHSCAN\r\n$1\r\nh\r\n$1\r\n0\r\n$5\r\nMATCH\r\n$2\r\nf*\r\n$5\r\nCOUNT\r\n$2\r\n50\r\n',
    )
    socket.reply('*2\r\n$1\r\n0\r\n*4\r\n$1\r\na\r\n$1\r\n1\r\n$1\r\nb\r\n$1\r\n2\r\n')
    expect(await paging).toStrictEqual({ cursor: '0', entries: { a: '1', b: '2' } })

    socket.respondWith(
      '*2\r\n$1\r\n9\r\n*2\r\n$1\r\nc\r\n$1\r\n3\r\n',
      '*2\r\n$1\r\n0\r\n*2\r\n$1\r\nd\r\n$1\r\n4\r\n',
    )
    const pairs: [string, string][] = []
    for await (const pair of connection.hscanIterator('h')) pairs.push(pair)
    expect(pairs).toStrictEqual([
      ['c', '3'],
      ['d', '4'],
    ])
  })
})

describe('list commands (extended)', () => {
  it('lindex/lset/lrem/ltrim round-trip their replies', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const reading = connection.lindex('l', -1)
    expect(socket.writeAt(0)).toBe('*3\r\n$6\r\nLINDEX\r\n$1\r\nl\r\n$2\r\n-1\r\n')
    socket.reply('$4\r\nlast\r\n')
    expect(await reading).toBe('last')

    const writing = connection.lset('l', 0, 'head')
    expect(socket.writeAt(1)).toBe('*4\r\n$4\r\nLSET\r\n$1\r\nl\r\n$1\r\n0\r\n$4\r\nhead\r\n')
    socket.reply('+OK\r\n')
    expect(await writing).toBe('OK')

    const removing = connection.lrem('l', -2, 'x')
    expect(socket.writeAt(2)).toContain('$4\r\nLREM\r\n$1\r\nl\r\n$2\r\n-2\r\n$1\r\nx\r\n')
    socket.reply(':2\r\n')
    expect(await removing).toBe(2)

    const trimming = connection.ltrim('l', 0, 99)
    socket.reply('+OK\r\n')
    expect(await trimming).toBe('OK')
  })

  it('linsert places relative to the pivot and reports the length', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.linsert('l', 'BEFORE', 'pivot', 'new')
    expect(socket.writeAt(0)).toBe(
      '*5\r\n$7\r\nLINSERT\r\n$1\r\nl\r\n$6\r\nBEFORE\r\n$5\r\npivot\r\n$3\r\nnew\r\n',
    )
    socket.reply(':4\r\n')
    expect(await pending).toBe(4)
  })

  it('lpos returns one index, an array with COUNT, and null when absent', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const single = connection.lpos('l', 'x')
    expect(socket.writeAt(0)).toBe('*3\r\n$4\r\nLPOS\r\n$1\r\nl\r\n$1\r\nx\r\n')
    socket.reply(':2\r\n')
    expect(await single).toBe(2)

    const many = connection.lpos('l', 'x', { rank: -1, count: 2 })
    expect(socket.writeAt(1)).toBe(
      '*7\r\n$4\r\nLPOS\r\n$1\r\nl\r\n$1\r\nx\r\n$4\r\nRANK\r\n$2\r\n-1\r\n$5\r\nCOUNT\r\n$1\r\n2\r\n',
    )
    socket.reply('*2\r\n:5\r\n:2\r\n')
    expect(await many).toStrictEqual([5, 2])

    const missing = connection.lpos('l', 'nope')
    socket.reply('$-1\r\n')
    expect(await missing).toBeNull()
  })

  it('lmove and rpoplpush shuttle elements between prefixed lists', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const moving = connection.lmove('src', 'dst', 'LEFT', 'RIGHT')
    expect(socket.writeAt(0)).toBe(
      '*5\r\n$5\r\nLMOVE\r\n$5\r\np:src\r\n$5\r\np:dst\r\n$4\r\nLEFT\r\n$5\r\nRIGHT\r\n',
    )
    socket.reply('$1\r\na\r\n')
    expect(await moving).toBe('a')

    const rotating = connection.rpoplpush('src', 'dst')
    expect(socket.writeAt(1)).toBe('*3\r\n$9\r\nRPOPLPUSH\r\n$5\r\np:src\r\n$5\r\np:dst\r\n')
    socket.reply('$-1\r\n')
    expect(await rotating).toBeNull()
  })

  it('lpushx/rpushx only push onto existing lists (0 when missing)', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const left = connection.lpushx('l', 'a', 'b')
    expect(socket.writeAt(0)).toBe('*4\r\n$6\r\nLPUSHX\r\n$1\r\nl\r\n$1\r\na\r\n$1\r\nb\r\n')
    socket.reply(':5\r\n')
    expect(await left).toBe(5)

    const right = connection.rpushx('missing', 'a')
    socket.reply(':0\r\n')
    expect(await right).toBe(0)
  })
})

describe('set commands (extended)', () => {
  it('scard/sismember/smismember decode counts and booleans', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const counting = connection.scard('s')
    socket.reply(':3\r\n')
    expect(await counting).toBe(3)

    const checking = connection.sismember('s', 'x')
    expect(socket.writeAt(1)).toBe('*3\r\n$9\r\nSISMEMBER\r\n$1\r\ns\r\n$1\r\nx\r\n')
    socket.reply(':0\r\n')
    expect(await checking).toBe(false)

    const multi = connection.smismember('s', 'x', 'y')
    expect(socket.writeAt(2)).toBe('*4\r\n$10\r\nSMISMEMBER\r\n$1\r\ns\r\n$1\r\nx\r\n$1\r\ny\r\n')
    socket.reply('*2\r\n:1\r\n:0\r\n')
    expect(await multi).toStrictEqual([true, false])
  })

  it('spop and srandmember return one member, or an array with a count', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const one = connection.spop('s')
    expect(socket.writeAt(0)).toBe('*2\r\n$4\r\nSPOP\r\n$1\r\ns\r\n')
    socket.reply('$1\r\nx\r\n')
    expect(await one).toBe('x')

    const many = connection.spop('s', 2)
    expect(socket.writeAt(1)).toBe('*3\r\n$4\r\nSPOP\r\n$1\r\ns\r\n$1\r\n2\r\n')
    socket.reply('*2\r\n$1\r\ny\r\n$1\r\nz\r\n')
    expect(await many).toStrictEqual(['y', 'z'])

    const sampled = connection.srandmember('s', -3)
    expect(socket.writeAt(2)).toContain('$11\r\nSRANDMEMBER\r\n$1\r\ns\r\n$2\r\n-3\r\n')
    socket.reply('*3\r\n$1\r\nx\r\n$1\r\nx\r\n$1\r\ny\r\n')
    expect(await sampled).toStrictEqual(['x', 'x', 'y'])

    const empty = connection.srandmember('missing')
    socket.reply('$-1\r\n')
    expect(await empty).toBeNull()
  })

  it('sinter/sunion/sdiff decode member arrays over prefixed keys', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const intersecting = connection.sinter('a', 'b')
    expect(socket.writeAt(0)).toBe('*3\r\n$6\r\nSINTER\r\n$3\r\np:a\r\n$3\r\np:b\r\n')
    socket.reply('*1\r\n$1\r\nx\r\n')
    expect(await intersecting).toStrictEqual(['x'])

    const uniting = connection.sunion('a', 'b')
    socket.reply('*2\r\n$1\r\nx\r\n$1\r\ny\r\n')
    expect(await uniting).toStrictEqual(['x', 'y'])

    const differing = connection.sdiff('a', 'b')
    socket.reply('*1\r\n$1\r\nz\r\n')
    expect(await differing).toStrictEqual(['z'])
  })

  it('sinterstore/sunionstore/sdiffstore prefix the destination and resolve cardinality', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const inter = connection.sinterstore('dst', 'a', 'b')
    expect(socket.writeAt(0)).toBe(
      '*4\r\n$11\r\nSINTERSTORE\r\n$5\r\np:dst\r\n$3\r\np:a\r\n$3\r\np:b\r\n',
    )
    socket.reply(':1\r\n')
    expect(await inter).toBe(1)

    const union = connection.sunionstore('dst', 'a')
    expect(socket.writeAt(1)).toContain('$11\r\nSUNIONSTORE\r\n$5\r\np:dst\r\n$3\r\np:a\r\n')
    socket.reply(':3\r\n')
    expect(await union).toBe(3)

    const diff = connection.sdiffstore('dst', 'a', 'b')
    expect(socket.writeAt(2)).toContain('$10\r\nSDIFFSTORE\r\n')
    socket.reply(':2\r\n')
    expect(await diff).toBe(2)
  })

  it('smove resolves a boolean and sscan/sscanIterator walk the set', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const moving = connection.smove('src', 'dst', 'x')
    expect(socket.writeAt(0)).toBe('*4\r\n$5\r\nSMOVE\r\n$3\r\nsrc\r\n$3\r\ndst\r\n$1\r\nx\r\n')
    socket.reply(':1\r\n')
    expect(await moving).toBe(true)

    const paging = connection.sscan('s', '4', { count: 10 })
    expect(socket.writeAt(1)).toBe(
      '*5\r\n$5\r\nSSCAN\r\n$1\r\ns\r\n$1\r\n4\r\n$5\r\nCOUNT\r\n$2\r\n10\r\n',
    )
    socket.reply('*2\r\n$1\r\n0\r\n*2\r\n$1\r\nx\r\n$1\r\ny\r\n')
    expect(await paging).toStrictEqual({ cursor: '0', members: ['x', 'y'] })

    socket.respondWith('*2\r\n$1\r\n3\r\n*1\r\n$1\r\na\r\n', '*2\r\n$1\r\n0\r\n*1\r\n$1\r\nb\r\n')
    const members: string[] = []
    for await (const member of connection.sscanIterator('s')) members.push(member)
    expect(members).toStrictEqual(['a', 'b'])
  })
})

describe('sorted-set commands', () => {
  it('zadd writes score/member pairs and resolves the added count', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.zadd('z', [
      { score: 1, member: 'a' },
      { score: 2.5, member: 'b' },
    ])
    expect(socket.writeAt(0)).toBe(
      '*6\r\n$4\r\nZADD\r\n$3\r\np:z\r\n$1\r\n1\r\n$1\r\na\r\n$3\r\n2.5\r\n$1\r\nb\r\n',
    )
    socket.reply(':2\r\n')
    expect(await pending).toBe(2)
  })

  it('zadd encodes the NX/XX/GT/LT/CH flags before the pairs', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const p1 = connection.zadd('z', [{ score: 1, member: 'a' }], { nx: true, ch: true })
    socket.reply(':1\r\n')
    await p1
    expect(socket.writeAt(0)).toBe(
      '*6\r\n$4\r\nZADD\r\n$1\r\nz\r\n$2\r\nNX\r\n$2\r\nCH\r\n$1\r\n1\r\n$1\r\na\r\n',
    )

    const p2 = connection.zadd('z', [{ score: 1, member: 'a' }], { xx: true, gt: true })
    socket.reply(':0\r\n')
    await p2
    expect(socket.writeAt(1)).toContain('$2\r\nXX\r\n$2\r\nGT\r\n')

    const p3 = connection.zadd('z', [{ score: 1, member: 'a' }], { lt: true })
    socket.reply(':0\r\n')
    await p3
    expect(socket.writeAt(2)).toContain('$2\r\nLT\r\n')
  })

  it('zrange supports BYSCORE/BYLEX/REV/LIMIT and a WITHSCORES variant', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const plain = connection.zrange('z', 0, -1)
    expect(socket.writeAt(0)).toBe('*4\r\n$6\r\nZRANGE\r\n$1\r\nz\r\n$1\r\n0\r\n$2\r\n-1\r\n')
    socket.reply('*2\r\n$1\r\na\r\n$1\r\nb\r\n')
    expect(await plain).toStrictEqual(['a', 'b'])

    const byScore = connection.zrange('z', '(1', '+inf', {
      byscore: true,
      limit: { offset: 0, count: 2 },
    })
    socket.reply('*1\r\n$1\r\na\r\n')
    await byScore
    expect(socket.writeAt(1)).toContain('$7\r\nBYSCORE\r\n$5\r\nLIMIT\r\n$1\r\n0\r\n$1\r\n2\r\n')

    const byLex = connection.zrange('z', '[a', '[c', { bylex: true })
    socket.reply('*1\r\n$1\r\na\r\n')
    await byLex
    expect(socket.writeAt(2)).toContain('$2\r\n[a\r\n$2\r\n[c\r\n$5\r\nBYLEX\r\n')

    const scored = connection.zrangeWithScores('z', 0, -1, { rev: true })
    socket.reply('*4\r\n$1\r\na\r\n$1\r\n1\r\n$1\r\nb\r\n$3\r\n2.5\r\n')
    expect(await scored).toStrictEqual([
      { member: 'a', score: 1 },
      { member: 'b', score: 2.5 },
    ])
    expect(socket.writeAt(3)).toContain('$3\r\nREV\r\n$10\r\nWITHSCORES\r\n')
  })

  it('zrangebyscore and zrevrangebyscore encode bounds, LIMIT and WITHSCORES', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const ascending = connection.zrangebyscore('z', '-inf', '(5', {
      limit: { offset: 1, count: 3 },
    })
    expect(socket.writeAt(0)).toBe(
      '*7\r\n$13\r\nZRANGEBYSCORE\r\n$1\r\nz\r\n$4\r\n-inf\r\n$2\r\n(5\r\n$5\r\nLIMIT\r\n$1\r\n1\r\n$1\r\n3\r\n',
    )
    socket.reply('*1\r\n$1\r\na\r\n')
    expect(await ascending).toStrictEqual(['a'])

    const ascendingScored = connection.zrangebyscoreWithScores('z', 0, 10)
    expect(socket.writeAt(1)).toContain(
      '$13\r\nZRANGEBYSCORE\r\n$1\r\nz\r\n$1\r\n0\r\n$2\r\n10\r\n$10\r\nWITHSCORES\r\n',
    )
    socket.reply('*2\r\n$1\r\na\r\n$1\r\n2\r\n')
    expect(await ascendingScored).toStrictEqual([{ member: 'a', score: 2 }])

    const descending = connection.zrevrangebyscore('z', '+inf', 0)
    expect(socket.writeAt(2)).toBe(
      '*4\r\n$16\r\nZREVRANGEBYSCORE\r\n$1\r\nz\r\n$4\r\n+inf\r\n$1\r\n0\r\n',
    )
    socket.reply('*2\r\n$1\r\nb\r\n$1\r\na\r\n')
    expect(await descending).toStrictEqual(['b', 'a'])

    const descendingScored = connection.zrevrangebyscoreWithScores('z', 10, 0, {
      limit: { offset: 0, count: 1 },
    })
    expect(socket.writeAt(3)).toContain(
      '$10\r\nWITHSCORES\r\n$5\r\nLIMIT\r\n$1\r\n0\r\n$1\r\n1\r\n',
    )
    socket.reply('*2\r\n$1\r\nb\r\n$1\r\n9\r\n')
    expect(await descendingScored).toStrictEqual([{ member: 'b', score: 9 }])
  })

  it('zrevrange returns members descending, with a WITHSCORES variant', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const plain = connection.zrevrange('z', 0, 1)
    expect(socket.writeAt(0)).toBe('*4\r\n$9\r\nZREVRANGE\r\n$1\r\nz\r\n$1\r\n0\r\n$1\r\n1\r\n')
    socket.reply('*2\r\n$1\r\nb\r\n$1\r\na\r\n')
    expect(await plain).toStrictEqual(['b', 'a'])

    const scored = connection.zrevrangeWithScores('z', 0, -1)
    expect(socket.writeAt(1)).toContain('$10\r\nWITHSCORES\r\n')
    socket.reply('*4\r\n$1\r\nb\r\n$1\r\n2\r\n$1\r\na\r\n$1\r\n1\r\n')
    expect(await scored).toStrictEqual([
      { member: 'b', score: 2 },
      { member: 'a', score: 1 },
    ])
  })

  it('zrem/zcard/zcount resolve integers (exclusive and infinite bounds pass through)', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const removing = connection.zrem('z', 'a', 'b')
    expect(socket.writeAt(0)).toBe('*4\r\n$4\r\nZREM\r\n$1\r\nz\r\n$1\r\na\r\n$1\r\nb\r\n')
    socket.reply(':2\r\n')
    expect(await removing).toBe(2)

    const counting = connection.zcard('z')
    socket.reply(':5\r\n')
    expect(await counting).toBe(5)

    const ranging = connection.zcount('z', '(1', '+inf')
    expect(socket.writeAt(2)).toBe('*4\r\n$6\r\nZCOUNT\r\n$1\r\nz\r\n$2\r\n(1\r\n$4\r\n+inf\r\n')
    socket.reply(':3\r\n')
    expect(await ranging).toBe(3)
  })

  it('zscore/zmscore parse float scores and preserve nulls', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const scoring = connection.zscore('z', 'a')
    expect(socket.writeAt(0)).toBe('*3\r\n$6\r\nZSCORE\r\n$1\r\nz\r\n$1\r\na\r\n')
    socket.reply('$3\r\n1.5\r\n')
    expect(await scoring).toBe(1.5)

    const missing = connection.zscore('z', 'nope')
    socket.reply('$-1\r\n')
    expect(await missing).toBeNull()

    const multi = connection.zmscore('z', 'a', 'nope', 'b')
    expect(socket.writeAt(2)).toContain('$7\r\nZMSCORE\r\n')
    socket.reply('*3\r\n$3\r\n1.5\r\n$-1\r\n$1\r\n3\r\n')
    expect(await multi).toStrictEqual([1.5, null, 3])
  })

  it('zincrby parses the new score and zrank/zrevrank yield ranks or null', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const incrementing = connection.zincrby('z', 2.5, 'a')
    expect(socket.writeAt(0)).toBe('*4\r\n$7\r\nZINCRBY\r\n$1\r\nz\r\n$3\r\n2.5\r\n$1\r\na\r\n')
    socket.reply('$3\r\n4.5\r\n')
    expect(await incrementing).toBe(4.5)

    const ranking = connection.zrank('z', 'a')
    socket.reply(':0\r\n')
    expect(await ranking).toBe(0)

    const reversed = connection.zrevrank('z', 'a')
    socket.reply(':4\r\n')
    expect(await reversed).toBe(4)

    const absent = connection.zrank('z', 'nope')
    socket.reply('$-1\r\n')
    expect(await absent).toBeNull()
  })

  it('zpopmin/zpopmax decode the popped member/score pairs', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const lowest = connection.zpopmin('z')
    expect(socket.writeAt(0)).toBe('*2\r\n$7\r\nZPOPMIN\r\n$1\r\nz\r\n')
    socket.reply('*2\r\n$1\r\na\r\n$1\r\n1\r\n')
    expect(await lowest).toStrictEqual([{ member: 'a', score: 1 }])

    const highest = connection.zpopmax('z', 2)
    expect(socket.writeAt(1)).toBe('*3\r\n$7\r\nZPOPMAX\r\n$1\r\nz\r\n$1\r\n2\r\n')
    socket.reply('*4\r\n$1\r\nc\r\n$1\r\n9\r\n$1\r\nb\r\n$1\r\n8\r\n')
    expect(await highest).toStrictEqual([
      { member: 'c', score: 9 },
      { member: 'b', score: 8 },
    ])

    const empty = connection.zpopmin('missing')
    socket.reply('*0\r\n')
    expect(await empty).toStrictEqual([])
  })

  it('zrangestore prefixes both keys and forwards the range modifiers', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.zrangestore('dst', 'src', 0, -1, { rev: true })
    expect(socket.writeAt(0)).toBe(
      '*6\r\n$11\r\nZRANGESTORE\r\n$5\r\np:dst\r\n$5\r\np:src\r\n$1\r\n0\r\n$2\r\n-1\r\n$3\r\nREV\r\n',
    )
    socket.reply(':4\r\n')
    expect(await pending).toBe(4)
  })

  it('zremrangebyscore and zremrangebyrank resolve the removed count', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const byScore = connection.zremrangebyscore('z', '-inf', '(2')
    expect(socket.writeAt(0)).toBe(
      '*4\r\n$16\r\nZREMRANGEBYSCORE\r\n$1\r\nz\r\n$4\r\n-inf\r\n$2\r\n(2\r\n',
    )
    socket.reply(':2\r\n')
    expect(await byScore).toBe(2)

    const byRank = connection.zremrangebyrank('z', 0, 1)
    expect(socket.writeAt(1)).toContain('$15\r\nZREMRANGEBYRANK\r\n')
    socket.reply(':2\r\n')
    expect(await byRank).toBe(2)
  })

  it('zinterstore/zunionstore encode numkeys, WEIGHTS and AGGREGATE over prefixed keys', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const inter = connection.zinterstore('dst', ['a', 'b'], {
      weights: [2, 3],
      aggregate: 'MAX',
    })
    expect(socket.writeAt(0)).toBe(
      '*10\r\n$11\r\nZINTERSTORE\r\n$5\r\np:dst\r\n$1\r\n2\r\n$3\r\np:a\r\n$3\r\np:b\r\n$7\r\nWEIGHTS\r\n$1\r\n2\r\n$1\r\n3\r\n$9\r\nAGGREGATE\r\n$3\r\nMAX\r\n',
    )
    socket.reply(':2\r\n')
    expect(await inter).toBe(2)

    const union = connection.zunionstore('dst', ['a', 'b'])
    expect(socket.writeAt(1)).toBe(
      '*5\r\n$11\r\nZUNIONSTORE\r\n$5\r\np:dst\r\n$1\r\n2\r\n$3\r\np:a\r\n$3\r\np:b\r\n',
    )
    socket.reply(':5\r\n')
    expect(await union).toBe(5)
  })

  it('zscan decodes member/score pages and zscanIterator walks them', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const paging = connection.zscan('z', 0, { match: 'a*' })
    expect(socket.writeAt(0)).toBe(
      '*5\r\n$5\r\nZSCAN\r\n$1\r\nz\r\n$1\r\n0\r\n$5\r\nMATCH\r\n$2\r\na*\r\n',
    )
    socket.reply('*2\r\n$1\r\n0\r\n*4\r\n$1\r\na\r\n$1\r\n1\r\n$1\r\nb\r\n$3\r\n2.5\r\n')
    expect(await paging).toStrictEqual({
      cursor: '0',
      members: [
        { member: 'a', score: 1 },
        { member: 'b', score: 2.5 },
      ],
    })

    socket.respondWith(
      '*2\r\n$1\r\n6\r\n*2\r\n$1\r\nc\r\n$1\r\n3\r\n',
      '*2\r\n$1\r\n0\r\n*2\r\n$1\r\nd\r\n$1\r\n4\r\n',
    )
    const members: { member: string; score: number }[] = []
    for await (const member of connection.zscanIterator('z')) members.push(member)
    expect(members).toStrictEqual([
      { member: 'c', score: 3 },
      { member: 'd', score: 4 },
    ])
  })
})

describe('transaction commands', () => {
  it('watch/unwatch/discard resolve OK (watch applies the prefix)', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const watching = connection.watch('a', 'b')
    expect(socket.writeAt(0)).toBe('*3\r\n$5\r\nWATCH\r\n$3\r\np:a\r\n$3\r\np:b\r\n')
    socket.reply('+OK\r\n')
    expect(await watching).toBe('OK')

    const unwatching = connection.unwatch()
    expect(socket.writeAt(1)).toBe('*1\r\n$7\r\nUNWATCH\r\n')
    socket.reply('+OK\r\n')
    expect(await unwatching).toBe('OK')

    const discarding = connection.discard()
    expect(socket.writeAt(2)).toBe('*1\r\n$7\r\nDISCARD\r\n')
    socket.reply('+OK\r\n')
    expect(await discarding).toBe('OK')
  })

  it('a watched multi that the server aborts resolves null', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const watching = connection.watch('k')
    socket.reply('+OK\r\n')
    await watching

    const pending = connection.multi([['SET', 'k', 'v']])
    // MULTI -> +OK, queued -> +QUEUED, EXEC -> null array (aborted by the watch).
    socket.reply('+OK\r\n+QUEUED\r\n*-1\r\n')
    expect(await pending).toBeNull()
  })
})

describe('scripting commands', () => {
  it('scriptLoad returns the digest and evalsha addresses it with prefixed keys', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const loading = connection.scriptLoad('return 1')
    expect(socket.writeAt(0)).toBe('*3\r\n$6\r\nSCRIPT\r\n$4\r\nLOAD\r\n$8\r\nreturn 1\r\n')
    socket.reply('$5\r\nsha-1\r\n')
    expect(await loading).toBe('sha-1')

    const running = connection.evalsha('sha-1', ['k'], ['a1'])
    expect(socket.writeAt(1)).toBe(
      '*5\r\n$7\r\nEVALSHA\r\n$5\r\nsha-1\r\n$1\r\n1\r\n$3\r\np:k\r\n$2\r\na1\r\n',
    )
    socket.reply(':1\r\n')
    expect(await running).toBe(1)
  })

  it('scriptExists maps the 0/1 array to booleans and scriptFlush passes the mode', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const checking = connection.scriptExists('aa', 'bb')
    expect(socket.writeAt(0)).toBe('*4\r\n$6\r\nSCRIPT\r\n$6\r\nEXISTS\r\n$2\r\naa\r\n$2\r\nbb\r\n')
    socket.reply('*2\r\n:1\r\n:0\r\n')
    expect(await checking).toStrictEqual([true, false])

    const flushing = connection.scriptFlush('ASYNC')
    expect(socket.writeAt(1)).toBe('*3\r\n$6\r\nSCRIPT\r\n$5\r\nFLUSH\r\n$5\r\nASYNC\r\n')
    socket.reply('+OK\r\n')
    expect(await flushing).toBe('OK')

    const plain = connection.scriptFlush()
    expect(socket.writeAt(2)).toBe('*2\r\n$6\r\nSCRIPT\r\n$5\r\nFLUSH\r\n')
    socket.reply('+OK\r\n')
    expect(await plain).toBe('OK')
  })
})

describe('server commands', () => {
  it('info passes the section and returns the raw report', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const sectioned = connection.info('memory')
    expect(socket.writeAt(0)).toBe('*2\r\n$4\r\nINFO\r\n$6\r\nmemory\r\n')
    socket.reply('$24\r\nused_memory:1024\r\nrole:m\r\n')
    expect(await sectioned).toBe('used_memory:1024\r\nrole:m')

    const full = connection.info()
    expect(socket.writeAt(1)).toBe('*1\r\n$4\r\nINFO\r\n')
    socket.reply('$-1\r\n')
    expect(await full).toBe('')
  })

  it('flushall resolves OK and time decodes seconds/microseconds', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const flushing = connection.flushall()
    expect(socket.writeAt(0)).toBe('*1\r\n$8\r\nFLUSHALL\r\n')
    socket.reply('+OK\r\n')
    expect(await flushing).toBe('OK')

    const clock = connection.time()
    expect(socket.writeAt(1)).toBe('*1\r\n$4\r\nTIME\r\n')
    socket.reply('*2\r\n$10\r\n1700000000\r\n$6\r\n123456\r\n')
    expect(await clock).toStrictEqual({ seconds: 1_700_000_000, microseconds: 123_456 })
  })
})

describe('stream commands', () => {
  it('xadd flattens the fields and returns the assigned entry id', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.xadd('s', '*', { type: 'order', amount: 5 })
    expect(socket.writeAt(0)).toBe(
      '*7\r\n$4\r\nXADD\r\n$3\r\np:s\r\n$1\r\n*\r\n$4\r\ntype\r\n$5\r\norder\r\n$6\r\namount\r\n$1\r\n5\r\n',
    )
    socket.reply('$15\r\n1700000000000-0\r\n')
    expect(await pending).toBe('1700000000000-0')
  })

  it('xlen and xdel resolve integers', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const counting = connection.xlen('s')
    expect(socket.writeAt(0)).toBe('*2\r\n$4\r\nXLEN\r\n$1\r\ns\r\n')
    socket.reply(':3\r\n')
    expect(await counting).toBe(3)

    const deleting = connection.xdel('s', '1-0', '2-0')
    expect(socket.writeAt(1)).toBe('*4\r\n$4\r\nXDEL\r\n$1\r\ns\r\n$3\r\n1-0\r\n$3\r\n2-0\r\n')
    socket.reply(':2\r\n')
    expect(await deleting).toBe(2)
  })

  it('xrange decodes entries (default - / + bounds) and forwards COUNT', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.xrange('s')
    expect(socket.writeAt(0)).toBe('*4\r\n$6\r\nXRANGE\r\n$1\r\ns\r\n$1\r\n-\r\n$1\r\n+\r\n')
    socket.reply(
      '*2\r\n*2\r\n$3\r\n1-0\r\n*2\r\n$1\r\na\r\n$1\r\n1\r\n*2\r\n$3\r\n2-0\r\n*4\r\n$1\r\nb\r\n$1\r\n2\r\n$1\r\nc\r\n$1\r\n3\r\n',
    )
    expect(await pending).toStrictEqual([
      { id: '1-0', fields: { a: '1' } },
      { id: '2-0', fields: { b: '2', c: '3' } },
    ])

    const counted = connection.xrange('s', '1-0', '+', 10)
    expect(socket.writeAt(1)).toBe(
      '*6\r\n$6\r\nXRANGE\r\n$1\r\ns\r\n$3\r\n1-0\r\n$1\r\n+\r\n$5\r\nCOUNT\r\n$2\r\n10\r\n',
    )
    socket.reply('*0\r\n')
    expect(await counted).toStrictEqual([])
  })

  it('xrevrange writes end before start, newest first', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.xrevrange('s')
    expect(socket.writeAt(0)).toBe('*4\r\n$9\r\nXREVRANGE\r\n$1\r\ns\r\n$1\r\n+\r\n$1\r\n-\r\n')
    socket.reply('*1\r\n*2\r\n$3\r\n2-0\r\n*2\r\n$1\r\nb\r\n$1\r\n2\r\n')
    expect(await pending).toStrictEqual([{ id: '2-0', fields: { b: '2' } }])
  })

  it('xread encodes COUNT and STREAMS (keys then ids) and decodes per-stream entries', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.xread({ s: '0', t: '5-0' }, { count: 5 })
    expect(socket.writeAt(0)).toBe(
      '*8\r\n$5\r\nXREAD\r\n$5\r\nCOUNT\r\n$1\r\n5\r\n$7\r\nSTREAMS\r\n$1\r\ns\r\n$1\r\nt\r\n$1\r\n0\r\n$3\r\n5-0\r\n',
    )
    socket.reply(
      '*2\r\n*2\r\n$1\r\ns\r\n*1\r\n*2\r\n$3\r\n1-0\r\n*2\r\n$1\r\na\r\n$1\r\n1\r\n*2\r\n$1\r\nt\r\n*1\r\n*2\r\n$3\r\n6-0\r\n*2\r\n$1\r\nb\r\n$1\r\n2\r\n',
    )
    expect(await pending).toStrictEqual([
      { stream: 's', entries: [{ id: '1-0', fields: { a: '1' } }] },
      { stream: 't', entries: [{ id: '6-0', fields: { b: '2' } }] },
    ])
  })

  it('xread resolves an empty array for the nil no-news reply', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const pending = connection.xread({ s: '$' })
    expect(socket.writeAt(0)).toBe('*4\r\n$5\r\nXREAD\r\n$7\r\nSTREAMS\r\n$3\r\np:s\r\n$1\r\n$\r\n')
    socket.reply('*-1\r\n')
    expect(await pending).toStrictEqual([])
  })
})

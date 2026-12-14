/**
 * A tiny in-process Memcached text-protocol server for tests: set/add/cas/get/gets/delete/incr/
 * decr/touch/flush_all, with expiry and CAS tokens. Only what `MemcachedStore` speaks.
 */

import net from 'node:net'

interface Item {
  data: string
  expiresAt: number | null
  cas: number
}

const noop = (): void => undefined

export interface FakeMemcached {
  port: number
  items: Map<string, Item>
  close(): Promise<void>
}

export async function startFakeMemcached(now: () => number = Date.now): Promise<FakeMemcached> {
  const items = new Map<string, Item>()
  let casCounter = 0
  const sockets = new Set<net.Socket>()
  const live = (key: string): Item | undefined => {
    const item = items.get(key)
    if (item === undefined) return undefined
    if (item.expiresAt !== null && item.expiresAt <= now()) {
      items.delete(key)
      return undefined
    }
    return item
  }
  const expiry = (exptime: number): number | null =>
    exptime === 0
      ? null
      : exptime < 0
        ? now() - 1
        : exptime > 2_592_000
          ? exptime * 1000
          : now() + exptime * 1000

  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', noop)
    let buffer = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end === -1) return
        const parts = buffer.toString('utf8', 0, end).split(' ')
        const command = parts[0] ?? ''
        if (command === 'set' || command === 'add' || command === 'cas') {
          const bytes = Number(parts[4])
          if (buffer.length < end + 2 + bytes + 2) return
          const data = buffer.toString('utf8', end + 2, end + 2 + bytes)
          buffer = buffer.subarray(end + 2 + bytes + 2)
          const key = parts[1] ?? ''
          const current = live(key)
          let ok = true
          if (command === 'add' && current !== undefined) ok = false
          if (command === 'cas') {
            if (current === undefined) {
              socket.write('NOT_FOUND\r\n')
              continue
            }
            ok = String(current.cas) === parts[5]
          }
          if (ok) items.set(key, { data, expiresAt: expiry(Number(parts[3])), cas: ++casCounter })
          socket.write(ok ? 'STORED\r\n' : command === 'cas' ? 'EXISTS\r\n' : 'NOT_STORED\r\n')
          continue
        }
        buffer = buffer.subarray(end + 2)
        const key = parts[1] ?? ''
        const item = live(key)
        switch (command) {
          case 'get':
          case 'gets': {
            socket.write(
              item === undefined
                ? 'END\r\n'
                : `VALUE ${key} 0 ${String(Buffer.byteLength(item.data))}${command === 'gets' ? ` ${String(item.cas)}` : ''}\r\n${item.data}\r\nEND\r\n`,
            )

            break
          }
          case 'delete': {
            socket.write(item === undefined ? 'NOT_FOUND\r\n' : 'DELETED\r\n')
            items.delete(key)

            break
          }
          case 'incr':
          case 'decr': {
            if (item === undefined) socket.write('NOT_FOUND\r\n')
            else if (/^\d+$/.test(item.data)) {
              const by = Number(parts[2])
              const next =
                command === 'incr' ? Number(item.data) + by : Math.max(0, Number(item.data) - by)
              item.data = String(next)
              item.cas = ++casCounter
              socket.write(`${String(next)}\r\n`)
            } else {
              socket.write('CLIENT_ERROR cannot increment or decrement non-numeric value\r\n')
            }

            break
          }
          case 'touch': {
            if (item === undefined) socket.write('NOT_FOUND\r\n')
            else {
              item.expiresAt = expiry(Number(parts[2]))
              socket.write('TOUCHED\r\n')
            }

            break
          }
          case 'flush_all': {
            items.clear()
            socket.write('OK\r\n')

            break
          }
          default: {
            socket.write('ERROR\r\n')
          }
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as net.AddressInfo
  return {
    port,
    items,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => {
          resolve()
        })
      }),
  }
}

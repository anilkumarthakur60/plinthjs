/**
 * The Node `node:http` adapter. It bridges a
 * live {@link IncomingMessage}/{@link ServerResponse} to Plinth's {@link Request}/{@link Response}
 * via the {@link HttpKernel}: read and parse the request, hand it to the kernel, flush the response.
 */
import { createServer as createNodeServer } from 'node:http'

import { PayloadTooLargeHttpException, Request } from './request'

import type { HttpKernel } from './kernel'
import type { TrustedProxies } from './request'
import type { HandledRequest } from './request-log'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'

/** Options for {@link createServer}/{@link serve}. */
export interface ServerOptions {
  /**
   * The largest request body, in bytes, the adapter will buffer before answering
   * `413 Payload Too Large`. Defaults to 1 MiB (see {@link Request.fromNode}); raise it for routes
   * that legitimately accept big uploads.
   */
  maxBodyBytes?: number
  /**
   * Which peers may set `X-Forwarded-For` / `X-Real-IP` / `X-Forwarded-Proto` /
   * `X-Forwarded-Host`: `true` (every peer), a list of exact socket addresses, or a predicate.
   * Defaults to nobody, so {@link Request.ip} is the socket address and `isSecure()` is false until
   * you declare the proxy in front of the app.
   */
  trustedProxies?: TrustedProxies | undefined
  /** Called when the server has finished with a request. {@link requestLogger} prints a line for each. */
  onRequest?: ((request: HandledRequest) => void) | undefined
}

/** Tell `onRequest` about a request once its response is sent or its connection is closed. */
function observe(
  nodeReq: IncomingMessage,
  nodeRes: ServerResponse,
  onRequest: (request: HandledRequest) => void,
): void {
  const started = performance.now()
  nodeRes.once('close', () => {
    try {
      onRequest({
        method: nodeReq.method ?? 'GET',
        path: (nodeReq.url ?? '/').split('?', 1)[0]!,
        status: nodeRes.statusCode,
        duration: performance.now() - started,
        aborted: !nodeRes.writableFinished,
      })
    } catch (error) {
      process.emitWarning(
        `An onRequest listener failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  })
}

/** Translate one Node request through the kernel and flush the response. */
async function dispatch(
  kernel: HttpKernel,
  nodeReq: IncomingMessage,
  nodeRes: ServerResponse,
  options: ServerOptions,
): Promise<void> {
  let request: Request
  try {
    request = await Request.fromNode(nodeReq, options)
  } catch (error) {
    if (error instanceof PayloadTooLargeHttpException) {
      // The unread remainder of the oversized body would be misread as the next request, so the
      // refusal also closes the connection rather than keeping it alive.
      nodeRes.writeHead(413, {
        'Content-Type': 'text/plain; charset=utf-8',
        Connection: 'close',
      })
      nodeRes.end('Payload Too Large')
      return
    }
    throw error
  }
  const response = await kernel.handle(request)
  // Streamed responses are flushed chunk by chunk as their source yields; everything else is
  // written in one shot.
  if (response.isStream()) {
    await response.writeStreamTo(nodeRes)
  } else {
    response.writeTo(nodeRes)
  }
}

/** Create a `node:http` server that pipes every request through `kernel`. Does not start listening. */
export function createServer(kernel: HttpKernel, options: ServerOptions = {}): Server {
  return createNodeServer((nodeReq, nodeRes) => {
    if (options.onRequest !== undefined) observe(nodeReq, nodeRes, options.onRequest)
    void dispatch(kernel, nodeReq, nodeRes, options).catch(() => {
      if (nodeRes.headersSent) {
        // A stream failed mid-flight: the head is gone, so the only honest signal is a cut socket.
        nodeRes.destroy()
      } else {
        nodeRes.statusCode = 500
        nodeRes.end('Internal Server Error')
      }
    })
  })
}

/** Create the server and start listening; resolves with the listening {@link Server}. */
export function serve(
  kernel: HttpKernel,
  port: number,
  host?: string,
  options?: ServerOptions,
): Promise<Server> {
  const server = createServer(kernel, options)
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      // A failed listen (e.g. EADDRINUSE) otherwise crashes the process via an unhandled 'error'.
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve(server)
    }
    server.once('error', onError)
    if (host === undefined) server.listen(port, onListening)
    else server.listen(port, host, onListening)
  })
}

/** Options for {@link gracefulShutdown}. */
export interface GracefulShutdownOptions {
  /** Signals that trigger shutdown. Default `['SIGTERM', 'SIGINT']`. */
  signals?: readonly NodeJS.Signals[]
  /** Milliseconds to wait for in-flight requests before forcing exit. Default `10000`. */
  timeout?: number
  /** Run after the server stops accepting and before exit - close DB pools, flush logs, etc. */
  onShutdown?: () => void | Promise<void>
  /** Exit hook (override in tests). Default `process.exit`. */
  exit?: (code: number) => void
}

/**
 * Drain and stop a server on a termination signal - the production lifecycle Node needs (k8s/systemd
 * send `SIGTERM` on a rolling deploy). Stops accepting new connections, lets in-flight requests
 * finish (up to `timeout`), runs `onShutdown` (close the DB, etc.), then exits 0 - or exits 1 if the
 * drain times out. Returns an unsubscribe function that removes the signal handlers.
 */
export function gracefulShutdown(
  server: Server,
  options: GracefulShutdownOptions = {},
): () => void {
  const signals = options.signals ?? (['SIGTERM', 'SIGINT'] as const)
  const timeout = options.timeout ?? 10_000
  const exit =
    options.exit ??
    ((code: number): void => {
      // eslint-disable-next-line unicorn/no-process-exit -- intentional: this IS the server's exit path
      process.exit(code)
    })
  let shuttingDown = false

  const handler = (): void => {
    if (shuttingDown) return
    shuttingDown = true

    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      void Promise.resolve(options.onShutdown?.()).finally(() => {
        exit(1)
      })
    }, timeout)
    timer.unref()

    server.close(() => {
      if (timedOut) return
      clearTimeout(timer)
      void Promise.resolve(options.onShutdown?.()).then(
        () => {
          exit(0)
        },
        () => {
          exit(1)
        },
      )
    })
  }

  for (const signal of signals) process.on(signal, handler)
  return (): void => {
    for (const signal of signals) process.off(signal, handler)
  }
}

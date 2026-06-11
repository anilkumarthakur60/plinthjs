/**
 * The Node `node:http` adapter, the Laravel public/`index.php` + server equivalent. It bridges a
 * live {@link IncomingMessage}/{@link ServerResponse} to Mason's {@link Request}/{@link Response}
 * via the {@link HttpKernel}: read and parse the request, hand it to the kernel, flush the response.
 */
import { createServer as createNodeServer } from 'node:http'

import { PayloadTooLargeHttpException, Request } from './request'

import type { HttpKernel } from './kernel'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'

/** Options for {@link createServer}/{@link serve}. */
export interface ServerOptions {
  /**
   * The largest request body, in bytes, the adapter will buffer before answering
   * `413 Payload Too Large`. Defaults to 1 MiB (see {@link Request.fromNode}); raise it for routes
   * that legitimately accept big uploads.
   */
  maxBodyBytes?: number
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
  return new Promise((resolve) => {
    const onListening = (): void => {
      resolve(server)
    }
    if (host === undefined) server.listen(port, onListening)
    else server.listen(port, host, onListening)
  })
}

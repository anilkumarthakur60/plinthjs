/**
 * The Node `node:http` adapter, the Laravel public/`index.php` + server equivalent. It bridges a
 * live {@link IncomingMessage}/{@link ServerResponse} to Mason's {@link Request}/{@link Response}
 * via the {@link HttpKernel}: read and parse the request, hand it to the kernel, flush the response.
 */
import { createServer as createNodeServer } from 'node:http'

import { Request } from './request'

import type { HttpKernel } from './kernel'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'

/** Translate one Node request through the kernel and flush the response. */
async function dispatch(
  kernel: HttpKernel,
  nodeReq: IncomingMessage,
  nodeRes: ServerResponse,
): Promise<void> {
  const request = await Request.fromNode(nodeReq)
  const response = await kernel.handle(request)
  response.writeTo(nodeRes)
}

/** Create a `node:http` server that pipes every request through `kernel`. Does not start listening. */
export function createServer(kernel: HttpKernel): Server {
  return createNodeServer((nodeReq, nodeRes) => {
    void dispatch(kernel, nodeReq, nodeRes).catch(() => {
      if (!nodeRes.headersSent) {
        nodeRes.statusCode = 500
        nodeRes.end('Internal Server Error')
      }
    })
  })
}

/** Create the server and start listening; resolves with the listening {@link Server}. */
export function serve(kernel: HttpKernel, port: number, host?: string): Promise<Server> {
  const server = createServer(kernel)
  return new Promise((resolve) => {
    const onListening = (): void => {
      resolve(server)
    }
    if (host === undefined) server.listen(port, onListening)
    else server.listen(port, host, onListening)
  })
}

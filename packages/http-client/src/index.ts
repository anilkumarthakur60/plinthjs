/**
 * @plinthjs/http-client — a fluent HTTP client over the global `fetch`, with retries, timeouts,
 * JSON/form encoding, and an injectable fake for tests.
 *
 * The Laravel `Illuminate\Http\Client` equivalent: `Http().withToken(t).asJson().post(url, data)`.
 * The `fetch` implementation is always injectable, so tests run entirely offline against a
 * {@link FakeHttp} recorder — they never touch the network.
 */

/** The Plinth version this build of `http-client` ships with. */
export const VERSION = '0.1.0'

export {
  type AttachmentContents,
  type Backoff,
  type BodyFormat,
  type HeaderBag,
  Http,
  HttpClient,
  type HttpClientOptions,
  type OutgoingRequest,
  type QueryParams,
  type RequestBody,
  type RequestMiddleware,
  type SendOptions,
} from './client'
export {
  type FakeHandler,
  FakeHttp,
  type FakeResponseSpec,
  fakeFetch,
  type RecordedRequest,
} from './fake'
export { pool, type PoolOptions, type PoolRequest, type PoolResult, poolValues } from './pool'
export { HttpRequestError, HttpResponse } from './response'

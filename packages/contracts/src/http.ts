/**
 * HTTP-renderable error contracts — the structural seams the HTTP `ExceptionHandler` reads to
 * render a thrown error without coupling `@plinthjs/http` to the package that threw it. An error may
 * carry an HTTP status ({@link HasHttpStatus}), a field/messages bag ({@link HasErrorBag}), or
 * both; the two are kept separate so each can be implemented independently.
 */

/**
 * An error carrying the HTTP status it should render as — the seam the handler reads so a
 * validation `422` or authorization `403` renders correctly without a direct dependency.
 */
export interface HasHttpStatus {
  /** The HTTP status code this error renders as, e.g. `403`, `404`, `422`. */
  readonly status: number
}

/**
 * An error carrying a `field → messages` bag — the seam the handler surfaces as the JSON `errors`
 * payload (e.g. from a validation failure). Mirrors the conventional `MessageBag`-shaped error output.
 */
export interface HasErrorBag {
  /** Validation/field errors keyed by field name, each a list of human-readable messages. */
  readonly errors: Record<string, string[]>
}

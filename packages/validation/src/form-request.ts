/**
 * `FormRequest` - the conventional API equivalent: the seam that ties the
 * rule-based {@link Validator} to an HTTP {@link Request}. Subclass it, define {@link FormRequest.rules}
 * (and optionally {@link FormRequest.messages}, {@link FormRequest.authorize}, and
 * `prepareForValidation`), then call {@link FormRequest.validate} (or the static
 * {@link FormRequest.validate} factory) to authorize and validate the request input in one step.
 *
 * Failure modes mirror the conventional: a false {@link FormRequest.authorize} throws {@link AuthorizationError}
 * (a 403 for the HTTP layer to render); failed validation throws {@link ValidationError} (a 422).
 * The API is async end-to-end, matching the async {@link Validator}.
 */
import { Validator } from './validator'

import type { ErrorBag } from './error-bag'
import type { ValidatedInput } from './validated-input'
import type { MessagesMap, RulesMap } from './validator'
import type { Request } from '@plinthjs/http'

/**
 * Validate a request's input in one call. Builds
 * a {@link Validator} from the merged request input and returns the validated subset, or throws
 * {@link ValidationError} (a structural 422) on failure. `@plinthjs/http`'s exception handler turns that
 * throw into a redirect-back-with-errors for browsers or a 422 JSON body for API clients, so one call
 * serves both. For reusable rule sets and authorization, subclass {@link FormRequest} instead.
 */
export async function validate(
  request: Request,
  rules: RulesMap,
  messages: MessagesMap = {},
): Promise<Record<string, unknown>> {
  return Validator.make(inputWithFiles(request), rules, messages).validate()
}

/**
 * The request's input merged with its uploaded files - what file rules (`file`, `image`, `mimes`,
 * `max` on a file, …) need to see. `request.all()` alone omits uploads, which made those rules pass
 * silently for a `nullable` file field. Empty file inputs (no file chosen) are left out.
 */
export function inputWithFiles(request: Request): Record<string, unknown> {
  const files: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(request.allFiles())) {
    // A file input left empty still posts a part with filename="" and no bytes: that is "no upload"
    // (so `nullable` passes and `required` fails), not a file for the rules to reject.
    if (Array.isArray(value)) {
      const chosen = value.filter((file) => isChosen(file))
      if (chosen.length > 0) files[key] = chosen
    } else if (isChosen(value)) {
      files[key] = value
    }
  }
  return { ...request.all(), ...files }
}

/** Whether an upload part carries a real file (a name or some bytes), not an empty file input. */
function isChosen(file: { getClientOriginalName(): string; getSize(): number }): boolean {
  return file.getClientOriginalName() !== '' || file.getSize() > 0
}

/** Thrown when {@link FormRequest.authorize} returns `false` - the authorization 403. */
export class AuthorizationError extends Error {
  /** The HTTP status this renders as - read structurally by `@plinthjs/http`'s handler (a 403). */
  readonly status = 403

  constructor(message = 'This action is unauthorized.') {
    super(message)
    this.name = 'AuthorizationError'
    // Restore the prototype chain when targeting ES2022 down-levels.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export abstract class FormRequest {
  private cachedValidator: Validator | undefined

  constructor(protected readonly request: Request) {}

  /** The validation rules for the request; subclasses define this. */
  abstract rules(): RulesMap

  /** Custom message overrides; none by default. */
  messages(): MessagesMap {
    return {}
  }

  /** Display names for fields (`:attribute` in messages); none by default. */
  attributes(): Record<string, string> {
    return {}
  }

  /** Whether the current request is authorized; allowed by default. */
  authorize(): boolean {
    return true
  }

  /** Hook to normalize/augment the input before validation. */
  protected prepareForValidation(data: Record<string, unknown>): Record<string, unknown> {
    return data
  }

  /** Hook to customise the validator (inject seams, add `sometimes()`/`after()` hooks, …). */
  protected withValidator(_validator: Validator): void {
    // Intentionally empty: subclasses override this hook.
  }

  /** The data to validate - the merged request input and uploaded files by default. */
  protected validationData(): Record<string, unknown> {
    return inputWithFiles(this.request)
  }

  /** Authorize, then validate, returning the validated fields. Throws on either failure. */
  async validate(): Promise<Record<string, unknown>> {
    if (!this.authorize()) {
      throw new AuthorizationError()
    }
    return this.validator().validate()
  }

  /** The validated subset of the input. */
  async validated(): Promise<Record<string, unknown>> {
    return this.validate()
  }

  /** Authorize + validate and wrap the result in a {@link ValidatedInput}. */
  async safe(): Promise<ValidatedInput> {
    if (!this.authorize()) {
      throw new AuthorizationError()
    }
    return this.validator().safe()
  }

  /** Whether the request both authorizes and passes validation, without throwing. */
  async passes(): Promise<boolean> {
    if (!this.authorize()) return false
    return this.validator().passes()
  }

  /** The validation error bag (runs validation if needed; does not throw). */
  async errors(): Promise<ErrorBag> {
    return this.validator().errors()
  }

  /** The merged request input (passthrough to the underlying request). */
  all(): Record<string, unknown> {
    return this.request.all()
  }

  /** Read one merged input value (passthrough to the underlying request). */
  input<T = unknown>(key: string, def?: T): T | undefined {
    return this.request.input<T>(key, def)
  }

  /** The lazily-built, memoised validator for this request. */
  private validator(): Validator {
    if (this.cachedValidator === undefined) {
      const data = this.prepareForValidation(this.validationData())
      this.cachedValidator = Validator.make(data, this.rules(), this.messages(), this.attributes())
      this.withValidator(this.cachedValidator)
    }
    return this.cachedValidator
  }

  /** Build the form request from a {@link Request}, authorize + validate, and return the data. */
  static async validate(
    this: new (request: Request) => FormRequest,
    request: Request,
  ): Promise<Record<string, unknown>> {
    return new this(request).validate()
  }
}

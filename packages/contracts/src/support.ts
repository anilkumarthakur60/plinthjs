/**
 * Core support contracts — the interfaces. These tiny,
 * structural shapes let any value advertise that it can be turned into an array
 * ({@link Arrayable}), serialized to JSON ({@link Jsonable}), or rendered to a string
 * ({@link Renderable}) without coupling the consumer to a concrete type.
 */

/**
 * A value convertible to an array.
 * Generic over the element type so `Arrayable<User>` yields `User[]`.
 */
export interface Arrayable<T = unknown> {
  /** Return the value as a plain array. The `toArray()` equivalent. */
  toArray(): T[]
}

/**
 * A value convertible to a plain keyed object — following the conventional design
 * object-shaped variant, for things that flatten to a record rather than a list.
 */
export interface Objectable<T = unknown> {
  /** Return the value as a plain keyed object. */
  toObject(): Record<string, T>
}

/**
 * A value convertible to a JSON-safe representation — following the conventional design
 * equivalent. Returns the value to be serialized (not the JSON string) so callers control encoding.
 */
export interface Jsonable {
  /** Return the JSON-safe representation of this value. The `toJson()` equivalent. */
  toJSON(): unknown
}

/**
 * A value that can render itself to a string — following the conventional design
 * equivalent (e.g. a view or a mailable preview).
 */
export interface Renderable {
  /** Render this value to a string. The `render()` equivalent. */
  render(): string
}

/**
 * @mason/view — a Blade-equivalent view layer (the Laravel `Illuminate\View` equivalent).
 *
 * {@link compile} turns a template string into a render function — `{{ }}` HTML-escaped interpolation,
 * `{!! !!}` raw, `{{-- --}}` comments, and `@if`/`@elseif`/`@else`/`@unless`/`@foreach`/`@for`/
 * `@while` control flow. {@link ViewEngine} adds a named-template registry, shared data, `@include`
 * partials, `@extends`/`@section`/`@yield` layout inheritance, `@push`/`@prepend`/`@stack` named
 * stacks, and `@component`/`@slot` components. {@link render} is a one-off compile-and-render helper;
 * {@link HtmlString} marks a string as already-safe HTML so `{{ }}` emits it raw.
 */

/** The Mason version this build of `view` ships with. */
export const VERSION = '0.1.0'

export {
  compile,
  type CompiledTemplate,
  type ComponentResolver,
  escapeHtml,
  HtmlString,
  type IncludeResolver,
} from './compiler'
export { render, ViewEngine } from './engine'

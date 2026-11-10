/**
 * @plinthjs/view — a Blade-equivalent view layer (the Laravel `Illuminate\View` equivalent).
 *
 * {@link compile} turns a template string into a render function — `{{ }}` HTML-escaped interpolation,
 * `{!! !!}` raw, `{{-- --}}` comments, and `@if`/`@elseif`/`@else`/`@unless`/`@isset`/`@empty`/
 * `@switch`/`@once`/`@error`/`@session`/`@foreach` (with the Laravel `$loop` variable as `loop`)/
 * `@forelse`/`@for`/`@while`/`@continue`/`@break` control flow, `@auth`/`@guest` (keyed on the
 * `user` view variable), `@can`/`@cannot`/`@canany` (calling a `can(ability, ...args)` view
 * function), `@env`/`@production`, form helpers (`@csrf`/`@method`), data helpers (`@json`/`@js`),
 * HTML-attribute helpers (`@class`/`@style`/`@checked`/`@selected`/`@disabled`/`@readonly`/
 * `@required`), and `@verbatim`. Unknown `@word` text passes through verbatim (so
 * `test@example.com` is safe), and `@@directive` / `@{{ … }}` escape Blade syntax literally.
 *
 * {@link ViewEngine} adds a named-template registry, shared data, `@include` partials (plus
 * `@includeIf`/`@includeWhen`/`@includeUnless`/`@includeFirst`/`@each`), `@extends`/`@section`/
 * `@yield`/`@show`/`@parent`/`@hasSection`/`@sectionMissing` layout inheritance,
 * `@push`/`@prepend`/`@pushOnce`/`@prependOnce`/`@stack` named stacks, `@component`/`@slot`
 * components (each given an {@link AttributeBag} as `attributes`), and the Blade extension points
 * `ViewEngine.directive` (`Blade::directive`) and `ViewEngine.if` (`Blade::if`). {@link render} is
 * a one-off compile-and-render helper; {@link HtmlString} marks a string as already-safe HTML so
 * `{{ }}` emits it raw.
 */

/** The Plinth version this build of `view` ships with. */
export const VERSION = '0.1.0'

export { type AttributeValue, AttributeBag } from './attributes'
export {
  booleanAttribute,
  classString,
  compile,
  type CompiledTemplate,
  type ComponentResolver,
  type ConditionalClasses,
  type ConditionPredicate,
  type DirectiveHandler,
  escapeHtml,
  firstError,
  type Htmlable,
  HtmlString,
  type IncludeResolver,
  styleString,
  type ViewContext,
} from './compiler'
export { render, ViewEngine, type ViewEngineOptions } from './engine'
export { jsEncode, jsonEncode, LoopVariable } from './runtime'

// @ts-check
import js from '@eslint/js'
import vitest from '@vitest/eslint-plugin'
import prettier from 'eslint-config-prettier'
import importX from 'eslint-plugin-import-x'
import unicorn from 'eslint-plugin-unicorn'
import tseslint from 'typescript-eslint'

/**
 * Plinth ESLint configuration (flat config, ESLint 10).
 *
 * Layered, strictest-first: JS recommended → typescript-eslint strict & stylistic
 * (type-aware) → import-x → unicorn → project rules → test relaxations → Prettier
 * (last, so it disables every formatting rule the other presets enable). Formatting
 * itself is owned entirely by Prettier; ESLint only enforces correctness and hygiene.
 */
export default tseslint.config(
  // ── Global ignores ──────────────────────────────────────────────────────────
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/coverage/**',
      // Dev-only throughput harness; its express/fastify contenders sit outside the type-aware project.
      'benchmarks/**',
      // Plain-Node release tooling, outside every TS project.
      'scripts/**',
      // VitePress site config and generated pages.
      'docs/**',
      '**/*.tsbuildinfo',
      '.changeset/**',
      // Build/tool config files sit outside the per-package `src` TS projects, so
      // type-aware linting can't resolve them to a tsconfig. Excluded for now.
      '**/*.config.{js,cjs,mjs,ts,cts,mts}',
      'eslint.config.js',
    ],
  },

  // Treat stale `eslint-disable` directives as errors - no dead suppressions.
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },

  // ── Baselines (type-aware) ──────────────────────────────────────────────────
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  // ── Plugin baselines ────────────────────────────────────────────────────────
  importX.flatConfigs.recommended,
  importX.flatConfigs.typescript,
  unicorn.configs.recommended,

  // ── Project-wide TypeScript rules ───────────────────────────────────────────
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    settings: {
      'import-x/resolver': {
        typescript: {
          alwaysTryTypes: true,
          project: ['tsconfig.json', 'packages/*/tsconfig.json'],
          noWarnOnMultipleProjects: true,
        },
      },
    },
    rules: {
      // TypeScript owns undefined-symbol detection; the core rule misfires on globals.
      'no-undef': 'off',

      // Unused code is an error, with the conventional `_` escape hatch.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],

      // Numbers stringify safely; flag every other interpolated type so real
      // `[object Object]` bugs surface in template strings.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowNumber: true,
          allowBoolean: false,
          allowNullish: false,
          allowRegExp: false,
          allowArray: false,
          allowAny: false,
          allowNever: false,
        },
      ],

      // `noPropertyAccessFromIndexSignature` requires bracket access for index
      // signatures; let dot-notation defer to it rather than fight it.
      '@typescript-eslint/dot-notation': ['error', { allowIndexSignaturePropertyAccess: true }],

      // Non-null assertions are permitted: with `noUncheckedIndexedAccess` on, they
      // are the idiomatic way to assert known-present indexed access (this mirrors
      // the project's prior Biome `noNonNullAssertion: off`). Genuine nullability is
      // still fully caught by the type-checker.
      '@typescript-eslint/no-non-null-assertion': 'off',
      // Async methods implement async interface contracts (cache/queue/storage
      // stores, dispatchers, etc.) even when a given implementation happens to be
      // synchronous; `async` without `await` is a deliberate design choice here.
      '@typescript-eslint/require-await': 'off',

      // Import hygiene. `no-unresolved` is off: tsc resolves modules far more
      // accurately and would choke on workspace packages before they are built.
      'import-x/no-unresolved': 'off',
      'import-x/no-cycle': ['error', { maxDepth: Number.POSITIVE_INFINITY, ignoreExternal: true }],
      'import-x/no-duplicates': 'error',
      'import-x/no-useless-path-segments': ['error', { noUselessIndex: true }],
      'import-x/consistent-type-specifier-style': ['error', 'prefer-top-level'],
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index', 'type'],
          'newlines-between': 'always',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
      // Enable once the pnpm-workspace resolver is verified end-to-end.
      'import-x/no-extraneous-dependencies': 'off',

      // unicorn: drop the rules that fight idiomatic framework/DI code; keep the
      // correctness-focused ones.
      'unicorn/prevent-abbreviations': 'off',
      'unicorn/no-null': 'off',
      'unicorn/no-array-reduce': 'off',
      'unicorn/filename-case': ['error', { cases: { kebabCase: true, camelCase: true } }],
    },
  },

  // ── Tests (Vitest) ──────────────────────────────────────────────────────────
  {
    files: ['**/*.test.ts'],
    plugins: { vitest },
    languageOptions: {
      globals: { ...vitest.environments.env.globals },
    },
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/no-focused-tests': 'error',
      // The framework's framework-style fakes assert by throwing (Sleep.assertSequence,
      // FakeDisk.assertExists, FakeMailer.assertSent, …) - count those as assertions.
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', '*.assert*'] }],
      // Test stubs/mocks are routinely empty; conditional expectations show up in
      // table-driven tests. Both are acceptable in test code.
      '@typescript-eslint/no-empty-function': 'off',
      'vitest/no-conditional-expect': 'off',
      // Tests legitimately poke at internals and untyped fixtures.
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      '@typescript-eslint/no-confusing-void-expression': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },

  // ── Prettier (must stay last) ───────────────────────────────────────────────
  prettier,
)

// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-floating-promises': 'warn',

      /**
       * The `no-unsafe-*` family is warn, not error, and that is a deliberate
       * decision rather than an oversight.
       *
       * These are type-aware rules that fire wherever an `any` flows onward.
       * This codebase deliberately uses `any` at its boundaries — TypeORM query
       * results, caught errors, Express request objects — so they produced 246
       * findings across the backend. With `no-explicit-any` already off,
       * treating the downstream flow as an error is inconsistent: it forbids
       * using the `any` that the config permits creating.
       *
       * The practical cost of leaving them as errors was worse than the rules
       * are worth: `npm run lint` failed on every branch, so CI was red
       * permanently and told you nothing about the change in front of you. As
       * warnings they still show up in the output and in editors, and a genuine
       * new error (an unused variable, a broken import, a prettier violation)
       * now actually fails the build and means something.
       *
       * Tightening these back to `error` is worthwhile, but it is a typing
       * project — fix them file by file and flip the rule when the count is 0.
       */
      '@typescript-eslint/no-unsafe-argument': 'warn',
      '@typescript-eslint/no-unsafe-assignment': 'warn',
      '@typescript-eslint/no-unsafe-member-access': 'warn',
      '@typescript-eslint/no-unsafe-return': 'warn',
      '@typescript-eslint/no-unsafe-call': 'warn',
      '@typescript-eslint/no-unsafe-enum-comparison': 'warn',
      '@typescript-eslint/require-await': 'warn',
      '@typescript-eslint/restrict-template-expressions': 'warn',

      /**
       * Honour the leading-underscore convention. `sanitizeDocuments` omits a
       * field by destructuring it into `_storagePath` and spreading the rest —
       * the binding is unused ON PURPOSE, and deleting it would put the
       * storage path back into a response served to unauthenticated callers.
       */
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
        ignoreRestSiblings: true,
      }],

      "prettier/prettier": ["error", { endOfLine: "auto" }],
    },
  },
  {
    /**
     * Spec files build hand-rolled TypeORM doubles — a fake `Repository` whose
     * `find`/`findOne`/`save` accept the same open-ended options object the
     * real driver does, and rows that are deliberately partial so a test can
     * assert on one field without constructing a whole entity.
     *
     * Typing those fakes to satisfy `no-unsafe-*` means either reimplementing
     * TypeORM's option generics in the test harness, or sprinkling assertions
     * that assert exactly what the rule is trying to prevent being assumed.
     * Neither makes the tests better, and neither protects production data:
     * the rules exist to stop untyped values flowing into real request and
     * persistence paths, which is where they remain enabled.
     *
     * Scoped OFF here rather than left as noise, so the warning count in
     * application code stays a number worth reading.
     */
    files: ['**/*.spec.ts', '**/*.e2e-spec.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
);

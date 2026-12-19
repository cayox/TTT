// ESLint flat config. Formatting is Prettier's job, so only correctness and clarity rules live here.
// The base is typescript-eslint's strictest type-aware presets; the rules below add to them or
// say why one is relaxed.
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  { ignores: ['out/', 'release/', 'dist/', 'coverage/', '.claude/'] },

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        // Each file is linted with the tsconfig project it belongs to (node or web); the few
        // scripts outside both get a default project.
        projectService: { allowDefaultProject: ['*.mjs', 'build/*.mjs', 'src/renderer/public/*.js'] },
        tsconfigRootDir: import.meta.dirname
      }
    }
  },

  {
    rules: {
      // `_name` marks a parameter or binding that is unused on purpose.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      // The code uses comma sequences as short statements, `if (x) (a(), b())`, which this rule
      // cannot tell apart from a mistake. no-sequences below still catches the unparenthesized ones.
      '@typescript-eslint/no-unused-expressions': 'off',
      // `() => setOpen(false)` is how handlers are written throughout.
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      // Numbers in template strings are fine; anything else must be converted on purpose.
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      // An async event handler on a JSX attribute is fine: React ignores what it returns.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],

      // Type-aware extras the presets leave out.
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/promise-function-async': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/require-array-sort-compare': 'error',
      '@typescript-eslint/default-param-last': 'error',
      '@typescript-eslint/method-signature-style': 'error',
      '@typescript-eslint/no-useless-empty-export': 'error',
      '@typescript-eslint/no-shadow': 'error',

      // Core rules that catch real mistakes.
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'array-callback-return': 'error',
      'default-case-last': 'error',
      'no-console': 'error',
      'no-else-return': 'error',
      // `!!x` stays: unlike Boolean(x) it narrows the type.
      'no-implicit-coercion': ['error', { boolean: false }],
      'no-lonely-if': 'error',
      'no-param-reassign': 'error',
      'no-promise-executor-return': 'error',
      'no-return-assign': 'error',
      'no-self-compare': 'error',
      'no-sequences': 'error',
      'no-template-curly-in-string': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-unneeded-ternary': 'error',
      'no-unreachable-loop': 'error',
      'no-useless-concat': 'error',
      'no-useless-rename': 'error',
      'no-useless-return': 'error',
      'no-var': 'error',
      'object-shorthand': 'error',
      'prefer-const': 'error',
      'prefer-object-has-own': 'error',
      'prefer-template': 'error',
      radix: 'error'
    }
  },

  // Main process, preload, shared logic and tooling run in Node.
  {
    files: ['src/main/**', 'src/preload/**', 'src/shared/**', 'build/**', '*.config.{ts,mjs}'],
    languageOptions: { globals: globals.node }
  },

  // Plain JavaScript (build scripts, this config, the boot error page) has no types to check.
  { files: ['**/*.{js,mjs}'], extends: [tseslint.configs.disableTypeChecked] },

  // The main process logs through console, which log.ts also writes to the log file; command-line
  // scripts print their result.
  { files: ['src/main/**', 'build/**'], rules: { 'no-console': 'off' } },

  // The IPC contract spells "no arguments" and "no result" as void.
  { files: ['src/shared/ipc.ts'], rules: { '@typescript-eslint/no-invalid-void-type': 'off' } },

  // Renderer: browser globals and the classic rules of hooks. The React Compiler rules that
  // eslint-plugin-react-hooks 7 adds to its preset are left out: the app does not use the compiler.
  {
    files: ['src/renderer/**'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error'
    }
  },

  // Tests reach into fixtures with `!` and build partial objects; the assertion that follows is the check.
  {
    files: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off'
    }
  }
)

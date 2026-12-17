// ESLint flat config. Formatting is Prettier's job, so only correctness rules live here.
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  { ignores: ['out/', 'release/', 'dist/', 'coverage/'] },

  js.configs.recommended,
  tseslint.configs.recommended,

  {
    rules: {
      // `_name` marks a parameter or binding that is unused on purpose.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      // The code uses comma sequences as short statements, `if (x) (a(), b())`, which this rule cannot tell apart from a mistake.
      '@typescript-eslint/no-unused-expressions': 'off'
    }
  },

  // Main process, preload, shared logic and tooling run in Node.
  {
    files: ['src/main/**', 'src/preload/**', 'src/shared/**', 'build/**', '*.config.{ts,mjs}'],
    languageOptions: { globals: globals.node }
  },

  // Renderer: browser globals and the classic rules of hooks. The React Compiler rules that
  // eslint-plugin-react-hooks 7 adds to its preset are left out: the app does not use the compiler.
  {
    files: ['src/renderer/**'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  }
)

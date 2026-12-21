import js from '@eslint/js'
import ts from 'typescript-eslint'
import globals from 'globals'

export default [
  {
    ignores: ['dist/', 'release/', 'node_modules/', 'test-results/', 'playwright-report/'],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['**/*.{mjs,js}'], languageOptions: { globals: globals.node } },
  { files: ['src/**/*.js', 'tests/**/*.mjs'], languageOptions: { globals: globals.browser } },
]

import js from '@eslint/js'
import ts from 'typescript-eslint'
import globals from 'globals'

export default [
  {
    ignores: [
      'dist/',
      'release/',
      'node_modules/',
      'test-results/',
      'playwright-report/',
      'src/js/',
      'tests/regression.mjs',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['**/*.{mjs,js}'], languageOptions: { globals: globals.node } },
]

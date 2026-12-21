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
  { files: ['tests/**/*.mjs'], languageOptions: { globals: globals.browser } },
  {
    files: ['src/{core,data,buildings,simulation,progression,world,persistence}/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'localStorage',
        'sessionStorage',
        'navigator',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'AudioContext',
        'HTMLCanvasElement',
      ],
    },
  },
]

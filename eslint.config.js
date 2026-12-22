import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// The desktop app's lint (pnpm lint): correctness rules only. How the code is laid out is not linted (see
// .prettierrc.json for the style). apps/ and packages/ have their own tooling.
export default tseslint.config(
  { ignores: ['node_modules', '.ds-sync', 'dist', 'dist-electron', 'release', 'release-dev', 'build', 'data', 'vendor', 'ds-bundle', 'apps', 'packages', 'docs', 'ops', 'extension/vendor', '**/*.min.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // Left-out names start with an underscore ({ id: _id, ...rest }).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      // `a && b()` and `(x(), y())` as statements are this code's short form for small handlers.
      '@typescript-eslint/no-unused-expressions': 'off',
      'no-sequences': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
      // Odd spaces are matched on purpose (a statement's no-break spaces, a chat export's direction marks).
      'no-irregular-whitespace': ['error', { skipRegExps: true, skipStrings: true, skipTemplates: true, skipComments: true }],
      'prefer-const': ['error', { destructuring: 'all' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
  },
  { files: ['**/*.test.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  { files: ['extension/**/*.js'], languageOptions: { globals: { ...globals.webextensions, ...globals.serviceworker } } },
)

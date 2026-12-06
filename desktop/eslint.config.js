import tseslint from 'typescript-eslint'

export default [
  ...tseslint.configs.recommended,
  { files: ['**/*.ts', '**/*.tsx', '**/*.mjs'], rules: { 'no-console': 'error' } }
]

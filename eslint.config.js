import tseslint from 'typescript-eslint'

export default [
  ...tseslint.configs.recommended,
  { files: ['src/**/*.ts', 'test/**/*.ts'], rules: { 'no-console': 'error' } }
]

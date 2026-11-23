import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig(
  { ignores: ['**/node_modules/', '**/dist/', '**/fixtures/', '.work/', '.scratch/'] },
  {
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description' }],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration[specifiers.length=0]',
          message: 'Side-effect-only import. Export a function or a registry entry and call it by name.',
        },
        ...['Literal[value=/\\u00b7/]', 'TemplateElement[value.cooked=/\\u00b7/]', 'JSXText[value=/\\u00b7/]'].map((selector) => ({
          selector,
          message: 'The middle dot (U+00B7) is banned. Separate items with a comma, or give each its own element.',
        })),
      ],
    },
  },
  {
    files: ['plugins/*/src/client/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: false, project: ['./apps/web/tsconfig.json'], tsconfigRootDir: import.meta.dirname },
    },
  },
)

// @ts-check
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

// The global ValidationPipe checks only DTO classes: an inline or mapped type passes unchecked.
const BODY = 'Identifier:has(> Decorator[expression.callee.name=/^(Body|Query)$/][expression.arguments.length=0])';
const BODY_MESSAGE = 'Use a DTO class with class-validator decorators: ValidationPipe does not check this type.';

export default defineConfig(
  { ignores: ['dist/**', 'node_modules/**', 'uploads/**', 'src/migrations/**', 'scripts/**', '*.mjs', '*.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    // Type information for @typescript-eslint/no-deprecated.
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      // Current APIs only: anything a library or the platform marks @deprecated is an error.
      '@typescript-eslint/no-deprecated': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      // `_x` marks an intentionally unused destructured value (e.g. dropping `password` from an object).
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-empty-function': 'off',
      // `typeof import('x')` stays allowed: ESM-only packages are typed that way (oidc-client.ts).
      '@typescript-eslint/consistent-type-imports': ['error', { disallowTypeAnnotations: false }],
      // A lost promise loses its error too. Write `void f()` where not waiting is intended.
      '@typescript-eslint/no-floating-promises': 'error',
      // Async callbacks are fine where the caller ignores the result; a promise used as a condition is not.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      'no-restricted-syntax': [
        'error',
        { selector: `${BODY} > TSTypeAnnotation > :not(TSTypeReference)`, message: BODY_MESSAGE },
        {
          selector: `${BODY} > TSTypeAnnotation > TSTypeReference[typeName.name=/^(Partial|Record|Pick|Omit)$/]`,
          message: BODY_MESSAGE,
        },
      ],
    },
  },
  {
    files: ['**/__tests__/**'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['**/*.spec.ts'],
    rules: { '@typescript-eslint/no-unused-vars': 'off', '@typescript-eslint/no-unsafe-function-type': 'off' },
  },
);

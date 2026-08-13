// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/.expo/**',
      '**/node_modules/**',
      '**/*.tsbuildinfo',
      'packages/extension/dist/**',
      // Vendored MediaPipe WASM glue, published here by @slip/scan's build.
      // Third-party generated code — not ours to lint.
      'packages/backend/public/**',
      'packages/scan/public/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Shared + backend: Node/plain TS.
  {
    files: ['packages/shared/**/*.ts', 'packages/backend/**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  // Extension: browser + chrome extension APIs, React.
  {
    files: ['packages/extension/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, chrome: 'readonly' },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Mobile: React Native.
  {
    files: ['packages/mobile/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Scaffold-wide: stub signatures intentionally take unused params.
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
    },
  },

  // Scan page: browser, plain TS (no React).
  {
    files: ['packages/scan/src/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
  },

  // Config files and build scripts run in Node.
  {
    files: [
      '*.js',
      '*.ts',
      'packages/*/*.config.ts',
      'packages/*/*.config.js',
      'packages/*/scripts/**/*.js',
      'scripts/**/*.{js,mjs}',
    ],
    languageOptions: { globals: { ...globals.node } },
  },

  prettier,
);

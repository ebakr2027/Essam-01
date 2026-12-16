import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'

/**
 * Flat ESLint config.
 *
 * Severity policy:
 *  - `no-undef` and `react/jsx-no-undef` stay ERRORS: they catch real bugs
 *    (a missing import, a typo'd variable) and are what makes this gate useful.
 *  - `react-hooks` rules stay ERRORS: hook-order bugs are real defects.
 *  - Purely stylistic or pre-existing patterns are WARNINGS so the pipeline is
 *    green from day one while still surfacing them for gradual cleanup.
 */
const STYLE_AS_WARN = {
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  'no-empty': ['warn', { allowEmptyCatch: true }],
  'no-case-declarations': 'warn',
  'no-extra-boolean-cast': 'warn',
  'no-control-regex': 'warn'
}

// React-specific style rules — only valid where the react plugin is loaded.
const REACT_STYLE_AS_WARN = {
  'react/no-unescaped-entities': 'warn',
  'react/display-name': 'warn'
}

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'android/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'tools/**',
      'scripts/**'
    ]
  },

  js.configs.recommended,

  // Frontend (browser + JSX)
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: 'detect' } },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
      ...STYLE_AS_WARN,
      ...REACT_STYLE_AS_WARN
    }
  },

  // Backend (Node)
  {
    files: ['server/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node }
    },
    rules: { ...STYLE_AS_WARN }
  },

  // Service worker (its own global scope)
  {
    files: ['public/sw.js', 'src/**/sw.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: { ...globals.serviceworker, ...globals.browser }
    },
    rules: { ...STYLE_AS_WARN }
  },

  // Tests (Node + browser + JSX)
  {
    files: ['tests/**/*.{js,jsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser, ...globals.vitest },
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    plugins: { react },
    rules: {
      ...STYLE_AS_WARN,
      ...REACT_STYLE_AS_WARN,
      'no-unused-vars': 'off'
    }
  },

  // Config files
  {
    files: [
      '*.config.js',
      'vite.config.js',
      'vitest.config.js',
      'playwright.config.js',
      'playwright.harness.config.js',
      'eslint.config.js'
    ],
    languageOptions: { globals: { ...globals.node } }
  }
]

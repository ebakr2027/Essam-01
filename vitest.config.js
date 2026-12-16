import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Vitest configuration for the frontend unit/component tests.
// Kept separate from vite.config.js so the production build stays untouched.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.js'],
    include: ['tests/unit/**/*.test.{js,jsx}'],
    exclude: ['node_modules', 'dist', 'tests/e2e/**'],
    reporters: ['default'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/*.test.{js,jsx}', 'src/main.jsx']
    }
  }
})

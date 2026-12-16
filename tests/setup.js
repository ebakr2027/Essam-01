import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

// jsdom does not implement matchMedia, which several components query.
if (!window.matchMedia) {
  window.matchMedia = query => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  })
}

// jsdom lacks these browser APIs used by the offline layer.
if (!window.indexedDB) {
  // fake-indexeddb is loaded per-test where needed; a stub keeps imports safe.
  window.indexedDB = undefined
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

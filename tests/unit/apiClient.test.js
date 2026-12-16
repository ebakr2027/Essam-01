import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  apiFetch,
  setMemoryToken,
  getMemoryToken,
  setMemoryCsrfToken,
  getMemoryCsrfToken,
  CSRF_HEADER,
  CSRF_COOKIE
} from '../../src/apiClient.js'

/**
 * Security regression tests for the API client.
 * These lock in the fix for the XSS token-theft finding: the session token
 * must never be written to localStorage or sessionStorage, and every
 * state-changing request must carry the CSRF header.
 */
describe('apiClient — session transport security', () => {
  beforeEach(() => {
    setMemoryToken('')
    setMemoryCsrfToken('')
    document.cookie = `${CSRF_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`
    vi.restoreAllMocks()
  })

  it('keeps the session token in memory only, never in web storage', () => {
    setMemoryToken('secret-token-123')
    expect(getMemoryToken()).toBe('secret-token-123')

    // The whole point of the fix: nothing lands in persistent storage.
    expect(localStorage.getItem('meat-factory-session-token')).toBeNull()
    expect(sessionStorage.getItem('meat-factory-session-token')).toBeNull()
    expect(JSON.stringify(localStorage)).not.toContain('secret-token-123')
    expect(JSON.stringify(sessionStorage)).not.toContain('secret-token-123')
  })

  it('sends cookies with credentials: include for browser API calls', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)

    await apiFetch('/api/store', { method: 'GET' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0]
    expect(init.credentials).toBe('include')
  })

  it('attaches the CSRF header on state-changing requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    document.cookie = `${CSRF_COOKIE}=csrf-abc-123`

    await apiFetch('/api/store', { method: 'POST', body: '{}' })

    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers[CSRF_HEADER]).toBe('csrf-abc-123')
  })

  it('does not attach the CSRF header on safe (GET) requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    document.cookie = `${CSRF_COOKIE}=csrf-abc-123`

    await apiFetch('/api/store', { method: 'GET' })

    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers[CSRF_HEADER]).toBeUndefined()
  })

  it('prefers the in-memory CSRF token over the cookie', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    document.cookie = `${CSRF_COOKIE}=from-cookie`
    setMemoryCsrfToken('from-memory')

    await apiFetch('/api/store', { method: 'POST', body: '{}' })

    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers[CSRF_HEADER]).toBe('from-memory')
    expect(getMemoryCsrfToken()).toBe('from-memory')
  })

  it('passes non-API requests straight through untouched', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)

    await apiFetch('https://example.com/data.json')

    const [, init] = fetchMock.mock.calls[0]
    expect(init.credentials).toBeUndefined()
  })
})

import { Capacitor } from '@capacitor/core'

const API_BASE_URL_KEY = 'meat-factory-api-base-url'

/**
 * API client
 * ------------------------------------------------------------------
 * Security model:
 *  - In the browser the session lives in an HttpOnly cookie that JavaScript
 *    can never read, so an XSS payload cannot steal it. Every request is sent
 *    with `credentials: 'include'` and carries the CSRF token (double-submit)
 *    in the `X-CSRF-Token` header.
 *  - The bundled Android (Capacitor) shell talks to a different origin, where
 *    cookies are unreliable, so it authenticates with a Bearer token that is
 *    held in memory only — never written to localStorage or sessionStorage.
 */

export const CSRF_COOKIE = 'mf_csrf'
export const CSRF_HEADER = 'X-CSRF-Token'

// In-memory only. Cleared on reload, which is the point: nothing persists.
let memoryToken = ''
let memoryCsrfToken = ''

export function isAndroidShell() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export function getApiBaseUrl() {
  try {
    const configured = localStorage.getItem(API_BASE_URL_KEY)
    return configured || import.meta.env.VITE_API_BASE_URL || ''
  } catch {
    return import.meta.env.VITE_API_BASE_URL || ''
  }
}

export function setApiBaseUrl(value) {
  const rawValue = String(value || '').trim()
  if (!rawValue) throw new Error('أدخل عنوان الخادم المركزي أولاً.')

  let parsed
  try {
    parsed = new URL(rawValue)
  } catch {
    throw new Error('صيغة عنوان الخادم غير صحيحة. اكتب العنوان كاملاً مثل https://server.example.com:3001')
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('يجب أن يبدأ عنوان الخادم بـ https:// لحماية الاتصال وبيانات الدخول.')
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) {
    throw new Error('اكتب عنوان الخادم فقط دون مسار إضافي أو بيانات دخول أو علامات استعلام.')
  }

  const normalized = parsed.origin.replace(/\/$/, '')
  try {
    localStorage.setItem(API_BASE_URL_KEY, normalized)
  } catch {
    throw new Error('تعذر حفظ عنوان الخادم على هذا الجهاز.')
  }
  return normalized
}

/**
 * Session token accessors. The token is kept in a module-scoped variable and
 * is deliberately NOT persisted anywhere the browser can read it back.
 */
export function setMemoryToken(token) {
  memoryToken = token || ''
}

export function getMemoryToken() {
  return memoryToken
}

export function setMemoryCsrfToken(token) {
  memoryCsrfToken = token || ''
}

export function getMemoryCsrfToken() {
  return memoryCsrfToken
}

/**
 * Read the CSRF token. Prefers the in-memory copy (native app) and falls back
 * to the readable `mf_csrf` cookie set by the server (browser double-submit).
 */
function readCsrfToken() {
  if (memoryCsrfToken) return memoryCsrfToken
  try {
    if (typeof document !== 'undefined' && document.cookie) {
      const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([^;]+)`))
      if (match) return decodeURIComponent(match[1])
    }
  } catch {}
  return ''
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Fetch wrapper for all `/api/` calls.
 * Adds the CSRF header on state-changing requests and, in the browser, sends
 * cookies with `credentials: 'include'`.
 */
export function apiFetch(input, init = {}) {
  const isApiPath = typeof input === 'string' && input.startsWith('/api/')
  if (!isApiPath) return fetch(input, init)

  const method = String(init.method || 'GET').toUpperCase()
  const headers = { ...(init.headers || {}) }

  if (!SAFE_METHODS.has(method)) {
    const csrf = readCsrfToken()
    if (csrf) headers[CSRF_HEADER] = csrf
  }

  if (isAndroidShell()) {
    const baseUrl = getApiBaseUrl()
    if (!baseUrl) {
      return Promise.reject(new Error('لم يتم ضبط عنوان الخادم المركزي لهذا الجهاز بعد.'))
    }
    if (memoryToken) headers['Authorization'] = `Bearer ${memoryToken}`
    // Declare the native platform so the server returns the session token in
    // the JSON body (to keep in memory) instead of relying on a cookie.
    headers['X-Client-Platform'] = 'native'
    return fetch(`${baseUrl}${input}`, { ...init, headers })
  }

  // Browser: the session cookie is HttpOnly and sent automatically.
  return fetch(input, { ...init, headers, credentials: 'include' })
}

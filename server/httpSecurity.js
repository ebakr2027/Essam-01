import crypto from 'node:crypto'

/**
 * HTTP Security Module
 * ------------------------------------------------------------------
 * Centralises the browser-facing transport security concerns that used
 * to be handled by storing the session token in localStorage:
 *
 *  1. Session transport via HttpOnly cookies (immune to XSS token theft).
 *  2. CSRF protection using the double-submit cookie pattern plus an
 *     Origin/Referer allow-list check on every state-changing request.
 *  3. A native-app escape hatch: the bundled Android (Capacitor) shell
 *     cannot rely on cookies for cross-origin calls, so it authenticates
 *     with a Bearer token that it keeps in memory only.
 *
 * Nothing here trusts client-supplied identity: the cookie/token is the
 * only source of the session, exactly as before.
 */

export const SESSION_COOKIE = 'mf_session'
export const CSRF_COOKIE = 'mf_csrf'
export const CSRF_HEADER = 'x-csrf-token'

// 12 hours, matching the server-side sliding session TTL.
const SESSION_COOKIE_MAX_AGE_S = 12 * 60 * 60

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Parse a Cookie header into a plain object.
 */
export function parseCookies(req) {
  const header = req.headers?.cookie
  if (!header) return {}
  const out = {}
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(value)
    } catch {
      out[key] = value
    }
  }
  return out
}

/**
 * Serialise a Set-Cookie value.
 */
function serializeCookie(name, value, { maxAge, httpOnly, secure, sameSite = 'Strict', path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`]
  if (httpOnly) parts.push('HttpOnly')
  if (secure) parts.push('Secure')
  if (typeof maxAge === 'number') parts.push(`Max-Age=${maxAge}`)
  return parts.join('; ')
}

/**
 * Whether the current request arrived over TLS (directly or via a proxy).
 * Secure cookies are only set when this is true, so plain-HTTP localhost
 * development keeps working.
 */
export function isSecureRequest(req) {
  if (req.socket?.encrypted) return true
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
  return proto === 'https'
}

/**
 * Issue a fresh session + CSRF cookie pair.
 * Returns the CSRF token so it can also be returned in the JSON body for
 * clients that prefer to keep it in memory.
 */
export function issueSessionCookies(req, res, sessionToken) {
  const secure = isSecureRequest(req)
  const csrfToken = crypto.randomBytes(32).toString('hex')

  const cookies = [
    serializeCookie(SESSION_COOKIE, sessionToken, {
      maxAge: SESSION_COOKIE_MAX_AGE_S,
      httpOnly: true,
      secure
    }),
    serializeCookie(CSRF_COOKIE, csrfToken, {
      maxAge: SESSION_COOKIE_MAX_AGE_S,
      httpOnly: false, // must be readable by the SPA to echo it back
      secure
    })
  ]

  appendSetCookie(res, cookies)
  return csrfToken
}

/**
 * Clear both cookies on logout.
 */
export function clearSessionCookies(req, res) {
  const secure = isSecureRequest(req)
  appendSetCookie(res, [
    serializeCookie(SESSION_COOKIE, '', { maxAge: 0, httpOnly: true, secure }),
    serializeCookie(CSRF_COOKIE, '', { maxAge: 0, httpOnly: false, secure })
  ])
}

function appendSetCookie(res, cookies) {
  const existing = res.getHeader('Set-Cookie')
  if (!existing) {
    res.setHeader('Set-Cookie', cookies)
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, ...cookies])
  } else {
    res.setHeader('Set-Cookie', [existing, ...cookies])
  }
}

/**
 * Read the session token from the request.
 * Priority: HttpOnly cookie (browser) -> Bearer header (native app).
 */
export function readSessionToken(req) {
  const cookies = parseCookies(req)
  if (cookies[SESSION_COOKIE]) return cookies[SESSION_COOKIE]

  const authHeader = String(req.headers?.authorization || '')
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim()

  const legacy = req.headers?.['x-session-token']
  if (legacy) return String(legacy).trim()

  return ''
}

/**
 * Whether the request authenticated with a Bearer token rather than a cookie.
 * Bearer clients are not vulnerable to CSRF (the credential is not ambient),
 * so the CSRF check is skipped for them.
 */
export function isBearerAuth(req) {
  const authHeader = String(req.headers?.authorization || '')
  if (authHeader.startsWith('Bearer ')) return true
  return Boolean(req.headers?.['x-session-token'])
}

/**
 * Whether the caller is the bundled native shell and therefore wants the
 * session token in the JSON body (to hold in memory) instead of a cookie.
 *
 * This must be decidable BEFORE login — at that point the client has no
 * credential yet — so it is driven by an explicit client-declared header
 * rather than by the presence of a Bearer token.
 */
export function wantsBearerToken(req) {
  if (isBearerAuth(req)) return true
  return String(req.headers?.['x-client-platform'] || '').toLowerCase() === 'native'
}

/**
 * Verify the Origin/Referer of a state-changing request against the set of
 * origins the server is willing to serve. Same-origin requests (no Origin
 * header, or an Origin matching the Host) are always allowed.
 */
export function isOriginAllowed(req, extraAllowedOrigins = []) {
  const origin = req.headers?.origin
  if (!origin) {
    // No Origin header: either a same-origin form post or a non-browser client.
    // Fall back to Referer when present.
    const referer = req.headers?.referer
    if (!referer) return true
    try {
      return isSameOrigin(new URL(referer).origin, req) || extraAllowedOrigins.includes(new URL(referer).origin)
    } catch {
      return false
    }
  }
  if (isSameOrigin(origin, req)) return true
  return extraAllowedOrigins.includes(origin)
}

function isSameOrigin(origin, req) {
  const host = req.headers?.host
  if (!host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/**
 * Enforce CSRF protection for a state-changing request that was authenticated
 * via cookie. Returns { ok: true } or { ok: false, status, error, code }.
 */
export function verifyCsrf(req, extraAllowedOrigins = [], { requireToken = true } = {}) {
  if (SAFE_METHODS.has(String(req.method || 'GET').toUpperCase())) return { ok: true }

  if (!isOriginAllowed(req, extraAllowedOrigins)) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_ORIGIN_REJECTED',
      error: 'تم رفض الطلب لأن مصدره غير موثوق (فشل التحقق من الأصل).'
    }
  }

  // Bearer-authenticated clients (native app) are exempt: the credential is
  // not sent automatically by the browser, so there is nothing to forge.
  if (isBearerAuth(req)) return { ok: true }

  // Session-entry endpoints (first-run bootstrap, login) run before the client
  // can hold a CSRF cookie, so there is no ambient credential to forge. They
  // still pass the Origin/Referer check above; only the token echo is skipped.
  if (!requireToken) return { ok: true }

  const cookies = parseCookies(req)
  const cookieToken = cookies[CSRF_COOKIE]
  const headerToken = req.headers?.[CSRF_HEADER]

  if (!cookieToken || !headerToken) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_TOKEN_MISSING',
      error: 'رمز حماية CSRF مفقود. أعد تحميل الصفحة ثم حاول مرة أخرى.'
    }
  }

  const a = Buffer.from(String(cookieToken))
  const b = Buffer.from(String(headerToken))
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_TOKEN_INVALID',
      error: 'رمز حماية CSRF غير صالح. أعد تحميل الصفحة ثم حاول مرة أخرى.'
    }
  }

  return { ok: true }
}

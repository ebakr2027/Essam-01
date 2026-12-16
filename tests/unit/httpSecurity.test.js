import { describe, it, expect } from 'vitest'
import {
  parseCookies,
  isSecureRequest,
  readSessionToken,
  isBearerAuth,
  wantsBearerToken,
  isOriginAllowed,
  verifyCsrf,
  SESSION_COOKIE,
  CSRF_COOKIE,
  CSRF_HEADER
} from '../../server/httpSecurity.js'

/**
 * Server-side security tests for the cookie/CSRF layer.
 * These are the counterpart to the client tests: together they prove the
 * session no longer travels in a JavaScript-readable place, and that
 * cross-site state changes are rejected.
 */
const makeReq = (over = {}) => ({
  method: 'GET',
  headers: {},
  socket: {},
  ...over
})

describe('httpSecurity — cookie parsing', () => {
  it('parses a Cookie header into key/value pairs', () => {
    const req = makeReq({ headers: { cookie: 'a=1; mf_session=abc%20def; b=2' } })
    expect(parseCookies(req)).toEqual({ a: '1', mf_session: 'abc def', b: '2' })
  })

  it('returns an empty object when there is no Cookie header', () => {
    expect(parseCookies(makeReq())).toEqual({})
  })
})

describe('httpSecurity — secure request detection', () => {
  it('detects a direct TLS socket', () => {
    expect(isSecureRequest(makeReq({ socket: { encrypted: true } }))).toBe(true)
  })

  it('honours the x-forwarded-proto header behind a proxy', () => {
    expect(isSecureRequest(makeReq({ headers: { 'x-forwarded-proto': 'https' } }))).toBe(true)
    expect(isSecureRequest(makeReq({ headers: { 'x-forwarded-proto': 'http' } }))).toBe(false)
  })

  it('treats plain HTTP as insecure', () => {
    expect(isSecureRequest(makeReq())).toBe(false)
  })
})

describe('httpSecurity — session token extraction', () => {
  it('reads the token from the HttpOnly cookie first', () => {
    const req = makeReq({ headers: { cookie: `${SESSION_COOKIE}=cookie-token`, authorization: 'Bearer header-token' } })
    expect(readSessionToken(req)).toBe('cookie-token')
  })

  it('falls back to the Bearer header for the native app', () => {
    const req = makeReq({ headers: { authorization: 'Bearer native-token' } })
    expect(readSessionToken(req)).toBe('native-token')
    expect(isBearerAuth(req)).toBe(true)
  })

  it('returns an empty string when no credential is present', () => {
    expect(readSessionToken(makeReq())).toBe('')
    expect(isBearerAuth(makeReq())).toBe(false)
  })
})

describe('httpSecurity — native client detection', () => {
  it('detects the native shell from the X-Client-Platform header before login', () => {
    // At login time the client has no credential yet, so the platform header
    // is the only signal that it wants a token in the body.
    const req = makeReq({ headers: { 'x-client-platform': 'native' } })
    expect(wantsBearerToken(req)).toBe(true)
    expect(isBearerAuth(req)).toBe(false)
  })

  it('treats a Bearer-authenticated request as a token client', () => {
    expect(wantsBearerToken(makeReq({ headers: { authorization: 'Bearer t' } }))).toBe(true)
  })

  it('does not treat a plain browser request as a token client', () => {
    expect(wantsBearerToken(makeReq({ headers: { 'x-client-platform': 'web' } }))).toBe(false)
    expect(wantsBearerToken(makeReq())).toBe(false)
  })
})

describe('httpSecurity — CSRF protection', () => {
  it('allows safe methods without a token', () => {
    expect(verifyCsrf(makeReq({ method: 'GET' })).ok).toBe(true)
    expect(verifyCsrf(makeReq({ method: 'HEAD' })).ok).toBe(true)
  })

  it('rejects a state change with no CSRF token', () => {
    const res = verifyCsrf(makeReq({ method: 'POST', headers: { host: 'localhost:3001' } }))
    expect(res.ok).toBe(false)
    expect(res.code).toBe('CSRF_TOKEN_MISSING')
  })

  it('rejects a mismatched CSRF token', () => {
    const req = makeReq({
      method: 'POST',
      headers: {
        host: 'localhost:3001',
        cookie: `${CSRF_COOKIE}=right-token`,
        [CSRF_HEADER]: 'wrong-token'
      }
    })
    const res = verifyCsrf(req)
    expect(res.ok).toBe(false)
    expect(res.code).toBe('CSRF_TOKEN_INVALID')
  })

  it('accepts a matching double-submit token', () => {
    const req = makeReq({
      method: 'POST',
      headers: {
        host: 'localhost:3001',
        cookie: `${CSRF_COOKIE}=matching-token`,
        [CSRF_HEADER]: 'matching-token'
      }
    })
    expect(verifyCsrf(req).ok).toBe(true)
  })

  it('rejects a cross-origin state change', () => {
    const req = makeReq({
      method: 'POST',
      headers: {
        host: 'localhost:3001',
        origin: 'https://evil.example.com',
        cookie: `${CSRF_COOKIE}=t`,
        [CSRF_HEADER]: 't'
      }
    })
    const res = verifyCsrf(req)
    expect(res.ok).toBe(false)
    expect(res.code).toBe('CSRF_ORIGIN_REJECTED')
  })

  it('exempts Bearer-authenticated clients (native app) from the CSRF check', () => {
    const req = makeReq({
      method: 'POST',
      headers: { host: 'localhost:3001', authorization: 'Bearer native-token' }
    })
    expect(verifyCsrf(req).ok).toBe(true)
  })

  it('allows the bundled Android app origin explicitly', () => {
    const req = makeReq({
      method: 'POST',
      headers: { host: 'localhost:3001', origin: 'https://localhost' }
    })
    expect(isOriginAllowed(req, ['https://localhost'])).toBe(true)
  })
})

describe('httpSecurity — session-entry CSRF exemption', () => {
  it('skips the token echo for a session-entry request from an allowed origin', () => {
    const req = makeReq({
      method: 'POST',
      headers: { host: 'localhost:3001', origin: 'http://localhost:3001' }
    })
    expect(verifyCsrf(req, [], { requireToken: false }).ok).toBe(true)
  })

  it('still rejects a session-entry request from a foreign origin', () => {
    const req = makeReq({
      method: 'POST',
      headers: { host: 'localhost:3001', origin: 'https://evil.example.com' }
    })
    const res = verifyCsrf(req, [], { requireToken: false })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('CSRF_ORIGIN_REJECTED')
  })

  it('still requires the token by default (no exemption leaks to other routes)', () => {
    const req = makeReq({
      method: 'POST',
      headers: { host: 'localhost:3001', origin: 'http://localhost:3001' }
    })
    const res = verifyCsrf(req)
    expect(res.ok).toBe(false)
    expect(res.code).toBe('CSRF_TOKEN_MISSING')
  })
})

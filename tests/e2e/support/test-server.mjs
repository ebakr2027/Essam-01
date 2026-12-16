/**
 * E2E test harness server
 * ------------------------------------------------------------------
 * Why this exists
 * ---------------
 * The production backend (server/server.js) persists to SQLite through
 * better-sqlite3, a native addon. In some CI/sandbox images that addon
 * cannot be loaded (the process dies with SIGSEGV on first use), which
 * makes it impossible to boot the real server there.
 *
 * This harness therefore runs the REAL frontend bundle (dist/) against an
 * in-memory implementation of the same HTTP contract, and — crucially —
 * it reuses the REAL security module (server/httpSecurity.js) for session
 * cookies and CSRF. So the browser really does:
 *   - receive an HttpOnly + SameSite=Strict session cookie,
 *   - echo the double-submit CSRF token on every state change,
 *   - get rejected on bad credentials.
 *
 * It is a test double for storage only, never for security.
 *
 * Run:  node tests/e2e/support/test-server.mjs
 * Env:  E2E_PORT (default 4173)
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  issueSessionCookies,
  clearSessionCookies,
  readSessionToken,
  verifyCsrf,
  CSRF_HEADER
} from '../../../server/httpSecurity.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')

const PORT = Number(process.env.E2E_PORT || 4173)
const HOST = '127.0.0.1'

// ---------------------------------------------------------------------------
// Password hashing — same parameters as server/auth.js (PBKDF2-SHA512)
// ---------------------------------------------------------------------------
const PBKDF2_ITERATIONS = 100000
const KEY_LEN = 64
const DIGEST = 'sha512'

function hashPassword(password, salt = crypto.randomBytes(24).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LEN, DIGEST).toString('hex')
  return { hash, salt, iterations: PBKDF2_ITERATIONS }
}

function verifyPassword(password, storedHash, salt, iterations = PBKDF2_ITERATIONS) {
  if (!password || !storedHash || !salt) return false
  try {
    const computed = crypto.pbkdf2Sync(password, salt, iterations, KEY_LEN, DIGEST).toString('hex')
    const a = Buffer.from(computed, 'hex')
    const b = Buffer.from(storedHash, 'hex')
    if (a.length !== b.length) return false
    return crypto.timingSafeEqual(a, b)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Seed data — a minimal but complete factory so a production order can be
// created and activated end to end.
// ---------------------------------------------------------------------------
export const E2E_ADMIN = { username: 'e2e_admin', password: 'E2e-Passw0rd!', name: 'مدير الاختبار' }

const ALL_PERMISSIONS = [
  'read', 'raw_receiving', 'quality_qc', 'production', 'dispatch',
  'inventory_adjust', 'edit_master', 'manage_users', 'backup_restore', 'view_audit'
]

function buildSeedStore() {
  const now = new Date().toISOString()
  const future = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10)
  const { hash, salt, iterations } = hashPassword(E2E_ADMIN.password)

  return {
    schemaVersion: 1,
    revision: 1,
    settings: { factoryName: 'مصنع البكر - بيئة الاختبار', expiryAlertDays: 7, units: [] },
    suppliers: [{ id: 'sup-e2e', name: 'مورد الاختبار', code: 'SUP-E2E', active: true }],
    materials: [{
      id: 'mat-e2e',
      name: 'لحم بقري طازج',
      code: 'MAT-E2E',
      category: 'لحوم',
      unit: 'كجم',
      baseUnit: 'كجم',
      defaultShelfDays: 30,
      defaultStorage: 'تبريد 4',
      minimumStock: 0,
      conversions: [],
      active: true
    }],
    warehouses: [{ id: 'wh-e2e', name: 'مخزن الخامات', code: 'WH-E2E', active: true }],
    storageLocations: [],
    vehicles: [],
    representatives: [],
    distributors: [],
    rawLots: [{
      id: 'lot-e2e',
      batchNumber: 'LOT-E2E-001',
      materialId: 'mat-e2e',
      materialName: 'لحم بقري طازج',
      supplierId: 'sup-e2e',
      supplierName: 'مورد الاختبار',
      weight: 1000,
      remaining: 1000,
      unit: 'كجم',
      status: 'available',
      receiptDate: now.slice(0, 10),
      expiryDate: future,
      warehouseId: 'wh-e2e'
    }],
    products: [{
      id: 'prd-e2e',
      name: 'برجر لحم اختبار',
      code: 'PRD-E2E',
      shelfDays: 90,
      baseUnit: 'كجم',
      weightPerUnitKg: null,
      storageType: 'تجميد -18',
      description: 'منتج اختبار E2E',
      active: true,
      recipe: [{ materialId: 'mat-e2e', qtyPer100: 100, unit: 'كجم' }],
      stages: [
        { id: 'stg-e2e-1', name: 'الفرم', order: 1, isMandatory: true, description: '' },
        { id: 'stg-e2e-2', name: 'التشكيل', order: 2, isMandatory: true, description: '' }
      ],
      conversions: []
    }],
    productionOrders: [],
    finishedLots: [],
    dispatches: [],
    returns: [],
    qualityRecords: [],
    movements: [],
    roles: [{
      id: 'role-admin',
      name: 'مدير النظام',
      description: 'صلاحيات كاملة',
      permissions: ALL_PERMISSIONS,
      active: true,
      isSystem: true
    }],
    users: [{
      id: 'usr-e2e-admin',
      username: E2E_ADMIN.username,
      name: E2E_ADMIN.name,
      title: 'مدير الاختبار',
      roleId: 'role-admin',
      active: true,
      passwordHash: hash,
      salt,
      iterations,
      createdAt: now
    }]
  }
}

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------
let store = buildSeedStore()
let bootstrapNeeded = false
const sessions = new Map() // token -> session
const auditLogs = []

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex')
  const role = (store.roles || []).find(r => r.id === user.roleId)
  const session = {
    token,
    userId: user.id,
    username: user.username,
    name: user.name,
    roleId: role?.id || user.roleId,
    roleName: role?.name || 'مستخدم',
    permissions: Array.isArray(role?.permissions) ? role.permissions : [],
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + 12 * 3600 * 1000
  }
  sessions.set(token, session)
  return session
}

function sanitizeStore(s) {
  return {
    ...s,
    users: (s.users || []).map(({ passwordHash, salt, iterations, ...safe }) => safe)
  }
}

function appendAudit(entry) {
  auditLogs.unshift({
    id: 'aud-' + crypto.randomBytes(6).toString('hex'),
    timestamp: new Date().toISOString(),
    outcome: 'success',
    ...entry
  })
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function sendJson(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(data))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      if (!body.trim()) return resolve({})
      try { resolve(JSON.parse(body)) } catch { reject(new Error('bad json')) }
    })
    req.on('error', reject)
  })
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

function serveStatic(req, res) {
  let reqPath
  try { reqPath = decodeURIComponent(req.url.split('?')[0]) } catch { res.statusCode = 400; return res.end('Bad Request') }
  if (reqPath === '/') reqPath = '/index.html'

  const filePath = path.resolve(DIST_DIR, `.${reqPath}`)
  const rel = path.relative(DIST_DIR, filePath)
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    res.statusCode = 403
    return res.end('Forbidden')
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.statusCode = 200
    res.setHeader('Content-Type', MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream')
    return fs.createReadStream(filePath).pipe(res)
  }

  const indexPath = path.join(DIST_DIR, 'index.html')
  if (fs.existsSync(indexPath)) {
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return fs.createReadStream(indexPath).pipe(res)
  }
  res.statusCode = 404
  res.end('Not Found')
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function handleApi(req, res, pathname) {
  // CSRF guard — identical to production, except that the two endpoints that
  // establish a session (login / bootstrap) are exempt: at that moment the
  // client has no CSRF cookie yet, so there is no ambient credential to forge.
  const isSessionEntry =
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/bootstrap'
  const isTestReset =
    pathname === '/api/__test__/reset' ||
    pathname === '/api/__test__/reset-bootstrap'
  if (!isTestReset) {
    // Session-entry endpoints skip only the token echo; the Origin check
    // still runs, exactly like production.
    const csrf = verifyCsrf(req, [], { requireToken: !isSessionEntry })
    if (!csrf.ok) return sendJson(res, csrf.status, { error: csrf.error, code: csrf.code })
  }

  const session = (() => {
    const token = readSessionToken(req)
    if (!token) return null
    const s = sessions.get(token)
    if (!s) return null
    if (Date.now() > s.expiresAt) { sessions.delete(token); return null }
    return s
  })()

  // ---- health -------------------------------------------------------------
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      status: 'ok',
      version: '0.2.0-e2e',
      serverTime: new Date().toISOString(),
      factoryName: store.settings?.factoryName,
      bootstrapNeeded,
      databaseEngine: 'in-memory (E2E harness)'
    })
  }

  // ---- test-only reset (isolates each spec) ------------------------------
  // Placed before the session guard on purpose: a spec resets state before
  // it has logged in.
  if (pathname === '/api/__test__/reset' && req.method === 'POST') {
    store = buildSeedStore()
    bootstrapNeeded = false
    sessions.clear()
    auditLogs.length = 0
    return sendJson(res, 200, { success: true })
  }

  // ---- test-only: put the server into first-run (no users) state ----------
  if (pathname === '/api/__test__/reset-bootstrap' && req.method === 'POST') {
    store = buildSeedStore()
    store.users = []
    bootstrapNeeded = true
    sessions.clear()
    auditLogs.length = 0
    return sendJson(res, 200, { success: true })
  }

  // ---- auth status --------------------------------------------------------
  if (pathname === '/api/auth/status' && (req.method === 'GET' || req.method === 'POST')) {
    const activeUsers = (store.users || [])
      .filter(u => u.active !== false)
      .map(u => {
        const role = (store.roles || []).find(r => r.id === u.roleId)
        return { username: u.username, name: u.name || u.username, roleName: role?.name || '' }
      })
    return sendJson(res, 200, {
      bootstrapNeeded,
      authenticated: !!session,
      activeUsers,
      session: session
        ? {
            userId: session.userId,
            username: session.username,
            name: session.name,
            roleId: session.roleId,
            roleName: session.roleName,
            permissions: session.permissions,
            expiresAt: session.expiresAt
          }
        : null
    })
  }

  if (pathname === '/api/auth/users' && req.method === 'GET') {
    return sendJson(res, 200, {
      users: (store.users || []).filter(u => u.active !== false).map(u => ({
        username: u.username, name: u.name || u.username
      }))
    })
  }

  // ---- first-run bootstrap ------------------------------------------------
  if (pathname === '/api/auth/bootstrap' && req.method === 'POST') {
    if (!bootstrapNeeded) {
      return sendJson(res, 403, { error: '\u062a\u0645\u062a \u062a\u0647\u064a\u0626\u0629 \u0627\u0644\u0645\u0633\u0624\u0648\u0644 \u0627\u0644\u0623\u0648\u0644 \u0628\u0627\u0644\u0641\u0639\u0644 \u0648\u0645\u063a\u0644\u0642 \u0628\u0634\u0643\u0644 \u062f\u0627\u0626\u0645.', code: 'BOOTSTRAP_LOCKED' })
    }
    const body = await readBody(req)
    const username = String(body.username || '').trim().toLowerCase()
    const name = String(body.name || '').trim()
    const password = String(body.password || '')
    if (username.length < 3) return sendJson(res, 400, { error: '\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u064a\u062c\u0628 \u0623\u0644\u0627 \u064a\u0642\u0644 \u0639\u0646 3 \u0623\u062d\u0631\u0641.' })
    if (!name) return sendJson(res, 400, { error: '\u0627\u0633\u0645 \u0627\u0644\u0639\u0631\u0636 \u0625\u0644\u0632\u0627\u0645\u064a.' })
    if (password.length < 8) return sendJson(res, 400, { error: '\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u064a\u062c\u0628 \u0623\u0644\u0627 \u062a\u0642\u0644 \u0639\u0646 8 \u062e\u0627\u0646\u0627\u062a.' })

    const { hash, salt, iterations } = hashPassword(password)
    const adminUser = {
      id: 'usr-bootstrap-admin', username, name, title: name,
      roleId: 'role-admin', active: true,
      passwordHash: hash, salt, iterations,
      createdAt: new Date().toISOString()
    }
    store.users = [adminUser]
    bootstrapNeeded = false
    appendAudit({ userId: adminUser.id, username, action: 'system_bootstrap', entity: 'system', outcome: 'success' })

    const newSession = createSession(adminUser)
    const csrfToken = issueSessionCookies(req, res, newSession.token)
    return sendJson(res, 200, {
      success: true,
      message: '\u062a\u0645\u062a \u062a\u0647\u064a\u0626\u0629 \u062d\u0633\u0627\u0628 \u0627\u0644\u0645\u0633\u0624\u0648\u0644 \u0627\u0644\u0623\u0648\u0644 \u0628\u0646\u062c\u0627\u062d.',
      csrfToken,
      session: newSession
    })
  }

  // ---- login --------------------------------------------------------------
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const body = await readBody(req)
    const username = String(body.username || '').trim().toLowerCase()
    const password = String(body.password || '')

    if (!username || !password) {
      return sendJson(res, 400, { error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' })
    }

    const user = (store.users || []).find(
      u => (u.username || '').toLowerCase() === username || (u.name || '').toLowerCase() === username
    )

    if (!user || user.active === false) {
      appendAudit({ username, action: 'login_attempt', entity: 'auth', outcome: 'failure', reason: 'مستخدم غير مسجل' })
      return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' })
    }

    if (!verifyPassword(password, user.passwordHash, user.salt, user.iterations)) {
      appendAudit({ userId: user.id, username: user.username, action: 'login_attempt', entity: 'auth', outcome: 'failure', reason: 'كلمة مرور خاطئة' })
      return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' })
    }

    const newSession = createSession(user)
    appendAudit({ userId: user.id, username: user.username, action: 'login', entity: 'auth', outcome: 'success', reason: 'تسجيل دخول ناجح' })

    // Real cookie issuance: HttpOnly + SameSite=Strict (+ Secure over TLS)
    const csrfToken = issueSessionCookies(req, res, newSession.token)

    return sendJson(res, 200, { success: true, csrfToken, session: newSession })
  }

  // ---- logout -------------------------------------------------------------
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    if (session) sessions.delete(session.token)
    clearSessionCookies(req, res)
    return sendJson(res, 200, { success: true })
  }

  // ---- everything below requires a session --------------------------------
  if (!session) {
    return sendJson(res, 401, { error: 'جلسة العمل غير صالحة أو انتهت مدتها.', code: 'UNAUTHORIZED' })
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    return sendJson(res, 200, {
      user: {
        id: session.userId, username: session.username, name: session.name,
        roleId: session.roleId, roleName: session.roleName, permissions: session.permissions
      }
    })
  }

  // ---- store --------------------------------------------------------------
  if (pathname === '/api/store' && req.method === 'GET') {
    res.setHeader('ETag', `"rev-${store.revision || 1}"`)
    return sendJson(res, 200, sanitizeStore(store))
  }

  if (pathname === '/api/store' && req.method === 'POST') {
    const body = await readBody(req)
    if (!body.store || typeof body.store !== 'object') {
      return sendJson(res, 400, { error: 'حزمة البيانات غير صالحة.' })
    }
    const baseRevision = body.baseRevision !== undefined && body.baseRevision !== null
      ? Number(body.baseRevision)
      : null
    if (baseRevision !== null && baseRevision !== Number(store.revision || 1)) {
      return sendJson(res, 409, {
        error: 'تعارض في التزامن (نسخة متقادمة).',
        code: 'STALE_REVISION_CONFLICT',
        currentRevision: store.revision,
        baseRevision
      })
    }

    // Preserve server-owned credentials, exactly like the real API.
    const currentById = new Map((store.users || []).map(u => [u.id, u]))
    const nextUsers = Array.isArray(body.store.users)
      ? body.store.users.map(u => {
          const existing = currentById.get(u.id)
          const { password, token, sessionToken, ...safe } = u
          if (existing) {
            return { ...safe, passwordHash: existing.passwordHash, salt: existing.salt, iterations: existing.iterations }
          }
          return safe
        })
      : store.users

    store = {
      ...body.store,
      users: nextUsers,
      revision: Number(store.revision || 1) + 1
    }
    appendAudit({
      userId: session.userId, username: session.username, action: 'update_store',
      entity: 'store', reason: body.auditMeta?.reason || 'تحديث بيانات النظام'
    })
    res.setHeader('ETag', `"rev-${store.revision}"`)
    return sendJson(res, 200, { success: true, store: sanitizeStore(store), revision: store.revision })
  }

  // ---- audit --------------------------------------------------------------
  if (pathname === '/api/audit-logs' && req.method === 'GET') {
    return sendJson(res, 200, { logs: auditLogs, total: auditLogs.length })
  }

  // ---- users / roles ------------------------------------------------------
  if (pathname === '/api/users' && req.method === 'GET') {
    return sendJson(res, 200, {
      users: (store.users || []).map(({ passwordHash, salt, iterations, ...rest }) => rest)
    })
  }

  if (pathname === '/api/roles' && req.method === 'GET') {
    return sendJson(res, 200, { roles: store.roles || [], allPermissions: {} })
  }

  // ---- sync ---------------------------------------------------------------
  if (pathname === '/api/sync/operations' && req.method === 'POST') {
    return sendJson(res, 200, { success: true, results: [], latestStore: sanitizeStore(store) })
  }

  if (pathname === '/api/sync/conflicts' && req.method === 'GET') {
    return sendJson(res, 200, { success: true, conflicts: [] })
  }

  // ---- test-only seed inspection -----------------------------------------
  if (pathname === '/api/__test__/store' && req.method === 'GET') {
    return sendJson(res, 200, sanitizeStore(store))
  }

  return sendJson(res, 404, { error: 'نقطة النهاية المطلوبة غير موجودة.', path: pathname })
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const pathname = (req.url || '').split('?')[0]

  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    return res.end()
  }

  if (pathname.startsWith('/api/')) {
    try {
      return await handleApi(req, res, pathname)
    } catch (err) {
      console.error('[e2e-harness] API error:', err)
      return sendJson(res, 500, { error: 'خطأ داخلي في خادم الاختبار.' })
    }
  }

  return serveStatic(req, res)
})

server.listen(PORT, HOST, () => {
  console.log(`[e2e-harness] listening on http://${HOST}:${PORT}`)
  console.log(`[e2e-harness] serving ${DIST_DIR}`)
  console.log(`[e2e-harness] admin: ${E2E_ADMIN.username}`)
})

process.on('SIGTERM', () => server.close(() => process.exit(0)))
process.on('SIGINT', () => server.close(() => process.exit(0)))

import url from 'node:url'
import {
  hashPassword,
  verifyPassword,
  createSession,
  verifySession,
  revokeSession,
  clearUserSessions,
  clearInMemorySessions,
  hasPermission,
  isBootstrapNeeded,
  bootstrapInitialAdmin,
  PERMISSIONS,
  DEFAULT_ROLES
} from './auth.js'
import {
  getStore,
  authorizeStoreChanges,
  saveStoreAtomic,
  appendAuditLog,
  queryAuditLogs,
  previewMigration,
  commitMigration,
  previewJsonMigration,
  commitJsonMigration,
  exportDatabaseBackup,
  restoreDatabaseBackup,
  processBatchOperations,
  querySyncConflicts,
  resolveSyncConflict,
  previewFactoryReset,
  executeFactoryReset
} from './db.js'
import {
  issueSessionCookies,
  clearSessionCookies,
  readSessionToken,
  verifyCsrf,
  isBearerAuth,
  wantsBearerToken,
  CSRF_HEADER
} from './httpSecurity.js'

const MAX_BODY_BYTES = 50 * 1024 * 1024
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_MAX_ATTEMPTS = 20
const loginAttemptsByIp = new Map()
const ANDROID_APP_ORIGINS = new Set(['https://localhost', 'http://localhost'])

function applyAndroidAppCors(req, res) {
  const origin = String(req.headers.origin || '')
  if (!ANDROID_APP_ORIGINS.has(origin)) return
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', `Authorization, Content-Type, If-Match, X-Session-Token, X-Client-Platform, ${CSRF_HEADER}`)
  // The native shell authenticates with a Bearer token, so it must be allowed
  // to read the CSRF token we hand back in the JSON body.
  res.setHeader('Access-Control-Expose-Headers', 'ETag')
}

function sanitizeStoreForClient(store) {
  if (!store || typeof store !== 'object') return store
  return {
    ...store,
    users: (store.users || []).map(user => {
      const { password, passwordHash, salt, iterations, token, sessionToken, ...safeUser } = user
      return safeUser
    })
  }
}

function getClientIp(req) {
  return req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown'
}

function getLoginRateLimit(ip, now = Date.now()) {
  const record = loginAttemptsByIp.get(ip)
  if (!record || now - record.windowStartedAt >= LOGIN_WINDOW_MS) {
    return { allowed: true, record: { windowStartedAt: now, attempts: 0 } }
  }
  return {
    allowed: record.attempts < LOGIN_MAX_ATTEMPTS,
    retryAfterSeconds: Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - record.windowStartedAt)) / 1000)),
    record
  }
}

function recordLoginAttempt(ip, now = Date.now()) {
  const { record } = getLoginRateLimit(ip, now)
  loginAttemptsByIp.set(ip, { ...record, attempts: record.attempts + 1 })
}

function clearLoginAttempts(ip) {
  loginAttemptsByIp.delete(ip)
}

/**
 * Helper to parse request body as JSON
 */
async function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    let settled = false
    let tooLarge = false
    req.on('data', chunk => {
      if (settled || tooLarge) return
      body += chunk.toString('utf8')
      if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
        tooLarge = true
        settled = true
        body = ''
        const error = new Error('حجم البيانات المرسلة كبير جداً.')
        error.statusCode = 413
        reject(error)
      }
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      if (!body.trim()) return resolve({})
      try {
        resolve(JSON.parse(body))
      } catch (err) {
        const error = new Error('صيغة البيانات غير صالحة (JSON غير صحيح).')
        error.statusCode = 400
        reject(error)
      }
    })
    req.on('error', err => {
      if (settled) return
      settled = true
      reject(err)
    })
  })
}

/**
 * Send JSON response helper
 */
function sendJson(res, statusCode, data) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.end(JSON.stringify(data))
}

/**
 * Extract authenticated session from request
 */
function getSessionFromReq(req) {
  // The token now arrives in an HttpOnly cookie for browsers, or as a Bearer
  // header for the bundled native app. It is never read from client storage.
  return verifySession(readSessionToken(req))
}

/**
 * Apply selective patch changes to an in-memory store object
 */
export function applyStorePatch(store, patch) {
  if (!patch || !patch.collections || typeof patch.collections !== 'object') {
    return store
  }
  const cloned = { ...store }
  for (const [colKey, changes] of Object.entries(patch.collections)) {
    if (!changes) continue
    const currentList = Array.isArray(cloned[colKey]) ? [...cloned[colKey]] : []
    const toDelete = new Set(Array.isArray(changes.delete) ? changes.delete : [])
    let filtered = currentList.filter(item => !toDelete.has(item.id))
    for (const item of (changes.upsert || [])) {
      const idx = filtered.findIndex(existing => existing.id === item.id)
      if (idx >= 0) {
        filtered[idx] = { ...filtered[idx], ...item }
      } else {
        filtered.push(item)
      }
    }
    cloned[colKey] = filtered
  }
  return cloned
}

/**
 * Main API Request Dispatcher
 * Compatible with Node http.createServer and Vite connect middleware
 */
export async function handleApiRequest(req, res, next = null) {
  const parsedUrl = url.parse(req.url, true)
  const pathname = parsedUrl.pathname || ''

  // Allow only the bundled Android app origin to call the factory API cross-origin.
  applyAndroidAppCors(req, res)

  // Only handle routes beginning with /api/
  if (!pathname.startsWith('/api/')) {
    if (typeof next === 'function') return next()
    res.statusCode = 404
    res.end('Not Found')
    return
  }

  // Handle CORS preflight OPTIONS requests
  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.end()
    return
  }

  // ----------------------------------------------------
  // CSRF guard for cookie-authenticated state changes
  // ----------------------------------------------------
  // The two endpoints that establish a session (first-run bootstrap and
  // login) are called before the client can have a CSRF cookie, so they are
  // exempt from the token echo. They still go through the Origin/Referer
  // allow-list check inside verifyCsrf.
  const isSessionEntry =
    pathname === '/api/auth/bootstrap' || pathname === '/api/auth/login'
  const csrf = verifyCsrf(req, [...ANDROID_APP_ORIGINS], { requireToken: !isSessionEntry })
  if (!csrf.ok) {
    return sendJson(res, csrf.status, { error: csrf.error, code: csrf.code })
  }

  try {
    // ----------------------------------------------------
    // Health & System Info
    // ----------------------------------------------------
    if (pathname === '/api/health' && req.method === 'GET') {
      const store = getStore()
      return sendJson(res, 200, {
        status: 'ok',
        version: '1.0.0',
        serverTime: new Date().toISOString(),
        factoryName: store.settings?.factoryName || 'مصنع البكر',
        bootstrapNeeded: isBootstrapNeeded(store),
        databaseEngine: 'SQLite (WAL Mode)'
      })
    }

    // ----------------------------------------------------
    // Auth Status
    // ----------------------------------------------------
    if (pathname === '/api/auth/status' && (req.method === 'GET' || req.method === 'POST')) {
      const store = getStore()
      const session = getSessionFromReq(req)
      const activeUsers = (store.users || [])
        .filter(u => u.active !== false)
        .map(u => {
          const role = (store.roles || []).find(r => r.id === u.roleId)
          return {
            username: u.username,
            name: u.name || u.username,
            roleName: role?.name || ''
          }
        })

      return sendJson(res, 200, {
        bootstrapNeeded: isBootstrapNeeded(store),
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
      const store = getStore()
      const users = (store.users || [])
        .filter(u => u.active !== false)
        .map(u => {
          const role = (store.roles || []).find(r => r.id === u.roleId)
          return {
            username: u.username,
            name: u.name || u.username,
            roleName: role?.name || ''
          }
        })
      return sendJson(res, 200, { users })
    }

    // ----------------------------------------------------
    // Bootstrap Initial Admin
    // ----------------------------------------------------
    if (pathname === '/api/auth/bootstrap' && req.method === 'POST') {
      const store = getStore()
      if (!isBootstrapNeeded(store)) {
        appendAuditLog({
          username: 'unknown',
          action: 'bootstrap_attempt_blocked',
          entity: 'auth',
          entityId: 'admin_initial',
          reason: 'محاولة إعادة تهيئة مسؤول النظام بعد اكتمال التهيئة',
          outcome: 'blocked'
        })
        return sendJson(res, 403, {
          error: 'تمت تهيئة المسؤول الأول بالفعل ومغلق بشكل دائم.',
          code: 'BOOTSTRAP_LOCKED'
        })
      }

      const body = await parseJsonBody(req)
      const result = bootstrapInitialAdmin(store, body)
      if (!result.success) {
        return sendJson(res, 400, { error: result.error })
      }

      await saveStoreAtomic(result.store, {
        userId: result.adminUser.id,
        username: result.adminUser.username,
        userRole: 'role-admin',
        action: 'system_bootstrap',
        entity: 'system',
        entityId: 'admin_initial',
        reason: 'تهيئة أول مدير نظام وتعيين الأدوار الافتراضية',
        outcome: 'success'
      }, store.revision)

      const adminRole = result.store.roles.find(r => r.id === 'role-admin')
      const session = createSession(result.adminUser, adminRole)

      // Browser clients receive the session in an HttpOnly cookie; the native
      // app receives the raw token to keep in memory only.
      const csrfToken = issueSessionCookies(req, res, session.token)

      return sendJson(res, 200, {
        success: true,
        message: 'تمت تهيئة حساب المسؤول الأول بنجاح.',
        token: wantsBearerToken(req) ? session.token : undefined,
        csrfToken,
        session
      })
    }

    // ----------------------------------------------------
    // Login
    // ----------------------------------------------------
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const clientIp = getClientIp(req)
      const rateLimit = getLoginRateLimit(clientIp)
      if (!rateLimit.allowed) {
        res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds))
        return sendJson(res, 429, { error: 'محاولات تسجيل الدخول كثيرة. حاول مرة أخرى بعد قليل.', code: 'LOGIN_RATE_LIMITED' })
      }
      recordLoginAttempt(clientIp)

      const body = await parseJsonBody(req)
      const username = String(body.username || '').trim().toLowerCase()
      const password = String(body.password || '')

      if (!username || !password) {
        return sendJson(res, 400, { error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' })
      }

      const store = getStore()
      const user = (store.users || []).find(
        u => (u.username || '').toLowerCase() === username || (u.name || '').toLowerCase() === username
      )

      if (!user) {
        appendAuditLog({
          username,
          action: 'login_attempt',
          entity: 'auth',
          entityId: username,
          reason: 'محاولة تسجيل دخول لمستخدم غير مسجل',
          outcome: 'failure'
        })
        return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' })
      }

      if (user.active === false) {
        appendAuditLog({
          userId: user.id,
          username: user.username || user.name,
          action: 'login_attempt',
          entity: 'auth',
          entityId: user.id,
          reason: 'محاولة تسجيل دخول لحساب معطل',
          outcome: 'failure'
        })
        return sendJson(res, 403, { error: 'هذا الحساب معطل حالياً من قِبل إدارة النظام.' })
      }

      const isMatch = verifyPassword(password, user.passwordHash, user.salt, user.iterations)
      if (!isMatch) {
        appendAuditLog({
          userId: user.id,
          username: user.username || user.name,
          action: 'login_attempt',
          entity: 'auth',
          entityId: user.id,
          reason: 'كلمة مرور خاطئة',
          outcome: 'failure'
        })
        return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' })
      }

      const role = (store.roles || []).find(r => r.id === user.roleId)
      const session = createSession(user, role)
      clearLoginAttempts(clientIp)

      appendAuditLog({
        userId: user.id,
        username: user.username || user.name,
        userRole: user.roleId,
        action: 'login',
        entity: 'auth',
        entityId: user.id,
        reason: 'تسجيل دخول ناجح إلى النظام',
        outcome: 'success'
      })

      const csrfToken = issueSessionCookies(req, res, session.token)

      return sendJson(res, 200, {
        success: true,
        token: wantsBearerToken(req) ? session.token : undefined,
        csrfToken,
        session
      })
    }

    // ----------------------------------------------------
    // Logout
    // ----------------------------------------------------
    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const session = getSessionFromReq(req)
      if (session) {
        revokeSession(session.token)
        appendAuditLog({
          userId: session.userId,
          username: session.username,
          userRole: session.roleId,
          action: 'logout',
          entity: 'auth',
          entityId: session.userId,
          reason: 'تسجيل خروج من النظام',
          outcome: 'success'
        })
      }
      clearSessionCookies(req, res)
      return sendJson(res, 200, { success: true, message: 'تم تسجيل الخروج بنجاح.' })
    }

    // ----------------------------------------------------
    // Protected Endpoint Guard
    // All routes below require a valid session
    // ----------------------------------------------------
    const session = getSessionFromReq(req)
    if (!session) {
      return sendJson(res, 401, {
        error: 'جلسة العمل غير صالحة أو انتهت مدتها. يرجى تسجيل الدخول مجدداً.',
        code: 'UNAUTHORIZED'
      })
    }

    // ----------------------------------------------------
    // User Profile / Session Me
    // ----------------------------------------------------
    if (pathname === '/api/auth/me' && req.method === 'GET') {
      return sendJson(res, 200, {
        user: {
          id: session.userId,
          username: session.username,
          name: session.name,
          roleId: session.roleId,
          roleName: session.roleName,
          permissions: session.permissions
        }
      })
    }

    // ----------------------------------------------------
    // Selective Factory Reset: preview and confirmed commit
    // ----------------------------------------------------
    if (pathname === '/api/system/factory-reset/preview' && req.method === 'POST') {
      if (!hasPermission(session, 'manage_users') || !hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'إعادة ضبط المصنع تتطلب صلاحيات إدارة المستخدمين والنسخ الاحتياطي.', code: 'FORBIDDEN' })
      }
      const body = await parseJsonBody(req)
      return sendJson(res, 200, previewFactoryReset(body.selection))
    }

    if (pathname === '/api/system/factory-reset' && req.method === 'POST') {
      if (!hasPermission(session, 'manage_users') || !hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'إعادة ضبط المصنع تتطلب صلاحيات إدارة المستخدمين والنسخ الاحتياطي.', code: 'FORBIDDEN' })
      }
      const body = await parseJsonBody(req)
      if (body.confirmation !== 'إعادة ضبط المصنع') {
        return sendJson(res, 400, { error: 'اكتب عبارة التأكيد «إعادة ضبط المصنع» كما هي.' })
      }
      const currentUser = (getStore().users || []).find(item => String(item.id) === String(session.userId))
      if (!currentUser || !verifyPassword(body.password, currentUser.passwordHash, currentUser.salt, currentUser.iterations)) {
        return sendJson(res, 403, { error: 'كلمة المرور غير صحيحة؛ لم يتم حذف أي بيانات.' })
      }
      const result = await executeFactoryReset(body.selection, session, body.expectedRevision)
      clearInMemorySessions()
      result.store = sanitizeStoreForClient(result.store)
      return sendJson(res, 200, result)
    }

    // ----------------------------------------------------
    // Central Store (GET / POST)
    // ----------------------------------------------------
    if (pathname === '/api/store') {
      if (req.method === 'GET') {
        if (!hasPermission(session, 'read')) {
          return sendJson(res, 403, { error: 'غير مصرح لك باستعراض بيانات النظام.', code: 'FORBIDDEN' })
        }
        const store = getStore()
        // Sanitize: do not return password hashes to the client
        const safeStore = sanitizeStoreForClient(store)
        res.setHeader('ETag', `"rev-${store.revision || 1}"`)
        return sendJson(res, 200, safeStore)
      }

      if (req.method === 'POST') {
        if (!hasPermission(session, 'read')) {
          return sendJson(res, 403, { error: 'غير مصرح لك بقراءة بيانات النظام أو حفظها.', code: 'FORBIDDEN' })
        }
        const body = await parseJsonBody(req)
        const currentDb = getStore()
        let nextStore = body.store
        const auditMeta = body.auditMeta || null
        const isPatch = Boolean(body.patch)

        if (isPatch) {
          nextStore = applyStorePatch(currentDb, body.patch)
        }

        if (!nextStore || typeof nextStore !== 'object') {
          return sendJson(res, 400, { error: 'حزمة البيانات غير صالحة.' })
        }

        // Sensitive credentials stay server-owned. Restore persisted hashes before
        // diff authorization so sanitized client snapshots do not look like edits.
        if (Array.isArray(nextStore.users)) {
          const currentUsersById = new Map((currentDb.users || []).map(user => [user.id, user]))
          nextStore.users = nextStore.users.map(user => {
            const { password, token, sessionToken, ...safeUser } = user
            const existing = currentUsersById.get(user.id)
            if (existing) {
              return {
                ...safeUser,
                passwordHash: existing.passwordHash,
                salt: existing.salt,
                iterations: existing.iterations
              }
            }
            delete safeUser.passwordHash
            delete safeUser.salt
            delete safeUser.iterations
            return safeUser
          })
        }

        // Authorize from actual changed records and fields, never from client audit labels.
        const authorization = authorizeStoreChanges(currentDb, nextStore, session)
        if (!authorization.allowed) {
          const requiredPermission = authorization.requiredPermission || 'read'
          appendAuditLog({
            userId: session.userId,
            username: session.username,
            userRole: session.roleId,
            action: 'unauthorized_store_edit',
            entity: 'store',
            reason: `محاولة تعديل غير مصرح بها (تتطلب صلاحية: ${PERMISSIONS[requiredPermission]?.label || requiredPermission}).`,
            outcome: 'failure'
          })
          return sendJson(res, 403, {
            error: `غير مصرح لك بتنفيذ التعديل المطلوب (تتطلب صلاحية: ${PERMISSIONS[requiredPermission]?.label || requiredPermission}).`,
            code: 'FORBIDDEN',
            requiredPermission
          })
        }
        const nextUsersById = new Map((nextStore.users || []).map(user => [user.id, user]))
        const usersToRevoke = new Set()
        for (const existingUser of currentDb.users || []) {
          const nextUser = nextUsersById.get(existingUser.id)
          if (!nextUser || existingUser.active !== nextUser.active || existingUser.roleId !== nextUser.roleId ||
              existingUser.passwordHash !== nextUser.passwordHash || existingUser.salt !== nextUser.salt) {
            usersToRevoke.add(existingUser.id)
          }
        }

        const auditDiff = Object.fromEntries(Object.entries(authorization.changed)
          .filter(([, changes]) => changes.length > 0)
          .map(([collection, changes]) => [collection, changes.map(change => ({
            id: change.id,
            fields: change.fields,
            operation: !change.before ? 'create' : !change.after ? 'delete' : 'update'
          }))]))
        if (JSON.stringify(currentDb.settings ?? null) !== JSON.stringify(nextStore.settings ?? null)) {
          auditDiff.settings = [{ operation: 'update' }]
        }
        const changedCollections = Object.keys(auditDiff)
        const changedRecordCount = Object.values(auditDiff).reduce((sum, changes) => sum + changes.length, 0)

        if (changedRecordCount === 0) {
          const safeCurrent = sanitizeStoreForClient(currentDb)
          res.setHeader('ETag', `"rev-${currentDb.revision || 1}"`)
          return sendJson(res, 200, { success: true, store: safeCurrent, revision: currentDb.revision || 1, unchanged: true })
        }

        const meta = {
          userId: session.userId,
          username: session.name || session.username,
          userRole: session.roleId,
          action: 'update_store',
          entity: changedCollections.join(',') || 'store',
          reason: 'تحديث بيانات النظام من واجهة التطبيق.',
          details: `المجموعات المعدلة: ${changedCollections.join(', ') || 'لا يوجد'}؛ عدد السجلات: ${changedRecordCount}.`,
          diff: auditDiff,
          outcome: 'success'
        }

        // Concurrency OCC: Extract base revision from payload or ETag header (If-Match)
        const ifMatch = req.headers['if-match']
        let baseRevision = body.baseRevision !== undefined && body.baseRevision !== null ? Number(body.baseRevision) : null
        if (baseRevision === null && ifMatch) {
          const match = String(ifMatch).replace(/"/g, '').match(/rev-(\d+)/)
          if (match) {
            baseRevision = Number(match[1])
          }
        }
        if (baseRevision === null && nextStore.revision !== undefined && nextStore.revision !== null) {
          baseRevision = Number(nextStore.revision)
        }

        try {
          const saved = await saveStoreAtomic(nextStore, meta, baseRevision, isPatch ? body.patch : null)
          for (const userId of usersToRevoke) clearUserSessions(userId)
          res.setHeader('ETag', `"rev-${saved.revision || 1}"`)

          const prefer = req.headers['prefer'] || ''
          if (prefer.includes('return=minimal')) {
            return sendJson(res, 200, {
              success: true,
              revision: saved.revision || 1
            })
          }

          const safeSaved = sanitizeStoreForClient(saved)

          return sendJson(res, 200, { success: true, store: safeSaved, revision: saved.revision || 1 })
        } catch (saveErr) {
          if (saveErr.code === 'STALE_REVISION_CONFLICT') {
            appendAuditLog({
              userId: session.userId,
              username: session.name || session.username,
              userRole: session.roleId,
              action: 'stale_revision_rejected',
              entity: auditMeta?.entity || 'store',
              entityId: String(baseRevision),
              reason: saveErr.message,
              outcome: 'conflict'
            })
            return sendJson(res, 409, {
              error: saveErr.message,
              code: 'STALE_REVISION_CONFLICT',
              currentRevision: saveErr.currentRevision,
              baseRevision: saveErr.baseRevision
            })
          }
          throw saveErr
        }
      }
    }

    // ----------------------------------------------------
    // Audit Logs
    // ----------------------------------------------------
    if (pathname === '/api/audit-logs' && req.method === 'GET') {
      if (!hasPermission(session, 'view_audit')) {
        return sendJson(res, 403, { error: 'غير مصرح لك باستعراض سجل التدقيق.', code: 'FORBIDDEN' })
      }
      const result = queryAuditLogs(parsedUrl.query)
      return sendJson(res, 200, result)
    }

    // ----------------------------------------------------
    // Migration: Preview
    // ----------------------------------------------------
    if (pathname === '/api/migration/preview' && req.method === 'POST') {
      if (!hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'غير مصرح لك بإجراء معاينة الترحيل.', code: 'FORBIDDEN' })
      }
      const body = await parseJsonBody(req)
      const preview = previewMigration(body.clientStore)
      return sendJson(res, 200, preview)
    }

    // ----------------------------------------------------
    // Migration: Commit
    // ----------------------------------------------------
    if (pathname === '/api/migration/commit' && req.method === 'POST') {
      if (!hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'غير مصرح لك باعتماد ترحيل البيانات.', code: 'FORBIDDEN' })
      }
      const body = await parseJsonBody(req)
      const result = await commitMigration(body.clientStore, body.conflictResolutions || {}, session)
      return sendJson(res, 200, result)
    }

    // ----------------------------------------------------
    // JSON-to-SQLite Migration: Preview & Commit
    // ----------------------------------------------------
    if (pathname === '/api/migration/json-to-sqlite/preview' && (req.method === 'GET' || req.method === 'POST')) {
      if (!hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'غير مصرح لك بإجراء معاينة الترحيل.', code: 'FORBIDDEN' })
      }
      const preview = previewJsonMigration()
      return sendJson(res, 200, preview)
    }

    if (pathname === '/api/migration/json-to-sqlite/commit' && req.method === 'POST') {
      if (!hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'غير مصرح لك باعتماد ترحيل البيانات.', code: 'FORBIDDEN' })
      }
      const body = await parseJsonBody(req)
      const result = await commitJsonMigration(body.conflictResolutions || {}, session)
      return sendJson(res, 200, result)
    }

    // ----------------------------------------------------
    // Database Backup: Export
    // ----------------------------------------------------
    if (pathname === '/api/backup/export' && req.method === 'GET') {
      if (!hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'غير مصرح لك بتصدير النسخ الاحتياطية.', code: 'FORBIDDEN' })
      }
      const backup = exportDatabaseBackup(session)
      return sendJson(res, 200, backup)
    }

    // ----------------------------------------------------
    // Database Backup: Restore
    // ----------------------------------------------------
    if (pathname === '/api/backup/restore' && req.method === 'POST') {
      if (!hasPermission(session, 'backup_restore')) {
        return sendJson(res, 403, { error: 'غير مصرح لك باسترجاع النسخ الاحتياطية.', code: 'FORBIDDEN' })
      }
      const body = await parseJsonBody(req)
      const result = await restoreDatabaseBackup(body.backup, session)
      return sendJson(res, 200, result)
    }

    // ----------------------------------------------------
    // Users Management
    // ----------------------------------------------------
    if (pathname === '/api/users') {
      if (!hasPermission(session, 'manage_users')) {
        return sendJson(res, 403, { error: 'غير مصرح لك بإدارة المستخدمين.', code: 'FORBIDDEN' })
      }

      if (req.method === 'GET') {
        const store = getStore()
        const users = (store.users || []).map(u => {
          const { passwordHash, salt, iterations, ...rest } = u
          return rest
        })
        return sendJson(res, 200, { users })
      }

      if (req.method === 'POST') {
        const body = await parseJsonBody(req)
        const { user: userInput, password } = body
        if (!userInput || !userInput.username || !userInput.name) {
          return sendJson(res, 400, { error: 'اسم المستخدم والاسم الكامل مطلوبان.' })
        }

        const store = getStore()
        const users = [...(store.users || [])]
        const cleanUser = String(userInput.username).trim().toLowerCase()

        let existingIdx = users.findIndex(u => u.id === userInput.id)
        if (existingIdx === -1) {
          existingIdx = users.findIndex(u => (u.username || '').toLowerCase() === cleanUser)
        }

        let userRecord
        const previousUserRecord = existingIdx >= 0 ? users[existingIdx] : null
        if (existingIdx >= 0) {
          // Update existing
          userRecord = { ...users[existingIdx], ...userInput, username: cleanUser }
          if (password) {
            if (password.length < 8) {
              return sendJson(res, 400, { error: 'كلمة المرور يجب ألا تقل عن 8 خانات.' })
            }
            const { hash, salt, iterations } = hashPassword(password)
            userRecord.passwordHash = hash
            userRecord.salt = salt
            userRecord.iterations = iterations
          }
          users[existingIdx] = userRecord
        } else {
          // Create new user
          if (!password || password.length < 8) {
            return sendJson(res, 400, { error: 'كلمة المرور يجب ألا تقل عن 8 خانات للمستخدم الجديد.' })
          }
          const { hash, salt, iterations } = hashPassword(password)
          userRecord = {
            id: userInput.id || 'usr-' + Date.now(),
            username: cleanUser,
            name: userInput.name.trim(),
            title: userInput.title || '',
            roleId: userInput.roleId || 'role-warehouse',
            phone: userInput.phone || '',
            email: userInput.email || '',
            active: userInput.active !== false,
            passwordHash: hash,
            salt,
            iterations,
            createdAt: new Date().toISOString()
          }
          users.push(userRecord)
        }

        await saveStoreAtomic({ ...store, users }, {
          userId: session.userId,
          username: session.username,
          userRole: session.roleId,
          action: existingIdx >= 0 ? 'user_update' : 'user_create',
          entity: 'users',
          entityId: userRecord.id,
          reason: existingIdx >= 0 ? `تحديث بيانات المستخدم [${userRecord.username}]` : `إنشاء مستخدم جديد [${userRecord.username}]`,
          outcome: 'success'
        })

        if (previousUserRecord && (password || previousUserRecord.active !== userRecord.active || previousUserRecord.roleId !== userRecord.roleId)) {
          clearUserSessions(userRecord.id)
        }

        const { passwordHash, salt, iterations, ...safeUser } = userRecord
        return sendJson(res, 200, { success: true, user: safeUser })
      }
    }

    // ----------------------------------------------------
    // Roles Management
    // ----------------------------------------------------
    if (pathname === '/api/roles') {
      if (req.method === 'GET') {
        const store = getStore()
        return sendJson(res, 200, {
          roles: store.roles || DEFAULT_ROLES,
          allPermissions: PERMISSIONS
        })
      }

      if (req.method === 'POST') {
        if (!hasPermission(session, 'manage_users')) {
          return sendJson(res, 403, { error: 'غير مصرح لك بتعديل أدوار وصلاحيات النظام.', code: 'FORBIDDEN' })
        }
        const body = await parseJsonBody(req)
        const { role } = body
        if (!role || !role.id || !role.name) {
          return sendJson(res, 400, { error: 'معرّف الدور واسمه مطلوبان.' })
        }

        const store = getStore()
        const roles = [...(store.roles || [])]
        const idx = roles.findIndex(r => r.id === role.id)
        if (idx >= 0) {
          roles[idx] = { ...roles[idx], ...role }
        } else {
          roles.push(role)
        }

        await saveStoreAtomic({ ...store, roles }, {
          userId: session.userId,
          username: session.username,
          userRole: session.roleId,
          action: idx >= 0 ? 'role_update' : 'role_create',
          entity: 'roles',
          entityId: role.id,
          reason: `تعديل صلاحيات الدور [${role.name}]`,
          outcome: 'success'
        })

        return sendJson(res, 200, { success: true, role })
      }
    }

    // ----------------------------------------------------
    // Sync Operations (Offline / Online Batch Sync)
    // ----------------------------------------------------
    if (pathname === '/api/sync/operations' && req.method === 'POST') {
      const session = getSessionFromReq(req)
      if (!session) {
        return sendJson(res, 401, {
          error: 'جلسة المستخدم غير صالحة أو منتهية الصلاحية. يرجى تسجيل الدخول أولاً لإجراء المزامنة.',
          code: 'UNAUTHORIZED'
        })
      }
      if (!hasPermission(session, 'read')) {
        return sendJson(res, 403, { error: 'غير مصرح لك بقراءة بيانات النظام لإجراء المزامنة.', code: 'FORBIDDEN' })
      }

      // Re-verify user existence and active status on the central server
      const store = getStore()
      const curUser = (store.users || []).find(u => u.id === session.userId || u.username === session.username)
      if (!curUser || curUser.active === false) {
        return sendJson(res, 403, {
          error: 'تم تعطيل هذا الحساب أو حذفه على الخادم المركزي. تم رفض المزامنة.',
          code: 'USER_DEACTIVATED'
        })
      }

      const body = await parseJsonBody(req)
      const { operations, auditEntries, deviceId } = body

      if (!Array.isArray(operations) || operations.length > 500) {
        return sendJson(res, 400, { error: 'قائمة العمليات المرسلة غير صالحة.' })
      }

      // The authenticated session is authoritative. Never accept actor identity from the offline client.
      const trustedOperations = operations.map(operation => ({
        ...operation,
        userId: session.userId,
        username: session.username,
        userRole: session.roleId
      }))
      if (auditEntries !== undefined && (!Array.isArray(auditEntries) || auditEntries.length > 500)) {
        return sendJson(res, 400, { error: 'قائمة سجلات التدقيق المرسلة غير صالحة.' })
      }

      const trustedAuditEntries = Array.isArray(auditEntries)
        ? auditEntries.map(entry => ({
            id: undefined,
            timestamp: new Date().toISOString(),
            userId: session.userId,
            username: session.username,
            userRole: session.roleId,
            action: 'offline_client_note',
            entity: 'offline_client_note',
            entityId: String(entry?.entityId || '').slice(0, 120),
            reason: `ملاحظة واردة من الجهاز: ${String(entry?.reason || '').slice(0, 1500)}`,
            details: JSON.stringify({
              reportedAction: String(entry?.action || '').slice(0, 120),
              reportedEntity: String(entry?.entity || '').slice(0, 120),
              reportedOutcome: String(entry?.outcome || '').slice(0, 40),
              deviceId: String(deviceId || 'unknown-device').slice(0, 120)
            }),
            outcome: 'success'
          }))
        : []

      const syncResult = await processBatchOperations(trustedOperations, trustedAuditEntries, deviceId || 'unknown-device', session)
      syncResult.latestStore = sanitizeStoreForClient(syncResult.latestStore)
      return sendJson(res, 200, syncResult)
    }

    // ----------------------------------------------------
    // Sync Conflicts Management
    // ----------------------------------------------------
    if (pathname === '/api/sync/conflicts' && req.method === 'GET') {
      const session = getSessionFromReq(req)
      if (!session) {
        return sendJson(res, 401, { error: 'يجب تسجيل الدخول لاستعراض التعارضات.', code: 'UNAUTHORIZED' })
      }
      if (![
        'view_audit', 'inventory_adjust', 'dispatch', 'production',
        'quality_qc', 'raw_receiving', 'edit_master'
      ].some(permission => hasPermission(session, permission))) {
        return sendJson(res, 403, { error: 'غير مصرح لك باستعراض تعارضات المزامنة.', code: 'FORBIDDEN' })
      }

      const status = parsedUrl.query?.status || 'needs_review'
      const conflicts = querySyncConflicts(status)
      return sendJson(res, 200, { success: true, conflicts })
    }

    if (pathname === '/api/sync/conflicts/resolve' && req.method === 'POST') {
      const session = getSessionFromReq(req)
      if (!session) {
        return sendJson(res, 401, { error: 'يجب تسجيل الدخول لتسوية التعارضات.', code: 'UNAUTHORIZED' })
      }

      const body = await parseJsonBody(req)
      const { conflictId, action, notes, adjustedQuantity, opId } = body
      const canResolve = action === 'adjust_quantity'
        ? hasPermission(session, 'inventory_adjust') || hasPermission(session, 'dispatch')
        : action === 'override_approved'
          ? ['raw_receiving', 'quality_qc', 'production', 'dispatch', 'inventory_adjust', 'edit_master']
              .some(permission => hasPermission(session, permission))
          : action === 'discard_operation'
            ? ['view_audit', 'raw_receiving', 'quality_qc', 'production', 'dispatch', 'inventory_adjust', 'edit_master']
                .some(permission => hasPermission(session, permission))
            : false
      if (!canResolve) {
        return sendJson(res, 403, { error: 'غير مصرح لك بتسوية تعارضات المخزون والتزامن.', code: 'FORBIDDEN' })
      }

      if (!conflictId || !action) {
        return sendJson(res, 400, { error: 'معرف التعارض ونوع الإجراء مطلوبان.' })
      }

      try {
        const result = await resolveSyncConflict(conflictId, { action, notes, adjustedQuantity, opId }, session)
        return sendJson(res, 200, result)
      } catch (err) {
        return sendJson(res, 400, { error: err.message })
      }
    }

    // Unmatched API endpoint
    return sendJson(res, 404, { error: 'نقطة النهاية المطلوبة غير موجودة في واجهة الخادم.', path: pathname })

  } catch (err) {
    console.error('API Error:', err)
    const statusCode = [400, 409, 413].includes(err.statusCode) ? err.statusCode : 500
    return sendJson(res, statusCode, {
      error: [400, 409, 413].includes(statusCode) ? err.message : 'خطأ داخلي في معالجة طلب الخادم.',
      ...(err.code ? { code: err.code } : {})
    })
  }
}

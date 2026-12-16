import crypto from 'node:crypto'

/**
 * Authentication & Role-Based Access Control (RBAC) Module
 * - Passwords securely hashed using PBKDF2 with SHA-512 and unique salt per user
 * - Session tokens generated with cryptographically secure random bytes
 * - Permission checking enforced server-side
 * - Safe bootstrap mechanism for initial admin user without hardcoded passwords
 */

export const PERMISSIONS = {
  read: { id: 'read', label: 'عرض واستعلام عام' },
  raw_receiving: { id: 'raw_receiving', label: 'استلام وفحص الخامات' },
  quality_qc: { id: 'quality_qc', label: 'قرارات الجودة والحجر الصحي' },
  production: { id: 'production', label: 'أوامر وتشغيل ومراحل التصنيع' },
  dispatch: { id: 'dispatch', label: 'أذونات الصرف والتوزيع والمرتجعات' },
  inventory_adjust: { id: 'inventory_adjust', label: 'تسوية الأرصدة وإعدام الهالك' },
  edit_master: { id: 'edit_master', label: 'تعديل البيانات الأساسية والمنتجات' },
  manage_users: { id: 'manage_users', label: 'إدارة المستخدمين والأدوار والصلاحيات' },
  backup_restore: { id: 'backup_restore', label: 'النسخ الاحتياطي والاسترجاع والترحيل' },
  view_audit: { id: 'view_audit', label: 'الاطلاع على سجل التدقيق والرقابة' }
}

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS)

export const DEFAULT_ROLES = [
  {
    id: 'role-admin',
    name: 'مدير النظام',
    description: 'صلاحيات كاملة لإدارة المصنع والمستخدمين والنسخ الاحتياطي',
    permissions: ALL_PERMISSION_KEYS,
    active: true,
    isSystem: true
  },
  {
    id: 'role-quality',
    name: 'مسؤول الجودة',
    description: 'فحص واعتماد الخامات، حجر المرتجعات، وتصحيح قرارات الجودة',
    permissions: ['read', 'quality_qc', 'view_audit'],
    active: true,
    isSystem: true
  },
  {
    id: 'role-warehouse',
    name: 'أمين المخزن',
    description: 'استلام الخامات، صرف التوزيع، وتسوية الأرصدة الفعلية',
    permissions: ['read', 'raw_receiving', 'dispatch', 'inventory_adjust'],
    active: true,
    isSystem: true
  },
  {
    id: 'role-production',
    name: 'مشرف الإنتاج',
    description: 'إنشاء ومتابعة وتوثيق مراحل أوامر التصنيع',
    permissions: ['read', 'production'],
    active: true,
    isSystem: true
  },
  {
    id: 'role-sales',
    name: 'مسؤول التوزيع والمبيعات',
    description: 'إنشاء أذونات الصرف ومتابعة أسطول التوزيع والمرتجعات',
    permissions: ['read', 'dispatch'],
    active: true,
    isSystem: true
  },
  {
    id: 'role-auditor',
    name: 'مراقب عام وتدقيق',
    description: 'صلاحية قراءة شاملة مع فحص سجل التدقيق وأشجار التتبع',
    permissions: ['read', 'view_audit'],
    active: true,
    isSystem: true
  }
]

const PBKDF2_ITERATIONS = 100000
const KEY_LEN = 64
const DIGEST = 'sha512'

/**
 * Hash password with PBKDF2 and random salt
 */
export function hashPassword(password, salt = null, iterations = PBKDF2_ITERATIONS) {
  if (!password || typeof password !== 'string') {
    throw new Error('كلمة المرور يجب أن تكون نصاً غير فارغ')
  }
  const s = salt || crypto.randomBytes(24).toString('hex')
  const hash = crypto.pbkdf2Sync(password, s, iterations, KEY_LEN, DIGEST).toString('hex')
  return { hash, salt: s, iterations }
}

/**
 * Verify password against stored hash using timing-safe comparison
 */
export function verifyPassword(password, storedHash, salt, iterations = PBKDF2_ITERATIONS) {
  if (!password || !storedHash || !salt) return false
  try {
    const computed = crypto.pbkdf2Sync(password, salt, iterations, KEY_LEN, DIGEST).toString('hex')
    const bufA = Buffer.from(computed, 'hex')
    const bufB = Buffer.from(storedHash, 'hex')
    if (bufA.length !== bufB.length) return false
    return crypto.timingSafeEqual(bufA, bufB)
  } catch {
    return false
  }
}

import {
  saveSessionToDb,
  findSessionInDb,
  deleteSessionFromDb,
  deleteUserSessionsFromDb,
  hasBootstrapCompleted,
  markBootstrapCompleted
} from './db.js'

// In-memory active session cache for instant lookup
const activeSessions = new Map()
const SESSION_TTL_MS = 12 * 60 * 60 * 1000 // 12 hours sliding session

export function createSession(user, role) {
  const token = crypto.randomBytes(32).toString('hex')
  const now = Date.now()
  const permissions = Array.isArray(role?.permissions) ? role.permissions : []

  const session = {
    token,
    userId: user.id,
    username: user.username,
    name: user.name,
    roleId: role?.id || user.roleId,
    roleName: role?.name || 'مستخدم',
    permissions,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + SESSION_TTL_MS
  }

  // Persist to SQLite with hashed token (SHA-256)
  try {
    saveSessionToDb(session)
  } catch (err) {
    console.error('Session DB save fallback to memory:', err)
    activeSessions.set(token, session)
  }

  return session
}

export function verifySession(token) {
  if (!token) return null

  // 1. Check persistent SQLite session with hashed token
  try {
    const session = findSessionInDb(token)
    if (session) return session
  } catch (err) {
    // Fall through to memory cache if DB is busy
  }

  // 2. Memory cache fallback
  const session = activeSessions.get(token)
  if (!session) return null

  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token)
    return null
  }

  // Sliding expiration window: extend expiration on activity
  session.expiresAt = Date.now() + SESSION_TTL_MS
  return session
}

export function revokeSession(token) {
  if (!token) return false
  try {
    deleteSessionFromDb(token)
  } catch {}
  activeSessions.delete(token)
  return true
}

export function clearUserSessions(userId) {
  for (const [token, s] of activeSessions.entries()) {
    if (s.userId === userId) {
      activeSessions.delete(token)
    }
  }
  try {
    deleteUserSessionsFromDb(userId)
  } catch {}
}

export function clearInMemorySessions() {
  activeSessions.clear()
}

/**
 * Check if the user has the required permission
 */
export function hasPermission(session, requiredPermission) {
  if (!session) return false
  if (!requiredPermission) return true
  const perms = Array.isArray(session.permissions) ? session.permissions : []
  // Admin with 'manage_users' or '*' has full access
  if (session.roleId === 'role-admin' || perms.includes('*')) return true
  return perms.includes(requiredPermission)
}

/**
 * Check whether the one-time initial administrator setup is still available
 */
export function isBootstrapNeeded(store) {
  const users = Array.isArray(store?.users) ? store.users : []
  if (users.length > 0) {
    if (!hasBootstrapCompleted()) markBootstrapCompleted()
    return false
  }
  // Keep one-time setup closed even if every user is later deleted.
  return !hasBootstrapCompleted()
}

/**
 * Execute bootstrap to initialize first admin user
 */
export function bootstrapInitialAdmin(store, { username, password, name }) {
  if (!isBootstrapNeeded(store)) {
    return { success: false, error: 'النظام تم تهيئته بالفعل ومستخدم الإدارة مسجل.' }
  }

  const cleanUser = String(username || '').trim().toLowerCase()
  const cleanName = String(name || '').trim()

  if (!cleanUser || cleanUser.length < 3) {
    return { success: false, error: 'اسم المستخدم للدخول يجب ألا يقل عن 3 أحرف.' }
  }
  if (!cleanName) {
    return { success: false, error: 'اسم العرض للمسؤول إلزامي.' }
  }
  if (!password || String(password).length < 8) {
    return { success: false, error: 'كلمة المرور يجب ألا تقل عن 8 خانات لحماية النظام.' }
  }

  const { hash, salt, iterations } = hashPassword(password)

  // Ensure default roles exist in store
  const existingRoles = Array.isArray(store.roles) ? store.roles : []
  const roleMap = new Map(existingRoles.map(r => [r.id, r]))
  for (const defRole of DEFAULT_ROLES) {
    if (!roleMap.has(defRole.id)) {
      roleMap.set(defRole.id, { ...defRole })
    }
  }
  const updatedRoles = [...roleMap.values()]

  const adminUser = {
    id: 'usr-admin-initial',
    username: cleanUser,
    name: cleanName,
    title: 'مدير عام النظام',
    roleId: 'role-admin',
    active: true,
    passwordHash: hash,
    salt,
    iterations,
    createdAt: new Date().toISOString()
  }

  const updatedUsers = [adminUser, ...(store.users || []).filter(u => u.id !== 'usr-admin-initial')]

  const nextStore = {
    ...store,
    roles: updatedRoles,
    users: updatedUsers
  }

  return {
    success: true,
    store: nextStore,
    adminUser: {
      id: adminUser.id,
      username: adminUser.username,
      name: adminUser.name,
      roleId: adminUser.roleId
    }
  }
}

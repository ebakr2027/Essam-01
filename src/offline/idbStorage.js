import { openDB } from 'idb'

const DB_NAME = 'meat_factory_offline_db'
const DB_VERSION = 1
const DEVICE_ID_KEY = 'meat_factory_device_id'
const OFFLINE_SESSION_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours offline session grace period

let dbPromise = null

/**
 * Initialize or get IndexedDB database instance
 */
export async function getOfflineDb() {
  if (dbPromise) return dbPromise

  dbPromise = openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      // 1. Metadata and full store snapshots
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta')
      }

      // 2. Granular operations outbox
      if (!db.objectStoreNames.contains('operations')) {
        const opsStore = db.createObjectStore('operations', { keyPath: 'opId' })
        opsStore.createIndex('by_status', 'status')
        opsStore.createIndex('by_timestamp', 'timestamp')
      }

      // 3. Operational sync conflicts log (requiring human review)
      if (!db.objectStoreNames.contains('conflicts')) {
        const confStore = db.createObjectStore('conflicts', { keyPath: 'conflictId' })
        confStore.createIndex('by_status', 'resolutionStatus')
        confStore.createIndex('by_opId', 'opId')
        confStore.createIndex('by_timestamp', 'timestamp')
      }

      // 4. Offline audit trail (to be uploaded on reconnection)
      if (!db.objectStoreNames.contains('offline_audit')) {
        const auditStore = db.createObjectStore('offline_audit', { keyPath: 'id' })
        auditStore.createIndex('by_status', 'status')
        auditStore.createIndex('by_timestamp', 'timestamp')
      }
    }
  })

  return dbPromise
}

/**
 * Get or generate persistent unique Device ID for this client
 */
export async function getDeviceId() {
  const db = await getOfflineDb()
  let deviceId = await db.get('meta', 'deviceId')

  if (!deviceId) {
    // Also check localStorage for backwards compatibility
    if (typeof localStorage !== 'undefined') {
      deviceId = localStorage.getItem(DEVICE_ID_KEY)
    }
    if (!deviceId) {
      const randomBytes = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 'dev-' + Math.random().toString(36).substring(2, 12) + Date.now().toString(36)
      deviceId = 'dev-' + randomBytes
    }
    await db.put('meta', deviceId, 'deviceId')
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(DEVICE_ID_KEY, deviceId) } catch {}
    }
  }

  return deviceId
}

/**
 * Persist the latest clean full store received from Central Server
 */
export async function saveLastSyncedStore(store) {
  if (!store || typeof store !== 'object') return
  const db = await getOfflineDb()
  const now = new Date().toISOString()
  await db.put('meta', {
    ...store,
    syncedAt: now
  }, 'lastSyncedStore')
  await db.put('meta', now, 'lastSyncTimestamp')
}

export async function getLastSyncedStore() {
  const db = await getOfflineDb()
  return (await db.get('meta', 'lastSyncedStore')) || null
}

export async function getLastSyncTimestamp() {
  const db = await getOfflineDb()
  return (await db.get('meta', 'lastSyncTimestamp')) || null
}

/**
 * Persist the current optimistic local store (includes applied offline operations)
 */
export async function saveLocalStore(store) {
  if (!store || typeof store !== 'object') return
  const db = await getOfflineDb()
  await db.put('meta', {
    ...store,
    localUpdatedAt: new Date().toISOString()
  }, 'currentLocalStore')
}

export async function getLocalStore() {
  const db = await getOfflineDb()
  return (await db.get('meta', 'currentLocalStore')) || null
}

/**
 * Enqueue an operation into the local persistent outbox queue
 */
export async function enqueueOperation({
  opId = null,
  userId = 'unknown',
  username = 'مستخدم محلي',
  userRole = '',
  baseRevision = 1,
  type = 'entity_mutation',
  entity = 'general',
  action = 'update',
  recordId = '',
  payload = {},
  diff = null,
  description = ''
}) {
  const db = await getOfflineDb()
  const deviceId = await getDeviceId()
  const uniqueOpId = opId || ('op-' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Date.now()))
  const timestamp = new Date().toISOString()

  const opRecord = {
    opId: uniqueOpId,
    deviceId,
    userId,
    username,
    userRole,
    baseRevision: Number(baseRevision) || 1,
    type,
    entity,
    action,
    recordId: String(recordId || ''),
    payload: JSON.parse(JSON.stringify(payload || {})),
    diff: diff ? JSON.parse(JSON.stringify(diff)) : null,
    description: description || `عملية ${action} على ${entity} (${recordId})`,
    status: 'pending', // 'pending' | 'syncing' | 'synced' | 'conflict'
    timestamp,
    syncAttempts: 0,
    lastSyncAttempt: null,
    syncError: null
  }

  await db.put('operations', opRecord)
  return opRecord
}

/**
 * Retrieve pending operations that are awaiting sync to the central server
 */
export async function getPendingOperations() {
  const db = await getOfflineDb()
  const tx = db.transaction('operations', 'readonly')
  const index = tx.store.index('by_status')
  const pending = await index.getAll('pending')
  // Sort oldest first (FIFO)
  return pending.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
}

/**
 * Retrieve all local operations (with optional limit)
 */
export async function getAllOperations(limit = 100) {
  const db = await getOfflineDb()
  const all = await db.getAll('operations')
  return all
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, limit)
}

/**
 * Mark operations as syncing (lock during API dispatch)
 */
export async function markOperationsSyncing(opIds) {
  if (!Array.isArray(opIds) || opIds.length === 0) return
  const db = await getOfflineDb()
  const tx = db.transaction('operations', 'readwrite')
  const now = new Date().toISOString()

  for (const opId of opIds) {
    const op = await tx.store.get(opId)
    if (op && op.status === 'pending') {
      op.status = 'syncing'
      op.syncAttempts = (op.syncAttempts || 0) + 1
      op.lastSyncAttempt = now
      await tx.store.put(op)
    }
  }
  await tx.done
}

/**
 * Mark operations as successfully synced to the central server
 */
export async function markOperationsSynced(opResults) {
  if (!Array.isArray(opResults) || opResults.length === 0) return
  const db = await getOfflineDb()
  const tx = db.transaction('operations', 'readwrite')
  const now = new Date().toISOString()

  for (const res of opResults) {
    const op = await tx.store.get(res.opId)
    if (op) {
      if (res.status === 'synced') {
        op.status = 'synced'
        op.syncedAt = now
        op.syncError = null
        await tx.store.put(op)
      } else if (res.status === 'conflict') {
        op.status = 'conflict'
        op.syncError = res.reason || 'تعارض في بيانات المخزون أو العمليات المركزية'
        await tx.store.put(op)
      } else if (res.status === 'error') {
        op.status = 'pending' // Re-queue for next sync attempt
        op.syncError = res.error || 'فشلت المزامنة'
        await tx.store.put(op)
      }
    }
  }
  await tx.done
}

/**
 * Reset syncing operations back to pending if network failed midway
 */
export async function resetSyncingOperations(errorMsg = 'انقطع الاتصال أثناء المزامنة') {
  const db = await getOfflineDb()
  const tx = db.transaction('operations', 'readwrite')
  const all = await tx.store.getAll()
  for (const op of all) {
    if (op.status === 'syncing') {
      op.status = 'pending'
      op.syncError = errorMsg
      await tx.store.put(op)
    }
  }
  await tx.done
}

/**
 * Record a conflict in the local conflicts store
 */
export async function recordConflict({
  opId,
  entity,
  recordId,
  localOperation,
  serverState,
  reason
}) {
  const db = await getOfflineDb()
  const conflictId = 'conf-' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Date.now())

  const conflictRecord = {
    conflictId,
    opId,
    entity,
    recordId,
    localOperation: JSON.parse(JSON.stringify(localOperation || {})),
    serverState: serverState ? JSON.parse(JSON.stringify(serverState)) : null,
    reason: reason || 'تعارض في رصيد المخزون أو حالة التشغيلة',
    resolutionStatus: 'needs_review', // 'needs_review' | 'resolved'
    timestamp: new Date().toISOString(),
    resolvedBy: null,
    resolvedAt: null,
    resolutionAction: null,
    resolutionNotes: null
  }

  await db.put('conflicts', conflictRecord)
  return conflictRecord
}

/**
 * Retrieve unresolved conflicts needing review
 */
export async function getConflicts(status = 'needs_review') {
  const db = await getOfflineDb()
  const tx = db.transaction('conflicts', 'readonly')
  const index = tx.store.index('by_status')
  const conflicts = await index.getAll(status)
  return conflicts.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
}

/**
 * Mark a conflict as resolved with documented decision
 */
export async function resolveConflictLocal(conflictId, { action, notes, user, opId = null }) {
  const db = await getOfflineDb()
  let conflict = await db.get('conflicts', conflictId)
  if (!conflict && opId) {
    conflict = await db.transaction('conflicts', 'readonly').store.index('by_opId').get(opId)
  }
  if (!conflict) return null

  conflict.resolutionStatus = 'resolved'
  conflict.resolutionAction = action // 'adjust_quantity' | 'reject_with_reason' | 'override_approved'
  conflict.resolutionNotes = notes || ''
  conflict.resolvedBy = user?.username || 'مدير النظام'
  conflict.resolvedAt = new Date().toISOString()

  await db.put('conflicts', conflict)
  return conflict
}

/**
 * Enqueue an audit log entry while offline
 */
export async function enqueueOfflineAudit(entry) {
  const db = await getOfflineDb()
  const deviceId = await getDeviceId()
  const auditId = entry.id || ('audit-off-' + Math.random().toString(36).substring(2) + Date.now())

  const cleanEntry = {
    ...entry,
    id: auditId,
    deviceId,
    isOffline: true,
    status: 'pending',
    timestamp: entry.timestamp || new Date().toISOString()
  }

  // Sanitize: ensure no cleartext passwords or raw session tokens exist
  delete cleanEntry.password
  delete cleanEntry.token

  await db.put('offline_audit', cleanEntry)
  return cleanEntry
}

export async function getPendingOfflineAudits() {
  const db = await getOfflineDb()
  const tx = db.transaction('offline_audit', 'readonly')
  const index = tx.store.index('by_status')
  return await index.getAll('pending')
}

export async function markAuditsSynced(auditIds) {
  if (!Array.isArray(auditIds) || auditIds.length === 0) return
  const db = await getOfflineDb()
  const tx = db.transaction('offline_audit', 'readwrite')
  for (const id of auditIds) {
    const a = await tx.store.get(id)
    if (a) {
      a.status = 'synced'
      await tx.store.put(a)
    }
  }
  await tx.done
}

/**
 * Offline Authentication & Cached Session Management
 * Stores user profile, roles, and permissions locally with 24h grace period.
 * NEVER stores plain text password!
 */
export async function cacheAuthSession(session) {
  if (!session || !session.userId) return
  const db = await getOfflineDb()
  const now = Date.now()

  const cached = {
    userId: session.userId,
    username: session.username,
    name: session.name || session.username,
    roleId: session.roleId,
    roleName: session.roleName || 'مستخدم',
    permissions: Array.isArray(session.permissions) ? session.permissions : [],
    cachedAt: now,
    offlineExpiresAt: now + OFFLINE_SESSION_TTL_MS
  }

  await db.put('meta', cached, 'cachedAuth')
  return cached
}

export async function getCachedAuth() {
  const db = await getOfflineDb()
  const cached = await db.get('meta', 'cachedAuth')
  if (!cached) return null

  const now = Date.now()
  const isExpired = now > cached.offlineExpiresAt
  const remainingHours = Math.max(0, Math.round((cached.offlineExpiresAt - now) / (1000 * 60 * 60)))

  return {
    ...cached,
    isOffline: true,
    isExpired,
    remainingHours,
    isWarning: remainingHours <= 4
  }
}

export async function clearCachedAuth() {
  const db = await getOfflineDb()
  await db.delete('meta', 'cachedAuth')
}

/**
 * Get summary of offline storage status
 */
export async function getOfflineQueueSummary() {
  const db = await getOfflineDb()
  const ops = await db.getAll('operations')
  const conflicts = await db.getAll('conflicts')
  const lastSync = await db.get('meta', 'lastSyncTimestamp')
  const deviceId = await getDeviceId()
  const cachedAuth = await getCachedAuth()

  const pending = ops.filter(o => o.status === 'pending' || o.status === 'syncing').length
  const synced = ops.filter(o => o.status === 'synced').length
  const conflictCount = conflicts.filter(c => c.resolutionStatus === 'needs_review').length

  return {
    deviceId,
    pending,
    synced,
    conflicts: conflictCount,
    lastSync,
    cachedAuth
  }
}

/**
 * Clear all offline database contents (used for clean testing or device reset)
 */
export async function clearOfflineDb() {
  const db = await getOfflineDb()
  await db.clear('meta')
  await db.clear('operations')
  await db.clear('conflicts')
  await db.clear('offline_audit')
}

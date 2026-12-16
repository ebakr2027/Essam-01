import crypto from 'node:crypto'
import {
  getDbConnection
} from './connection.js'

export function appendAuditLogInternal(db, entry) {
  const cleanEntry = sanitizeAuditEntry(entry)

  db.prepare(`
    INSERT INTO audit_logs (id, timestamp, user_id, username, user_role, action, entity, entity_id, reason, diff, details, outcome)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    cleanEntry.id,
    cleanEntry.timestamp,
    cleanEntry.userId,
    cleanEntry.username,
    cleanEntry.userRole,
    cleanEntry.action,
    cleanEntry.entity,
    cleanEntry.entityId,
    cleanEntry.reason,
    cleanEntry.diff ? JSON.stringify(cleanEntry.diff) : null,
    cleanEntry.details,
    cleanEntry.outcome
  )

  return cleanEntry
}

/**
 * Public function to append an immutable audit log entry
 */

export function appendAuditLog(entry) {
  try {
    const db = getDbConnection()
    return appendAuditLogInternal(db, entry)
  } catch (err) {
    console.error('Audit log write error:', err)
    return null
  }
}

/**
 * Sanitize audit entry to guarantee no passwords, salts, or session tokens are logged
 */

export function sanitizeAuditEntry(entry) {
  const sanitizeObj = obj => {
    if (!obj || typeof obj !== 'object') return obj
    const res = { ...obj }
    delete res.password
    delete res.passwordHash
    delete res.salt
    delete res.token
    delete res.token_hash
    delete res.tokenHash
    return res
  }

  let diff = entry.diff || null
  if (diff && typeof diff === 'object') {
    diff = {
      before: sanitizeObj(diff.before),
      after: sanitizeObj(diff.after)
    }
  }

  return {
    id: entry.id || 'audit-' + crypto.randomUUID(),
    timestamp: entry.timestamp || new Date().toISOString(),
    userId: entry.userId || 'system',
    username: entry.username || 'النظام',
    userRole: entry.userRole || '',
    action: entry.action || 'unknown',
    entity: entry.entity || 'general',
    entityId: entry.entityId || '',
    reason: entry.reason || '',
    diff,
    details: entry.details || '',
    outcome: entry.outcome || 'success'
  }
}

/**
 * Query immutable audit logs from SQLite with filtering and pagination
 */

export function queryAuditLogs(filters = {}) {
  const db = getDbConnection()

  let sql = 'SELECT * FROM audit_logs WHERE 1=1'
  let countSql = 'SELECT COUNT(*) as total FROM audit_logs WHERE 1=1'
  const params = []
  const countParams = []

  if (filters.action) {
    sql += ' AND action = ?'
    countSql += ' AND action = ?'
    params.push(filters.action)
    countParams.push(filters.action)
  }
  if (filters.entity) {
    sql += ' AND entity = ?'
    countSql += ' AND entity = ?'
    params.push(filters.entity)
    countParams.push(filters.entity)
  }
  if (filters.userId) {
    sql += ' AND user_id = ?'
    countSql += ' AND user_id = ?'
    params.push(filters.userId)
    countParams.push(filters.userId)
  }
  if (filters.username) {
    sql += ' AND LOWER(username) LIKE ?'
    countSql += ' AND LOWER(username) LIKE ?'
    const term = `%${filters.username.toLowerCase()}%`
    params.push(term)
    countParams.push(term)
  }
  if (filters.fromDate) {
    sql += ' AND timestamp >= ?'
    countSql += ' AND timestamp >= ?'
    params.push(filters.fromDate)
    countParams.push(filters.fromDate)
  }
  if (filters.toDate) {
    sql += ' AND timestamp <= ?'
    countSql += ' AND timestamp <= ?'
    params.push(filters.toDate + 'T23:59:59.999Z')
    countParams.push(filters.toDate + 'T23:59:59.999Z')
  }

  sql += ' ORDER BY timestamp DESC LIMIT ? OFFSET ?'

  const limit = Math.min(Number(filters.limit || 100), 500)
  const offset = Number(filters.offset || 0)
  params.push(limit, offset)

  try {
    const total = db.prepare(countSql).get(...countParams).total
    const rows = db.prepare(sql).all(...params)

    const logs = rows.map(r => ({
      id: r.id,
      timestamp: r.timestamp,
      userId: r.user_id,
      username: r.username,
      userRole: r.user_role,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      reason: r.reason,
      diff: r.diff ? JSON.parse(r.diff) : null,
      details: r.details,
      outcome: r.outcome
    }))

    return { logs, total, offset, limit }
  } catch (err) {
    console.error('Audit query error:', err)
    return { logs: [], total: 0, error: err.message }
  }
}

/**
 * Session persistence in SQLite: Tokens are stored ONLY as SHA-256 hashes
 */

import crypto from 'node:crypto'
import {
  DEFAULT_ROLES
} from '../auth.js'
import {
  getDbConnection
} from './connection.js'

export function saveSessionToDb(session) {
  const db = getDbConnection()
  const tokenHash = crypto.createHash('sha256').update(session.token).digest('hex')

  db.prepare(`
    INSERT OR REPLACE INTO sessions (token_hash, user_id, username, name, role_id, role_name, permissions, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tokenHash,
    session.userId,
    session.username,
    session.name || '',
    session.roleId,
    session.roleName || '',
    JSON.stringify(session.permissions || []),
    session.createdAt || new Date().toISOString(),
    session.expiresAt
  )
}


export function findSessionInDb(token) {
  if (!token) return null
  const db = getDbConnection()
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const now = Date.now()

  const row = db.prepare(`
    SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?
  `).get(tokenHash, now)

  if (!row) return null

  const userRow = db.prepare(`SELECT data FROM entities WHERE collection = 'users' AND id = ?`).get(row.user_id)
  if (!userRow) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash)
    return null
  }

  let user
  try {
    user = JSON.parse(userRow.data)
  } catch {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash)
    return null
  }
  if (!user || user.active === false) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash)
    return null
  }

  let role = null
  if (user.roleId) {
    const roleRow = db.prepare(`SELECT data FROM entities WHERE collection = 'roles' AND id = ?`).get(user.roleId)
    if (roleRow) {
      try { role = JSON.parse(roleRow.data) } catch {}
    }
    if (!role) role = DEFAULT_ROLES.find(item => item.id === user.roleId) || null
  }
  if (role?.active === false) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash)
    return null
  }

  const permissions = user.roleId === 'role-admin' || user.isAdmin
    ? ['*']
    : (Array.isArray(role?.permissions) ? role.permissions : [])

  // Slide expiration (extend session by 12 hours)
  const newExpiresAt = now + 12 * 60 * 60 * 1000
  db.prepare(`
    UPDATE sessions SET username = ?, name = ?, role_id = ?, role_name = ?, permissions = ?, expires_at = ?
    WHERE token_hash = ?
  `).run(
    user.username || row.username,
    user.name || user.username || row.name || '',
    user.roleId || '',
    role?.name || '',
    JSON.stringify(permissions),
    newExpiresAt,
    tokenHash
  )

  return {
    token,
    userId: row.user_id,
    username: user.username || row.username,
    name: user.name || user.username || row.name,
    roleId: user.roleId || '',
    roleName: role?.name || '',
    permissions,
    createdAt: row.created_at,
    expiresAt: newExpiresAt
  }
}


export function deleteSessionFromDb(token) {
  if (!token) return
  const db = getDbConnection()
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash)
}


export function deleteUserSessionsFromDb(userId) {
  if (!userId) return
  getDbConnection().prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId)
}

/**
 * Preview JSON migration: Reads legacy meat_factory_db.json and audit_logs.json,
 * compares against SQLite database, and returns preview stats without mutating anything
 */

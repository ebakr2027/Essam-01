import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_ROLES
} from '../auth.js'
import {
  getDbPath,
  ensureDirs
} from './paths.js'
import {
  getStore
} from './store.js'

let dbInstance = null

/**
 * Get or initialize SQLite Database connection with WAL mode & busy timeout
 */

export function getDbConnection() {
  if (dbInstance) return dbInstance
  ensureDirs()

  const dbFile = getDbPath()
  const dbDir = path.dirname(dbFile)
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true })
  }

  dbInstance = new Database(dbFile, {
    fileMustExist: false,
    timeout: 5000
  })

  // Enterprise SQLite Pragmas for multi-user LAN concurrency and crash resilience
  dbInstance.pragma('journal_mode = WAL')
  dbInstance.pragma('synchronous = NORMAL')
  dbInstance.pragma('busy_timeout = 5000')
  dbInstance.pragma('foreign_keys = ON')

  ensureTables(dbInstance)

  return dbInstance
}


export function markBootstrapCompleted() {
  const db = getDbConnection()
  db.prepare(`
    INSERT INTO system_state (key, value, updated_at) VALUES ('bootstrap_completed', 'true', ?)
    ON CONFLICT(key) DO UPDATE SET value = 'true', updated_at = excluded.updated_at
  `).run(new Date().toISOString())
}


export function hasBootstrapCompleted() {
  const db = getDbConnection()
  const state = db.prepare(`SELECT value FROM system_state WHERE key = 'bootstrap_completed'`).get()
  // An explicit marker is authoritative. In particular, an intentional factory
  // reset must be allowed to reopen the one-time administrator setup even when
  // older bootstrap audit entries are still retained.
  if (state) return state.value === 'true'

  // Upgrade databases created before the persistent bootstrap marker existed.
  const historicalBootstrap = db.prepare(`SELECT 1 FROM audit_logs WHERE action = 'system_bootstrap' LIMIT 1`).get()
  if (historicalBootstrap) {
    markBootstrapCompleted()
    return true
  }
  return false
}


function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entities (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS idx_entities_collection ON entities(collection);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      user_id TEXT,
      username TEXT,
      user_role TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id TEXT,
      reason TEXT,
      diff TEXT,
      details TEXT,
      outcome TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      name TEXT,
      role_id TEXT NOT NULL,
      role_name TEXT,
      permissions TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS migration_history (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      record_counts TEXT NOT NULL,
      details TEXT
    );

    CREATE TABLE IF NOT EXISTS processed_operations (
      op_id TEXT PRIMARY KEY,
      device_id TEXT,
      user_id TEXT,
      username TEXT,
      entity TEXT,
      action TEXT,
      record_id TEXT,
      status TEXT NOT NULL,
      processed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_processed_ops_device ON processed_operations(device_id);

    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id TEXT PRIMARY KEY,
      op_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      entity TEXT NOT NULL,
      record_id TEXT,
      reason TEXT NOT NULL,
      local_data TEXT,
      server_data TEXT,
      resolution_status TEXT NOT NULL,
      resolution_action TEXT,
      resolution_notes TEXT,
      resolved_by TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON sync_conflicts(resolution_status);
  `)

  // Ensure revision column exists in settings table
  try {
    const colInfo = db.pragma('table_info(settings)')
    const hasRevision = colInfo.some(c => c.name === 'revision')
    if (!hasRevision) {
      db.exec('ALTER TABLE settings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
    }
  } catch {}
}

/**
 * Close database connection (used for testing or clean server shutdown)
 */

export function closeDbConnection() {
  if (dbInstance) {
    try {
      dbInstance.close()
    } catch {}
    dbInstance = null
  }
}

/**
 * Initialize Central Database schema and tables if not already present
 */

export function initDb() {
  ensureDirs()
  const db = getDbConnection()
  ensureTables(db)

  // Initialize default roles if empty
  const roleCount = db.prepare(`SELECT COUNT(*) as count FROM entities WHERE collection = 'roles'`).get().count
  if (roleCount === 0) {
    const insertRole = db.prepare(`
      INSERT OR IGNORE INTO entities (collection, id, data, created_at, updated_at)
      VALUES ('roles', ?, ?, ?, ?)
    `)
    const now = new Date().toISOString()
    const seedTx = db.transaction((roles) => {
      for (const r of roles) {
        insertRole.run(r.id, JSON.stringify(r), now, now)
      }
    })
    seedTx(DEFAULT_ROLES)
  }

  // Initialize default settings if empty
  const settingsRow = db.prepare(`SELECT data, revision FROM settings WHERE id = 1`).get()
  if (!settingsRow) {
    const defaultSettings = {
      factoryName: 'مصنع البكر - القاهرة',
      expiryAlertDays: 7,
      units: []
    }
    db.prepare(`
      INSERT OR REPLACE INTO settings (id, data, revision, updated_at)
      VALUES (1, ?, 1, ?)
    `).run(JSON.stringify(defaultSettings), new Date().toISOString())
  }

  return getStore()
}

/**
 * Retrieve complete store reconstructed from SQLite relational tables
 */

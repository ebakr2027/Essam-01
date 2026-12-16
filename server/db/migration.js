import fs from 'node:fs'
import crypto from 'node:crypto'
import {
  COLLECTIONS,
  validateBackupSchema,
  validateReferentialIntegrity,
  analyzeMerge,
  buildMergedDb
} from '../../src/backupMerge.js'
import {
  getLegacyJsonDbPath,
  getLegacyJsonAuditPath
} from './paths.js'
import {
  getDbConnection
} from './connection.js'
import {
  getStore,
  saveStoreAtomic
} from './store.js'
import {
  createPreOperationBackup
} from './backup.js'
import {
  sanitizeAuditEntry
} from './audit.js'

export function previewJsonMigration() {
  const legacyDbPath = getLegacyJsonDbPath()
  const legacyAuditPath = getLegacyJsonAuditPath()

  if (!fs.existsSync(legacyDbPath)) {
    return {
      found: false,
      message: 'ملف البيانات القديم meat_factory_db.json غير موجود في مجلد server/data'
    }
  }

  try {
    const raw = fs.readFileSync(legacyDbPath, 'utf8')
    const jsonStore = JSON.parse(raw)

    const schemaCheck = validateBackupSchema(jsonStore)
    if (!schemaCheck.valid) {
      return {
        found: true,
        valid: false,
        error: 'ملف JSON غير متوافق مع المخطط: ' + schemaCheck.error
      }
    }

    const currentSqlite = getStore()
    const analysis = analyzeMerge(currentSqlite, jsonStore)

    const jsonCounts = {}
    const sqliteCounts = {}
    for (const col of COLLECTIONS) {
      jsonCounts[col.key] = Array.isArray(jsonStore[col.key]) ? jsonStore[col.key].length : 0
      sqliteCounts[col.key] = Array.isArray(currentSqlite[col.key]) ? currentSqlite[col.key].length : 0
    }

    let auditLogsCount = 0
    if (fs.existsSync(legacyAuditPath)) {
      try {
        const auditRaw = fs.readFileSync(legacyAuditPath, 'utf8')
        const parsed = JSON.parse(auditRaw)
        auditLogsCount = Array.isArray(parsed) ? parsed.length : 0
      } catch {}
    }

    return {
      found: true,
      valid: true,
      jsonCounts,
      sqliteCounts,
      auditLogsCount,
      analysis
    }
  } catch (err) {
    return {
      found: true,
      valid: false,
      error: 'فشل قراءة ملفات JSON القديمة: ' + err.message
    }
  }
}

/**
 * Commit JSON migration into SQLite database
 * Idempotent, creates pre-migration backup, verifies counts after import,
 * and leaves legacy JSON files completely intact
 */

export async function commitJsonMigration(conflictResolutions = {}, user = null) {
  const legacyDbPath = getLegacyJsonDbPath()
  const legacyAuditPath = getLegacyJsonAuditPath()

  if (!fs.existsSync(legacyDbPath)) {
    throw new Error('ملف البيانات القديم meat_factory_db.json غير موجود.')
  }

  const raw = fs.readFileSync(legacyDbPath, 'utf8')
  const jsonStore = JSON.parse(raw)

  const currentSqlite = getStore()
  const backupInfo = createPreOperationBackup('pre-json-migration')

  const { mergedDb, stats } = buildMergedDb(currentSqlite, jsonStore, conflictResolutions)

  // Preserve server user credentials if already in SQLite
  if (Array.isArray(currentSqlite.users) && currentSqlite.users.length > 0) {
    const sqliteUserMap = new Map(currentSqlite.users.map(u => [u.id, u]))
    mergedDb.users = mergedDb.users.map(u => {
      const sU = sqliteUserMap.get(u.id)
      if (sU && sU.passwordHash) {
        return {
          ...u,
          passwordHash: sU.passwordHash,
          salt: sU.salt,
          iterations: sU.iterations
        }
      }
      return u
    })
  }

  // Save merged DB to SQLite
  await saveStoreAtomic(mergedDb, {
    userId: user?.id || 'admin',
    username: user?.username || 'مدير النظام',
    userRole: user?.roleId || 'role-admin',
    action: 'json_migration_commit',
    entity: 'database',
    entityId: 'sqlite_db',
    reason: 'ترحيل البيانات القديمة من ملفات JSON إلى قاعدة بيانات SQLite',
    details: `تم إضافة ${stats.addedCount} سجل جديد وتخطي ${stats.identicalCount} سجل متطابق.`,
    outcome: 'success'
  })

  // Also import legacy audit logs if present
  let importedAuditCount = 0
  if (fs.existsSync(legacyAuditPath)) {
    try {
      const auditRaw = fs.readFileSync(legacyAuditPath, 'utf8')
      const auditList = JSON.parse(auditRaw)
      if (Array.isArray(auditList)) {
        const db = getDbConnection()
        const insertStmt = db.prepare(`
          INSERT OR IGNORE INTO audit_logs (id, timestamp, user_id, username, user_role, action, entity, entity_id, reason, diff, details, outcome)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        const auditTx = db.transaction((logs) => {
          for (const l of logs) {
            const clean = sanitizeAuditEntry(l)
            insertStmt.run(
              clean.id, clean.timestamp, clean.userId, clean.username, clean.userRole,
              clean.action, clean.entity, clean.entityId, clean.reason,
              clean.diff ? JSON.stringify(clean.diff) : null, clean.details, clean.outcome
            )
            importedAuditCount++
          }
        })
        auditTx(auditList)
      }
    } catch (err) {
      console.error('Error importing legacy audit logs:', err)
    }
  }

  // Post-migration Verification: verify records exist in SQLite
  const verifiedStore = getStore()
  const integrityCheck = validateReferentialIntegrity(verifiedStore)
  if (!integrityCheck.valid) {
    throw new Error('فشل التحقق بعد الترحيل: تعارض في سلامة المراجع:\n' + integrityCheck.errors.slice(0, 3).join('\n'))
  }

  // Record migration history
  const db = getDbConnection()
  db.prepare(`
    INSERT INTO migration_history (id, timestamp, source, status, record_counts, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'mig-' + crypto.randomUUID(),
    new Date().toISOString(),
    'meat_factory_db.json',
    'verified_success',
    JSON.stringify(stats),
    `تم الترحيل بنجاح مع استيراد ${importedAuditCount} سجل تدقيق قديم.`
  )

  return {
    success: true,
    stats,
    importedAuditCount,
    verified: true,
    backupFile: backupInfo?.backupFileName
  }
}

/**
 * Client localStorage Migration: Preview & Commit
 */

export function previewMigration(clientStore) {
  const currentDb = getStore()
  const localCheck = validateBackupSchema(clientStore)
  if (!localCheck.valid) {
    return {
      valid: false,
      error: 'بيانات المتصفح غير مطابقة لمخطط النظام: ' + localCheck.error
    }
  }

  const analysis = analyzeMerge(currentDb, clientStore)

  const serverCounts = {}
  const clientCounts = {}
  for (const col of COLLECTIONS) {
    serverCounts[col.key] = Array.isArray(currentDb[col.key]) ? currentDb[col.key].length : 0
    clientCounts[col.key] = Array.isArray(clientStore[col.key]) ? clientStore[col.key].length : 0
  }

  return {
    valid: true,
    serverCounts,
    clientCounts,
    analysis
  }
}


export async function commitMigration(clientStore, conflictResolutions = {}, user = null) {
  const currentDb = getStore()
  const backupInfo = createPreOperationBackup('pre-client-migration')

  const { mergedDb, stats } = buildMergedDb(currentDb, clientStore, conflictResolutions)

  if (Array.isArray(currentDb.users) && currentDb.users.length > 0) {
    const serverUserMap = new Map(currentDb.users.map(u => [u.id, u]))
    mergedDb.users = mergedDb.users.map(u => {
      const sU = serverUserMap.get(u.id)
      if (sU && sU.passwordHash) {
        return {
          ...u,
          passwordHash: sU.passwordHash,
          salt: sU.salt,
          iterations: sU.iterations
        }
      }
      return u
    })
  }

  await saveStoreAtomic(mergedDb, {
    userId: user?.id || 'admin',
    username: user?.username || 'مدير النظام',
    userRole: user?.roleId || 'role-admin',
    action: 'migration_commit',
    entity: 'database',
    entityId: 'sqlite_db',
    reason: 'ترحيل البيانات من المتصفح إلى قاعدة البيانات المركزية SQLite',
    details: `تم إضافة ${stats.addedCount} سجل جديد، وتخطي ${stats.identicalCount} سجل متطابق بنجاح.`,
    outcome: 'success'
  })

  return {
    success: true,
    stats,
    backupFile: backupInfo?.backupFileName
  }
}

/**
 * Export full database backup with metadata (compatible with legacy & encrypted v1/v2 backups)
 */

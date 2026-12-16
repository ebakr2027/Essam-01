import fs from 'node:fs'
import path from 'node:path'
import {
  migrateRecordUnits
} from '../../src/lib.js'
import {
  validateBackupSchema,
  validateReferentialIntegrity
} from '../../src/backupMerge.js'
import {
  getBackupsPath,
  ensureDirs
} from './paths.js'
import {
  getDbConnection
} from './connection.js'
import {
  getStore,
  saveStoreAtomic
} from './store.js'
import {
  appendAuditLog
} from './audit.js'

export function createPreOperationBackup(label = 'auto', { includeJson = true } = {}) {
  ensureDirs()
  const db = getDbConnection()
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupFileName = `backup-${label}-${timestamp}.sqlite`
  const backupsPath = getBackupsPath()
  const backupPath = path.join(backupsPath, backupFileName)

  try {
    if (fs.existsSync(backupPath)) {
      try { fs.unlinkSync(backupPath) } catch {}
    }

    // SQLite built-in safe online backup via VACUUM INTO (guarantees WAL pages are flushed)
    db.prepare('VACUUM INTO ?').run(backupPath)

    // JSON sidecars are useful for explicit migration/restore snapshots, but
    // scheduled snapshots keep only SQLite to avoid serializing the full store.
    if (includeJson) {
      const jsonBackupFile = `backup-${label}-${timestamp}.json`
      const jsonBackupPath = path.join(backupsPath, jsonBackupFile)
      const store = getStore()
      fs.writeFileSync(jsonBackupPath, JSON.stringify(store, null, 2), 'utf8')
    }

    // Keep last 50 pre-operation backups to save disk space
    const files = fs.readdirSync(backupsPath)
      .filter(f => f.startsWith('backup-'))
      .map(f => ({ name: f, time: fs.statSync(path.join(backupsPath, f)).mtimeMs }))
      .sort((a, b) => b.time - a.time)

    if (files.length > 50) {
      for (let i = 50; i < files.length; i++) {
        try {
          fs.unlinkSync(path.join(backupsPath, files[i].name))
        } catch {}
      }
    }

    return { backupFileName, backupPath }
  } catch (err) {
    console.error('Error creating SQLite pre-operation backup:', err)
    return null
  }
}


export function exportDatabaseBackup(user = null) {
  const store = getStore()
  const backupPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    exportedBy: user?.username || 'مستخدم',
    source: 'meat-factory-sqlite-db',
    ...store
  }

  appendAuditLog({
    userId: user?.id || 'system',
    username: user?.username || 'مستخدم',
    userRole: user?.roleId || '',
    action: 'backup_export',
    entity: 'database',
    entityId: 'backup',
    reason: 'تصدير نسخة احتياطية من قاعدة بيانات SQLite',
    outcome: 'success'
  })

  return backupPayload
}

/**
 * Restore database atomically with strict validation, pre-backup, and rollback on error
 */

export async function restoreDatabaseBackup(backupPayload, user = null) {
  const schemaCheck = validateBackupSchema(backupPayload)
  if (!schemaCheck.valid) {
    appendAuditLog({
      userId: user?.id || 'system',
      username: user?.username || 'مستخدم',
      userRole: user?.roleId || '',
      action: 'backup_restore',
      entity: 'database',
      entityId: 'backup',
      reason: 'محاولة استرجاع نسخة احتياطية - فشل التحقق من المخطط',
      details: schemaCheck.error,
      outcome: 'failure'
    })
    throw new Error('فشل التحقق من بنية النسخة الاحتياطية: ' + schemaCheck.error)
  }

  const normalized = migrateRecordUnits(backupPayload)
  const integrityCheck = validateReferentialIntegrity(normalized)
  if (!integrityCheck.valid) {
    appendAuditLog({
      userId: user?.id || 'system',
      username: user?.username || 'مستخدم',
      userRole: user?.roleId || '',
      action: 'backup_restore',
      entity: 'database',
      entityId: 'backup',
      reason: 'محاولة استرجاع نسخة احتياطية - تعارض في مراجع البيانات',
      details: integrityCheck.errors.slice(0, 3).join(', '),
      outcome: 'failure'
    })
    throw new Error('فشل الاسترجاع بسبب تعارض المراجع الداخلية:\n' + integrityCheck.errors.slice(0, 3).join('\n'))
  }

  const preBackup = createPreOperationBackup('pre-restore')

  // Preserve server credentials if backup doesn't have passwords
  const currentDb = getStore()
  if (Array.isArray(currentDb.users) && currentDb.users.length > 0) {
    const curMap = new Map(currentDb.users.map(u => [u.id, u]))
    normalized.users = (normalized.users || []).map(u => {
      const cur = curMap.get(u.id)
      if (cur && cur.passwordHash && !u.passwordHash) {
        return { ...u, passwordHash: cur.passwordHash, salt: cur.salt, iterations: cur.iterations }
      }
      return u
    })
  }

  // Atomic write to SQLite
  await saveStoreAtomic(normalized, {
    userId: user?.id || 'admin',
    username: user?.username || 'مدير النظام',
    userRole: user?.roleId || 'role-admin',
    action: 'backup_restore',
    entity: 'database',
    entityId: 'sqlite_db',
    reason: 'استرجاع نسخة احتياطية معتمدة',
    details: `تم الاسترجاع بنجاح مع حفظ نسخة احتياطية سابقة (${preBackup?.backupFileName}).`,
    outcome: 'success'
  })

  return {
    success: true,
    preRestoreBackup: preBackup?.backupFileName
  }
}


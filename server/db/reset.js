import fs from 'node:fs'
import path from 'node:path'
import {
  getBackupsPath
} from './paths.js'
import {
  getDbConnection
} from './connection.js'
import {
  getStore,
  STORE_COLLECTIONS
} from './store.js'
import {
  createPreOperationBackup
} from './backup.js'
import {
  appendAuditLogInternal
} from './audit.js'

const FACTORY_RESET_SELECTION_KEYS = [
  'master_suppliers', 'master_materials', 'master_products', 'master_warehouses',
  'master_distributors', 'master_fleet', 'master_accounts', 'master_settings',
  'report_raw_receiving', 'report_production', 'report_finished_inventory',
  'report_dispatches', 'report_returns', 'report_quality_records', 'report_movements', 'report_audit',
  'report_backups'
]


function normalizeFactoryResetSelection(selection = {}) {
  const normalized = Object.fromEntries(FACTORY_RESET_SELECTION_KEYS.map(key => [key, selection?.[key] === true]))
  if (!Object.values(normalized).some(Boolean)) {
    throw new Error('اختر نوع بيانات أو تقارير واحداً على الأقل قبل المعاينة.')
  }
  return normalized
}


function buildFactoryResetPlan(store, selection) {
  const selected = normalizeFactoryResetSelection(selection)
  const planned = Object.fromEntries(STORE_COLLECTIONS.map(collection => [collection, new Set()]))
  const add = (collection, rows) => {
    for (const row of rows || []) {
      if (row?.id !== undefined && row?.id !== null) planned[collection].add(String(row.id))
    }
  }
  const all = collection => store[collection] || []
  const has = (collection, id) => id !== undefined && id !== null && planned[collection].has(String(id))

  if (selected.master_suppliers) add('suppliers', all('suppliers'))
  if (selected.master_materials) add('materials', all('materials'))
  if (selected.master_products) add('products', all('products'))
  if (selected.master_warehouses) {
    add('warehouses', all('warehouses'))
    add('storageLocations', all('storageLocations'))
  }
  if (selected.master_distributors) add('distributors', all('distributors'))
  if (selected.master_fleet) {
    add('vehicles', all('vehicles'))
    add('representatives', all('representatives'))
  }
  if (selected.master_accounts) {
    add('users', all('users'))
    add('roles', all('roles'))
  }
  if (selected.report_raw_receiving) add('rawLots', all('rawLots'))
  if (selected.report_production) add('productionOrders', all('productionOrders'))
  if (selected.report_finished_inventory) add('finishedLots', all('finishedLots'))
  if (selected.report_dispatches) add('dispatches', all('dispatches'))
  if (selected.report_returns) add('returns', all('returns'))
  if (selected.report_quality_records) add('qualityRecords', all('qualityRecords'))
  if (selected.report_movements) add('movements', all('movements'))

  // Cascade through the same links used by production, traceability, inventory,
  // and dispatch reports so the reset cannot leave broken references behind.
  let changed = true
  while (changed) {
    const before = Object.values(planned).reduce((sum, ids) => sum + ids.size, 0)

    add('storageLocations', all('storageLocations').filter(row => has('warehouses', row.warehouseId)))
    add('representatives', all('representatives').filter(row =>
      (row.distributorIds || []).some(id => has('distributors', id))
    ))
    add('products', all('products').filter(product =>
      (product.recipe || []).some(ingredient => has('materials', ingredient?.materialId))
    ))
    add('rawLots', all('rawLots').filter(row =>
      has('suppliers', row.supplierId) || has('materials', row.materialId) ||
      has('warehouses', row.warehouseId) || has('storageLocations', row.locationId)
    ))
    add('productionOrders', all('productionOrders').filter(order =>
      has('products', order.productId) || has('finishedLots', order.finishedLotId) ||
      (order.reservations || []).some(item => has('rawLots', item?.rawLotId) || has('materials', item?.materialId)) ||
      (order.rawTrace || []).some(item => has('rawLots', item?.rawLotId) || has('materials', item?.materialId))
    ))
    add('finishedLots', all('finishedLots').filter(lot =>
      has('products', lot.productId) || has('warehouses', lot.warehouseId) ||
      has('storageLocations', lot.locationId) || has('productionOrders', lot.orderId) ||
      (lot.rawTrace || []).some(item => has('rawLots', item?.rawLotId) || has('materials', item?.materialId))
    ))
    add('productionOrders', all('productionOrders').filter(order =>
      has('finishedLots', order.finishedLotId)
    ))
    add('dispatches', all('dispatches').filter(dispatch =>
      has('distributors', dispatch.recipientId) || has('vehicles', dispatch.vehicleId) ||
      has('representatives', dispatch.representativeId) || has('warehouses', dispatch.warehouseId) ||
      (dispatch.items || []).some(item => has('finishedLots', item?.finishedLotId))
    ))
    add('returns', all('returns').filter(item =>
      has('dispatches', item.dispatchId) || has('finishedLots', item.finishedLotId)
    ))
    add('movements', all('movements').filter(item =>
      has('rawLots', item.rawLotId) || has('finishedLots', item.finishedLotId) ||
      has('dispatches', item.dispatchId) || has('returns', item.returnId) ||
      has('warehouses', item.warehouseId) || has('storageLocations', item.locationId)
    ))

    // Keep references for comparison so new IDs added in this pass are included
    // in the next fixed-point iteration.
    changed = before !== Object.values(planned).reduce((sum, ids) => sum + ids.size, 0)
  }

  return {
    selection: selected,
    idsByCollection: planned,
    counts: Object.fromEntries(Object.entries(planned).map(([collection, ids]) => [collection, ids.size])),
    resetSettings: selected.master_settings,
    clearAuditHistory: selected.report_audit,
    deleteBackups: selected.report_backups
  }
}


function countBackupFiles() {
  try {
    return fs.readdirSync(getBackupsPath(), { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.startsWith('backup-')).length
  } catch {
    return 0
  }
}


export function previewFactoryReset(selection) {
  const normalized = normalizeFactoryResetSelection(selection)
  const store = getStore()
  const plan = buildFactoryResetPlan(store, normalized)
  const db = getDbConnection()
  const count = table => Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count || 0)
  const mandatory = {
    sessions: count('sessions'),
    syncConflicts: count('sync_conflicts'),
    processedOperations: count('processed_operations')
  }
  const backupFileCount = countBackupFiles()
  return {
    selection: normalized,
    counts: plan.counts,
    resetSettings: plan.resetSettings,
    clearAuditHistory: plan.clearAuditHistory,
    deleteBackups: plan.deleteBackups,
    systemRecords: {
      auditLogs: plan.clearAuditHistory ? count('audit_logs') : 0,
      migrationHistory: plan.clearAuditHistory ? count('migration_history') : 0,
      ...mandatory,
      backups: plan.deleteBackups ? Math.min(backupFileCount + 2, 50) : 0
    },
    revision: Number(store.revision || 1)
  }
}


export async function executeFactoryReset(selection, user = null, expectedRevision = null) {
  const normalized = normalizeFactoryResetSelection(selection)
  const observedRevision = Number(getStore().revision || 1)
  if (!Number.isFinite(Number(expectedRevision)) || Number(expectedRevision) !== observedRevision) {
    const error = new Error('تغيرت البيانات بعد المعاينة. أعد معاينة الحذف قبل التأكيد.')
    error.statusCode = 409
    error.code = 'STALE_FACTORY_RESET_PREVIEW'
    throw error
  }
  const backup = createPreOperationBackup('pre-factory-reset', { includeJson: true })
  if (!backup) throw new Error('تعذر إنشاء نسخة احتياطية آمنة؛ لم يتم حذف أي بيانات.')

  const db = getDbConnection()
  const now = new Date().toISOString()
  let plan
  let nextRevision = 1
  const resetTx = db.transaction(() => {
    const currentStore = getStore()
    if (Number(currentStore.revision || 1) !== Number(expectedRevision)) {
      const error = new Error('تغيرت البيانات بعد المعاينة. أعد معاينة الحذف قبل التأكيد.')
      error.statusCode = 409
      error.code = 'STALE_FACTORY_RESET_PREVIEW'
      throw error
    }
    plan = buildFactoryResetPlan(currentStore, normalized)
    const currentSettings = db.prepare(`SELECT data, revision FROM settings WHERE id = 1`).get()
    nextRevision = Number(currentSettings?.revision || 1) + 1

    const deleteEntity = db.prepare(`DELETE FROM entities WHERE collection = ? AND id = ?`)
    for (const [collection, ids] of Object.entries(plan.idsByCollection)) {
      for (const id of ids) deleteEntity.run(collection, id)
    }

    const settings = plan.resetSettings
      ? { factoryName: 'مصنع البكر - القاهرة', expiryAlertDays: 7, units: [] }
      : (() => { try { return JSON.parse(currentSettings?.data || '{}') } catch { return {} } })()
    db.prepare(`
      INSERT INTO settings (id, data, revision, updated_at) VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, revision = excluded.revision, updated_at = excluded.updated_at
    `).run(JSON.stringify(settings), nextRevision, now)

    // Revoke all sessions and discard old sync metadata. Offline operations
    // submitted later are also rejected against this monotonic reset revision.
    db.prepare('DELETE FROM sessions').run()
    db.prepare('DELETE FROM sync_conflicts').run()
    db.prepare('DELETE FROM processed_operations').run()
    if (plan.clearAuditHistory) {
      db.prepare('DELETE FROM audit_logs').run()
      db.prepare('DELETE FROM migration_history').run()
    }

    db.prepare(`
      INSERT INTO system_state (key, value, updated_at) VALUES ('factory_reset_revision', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(String(nextRevision), now)
    if (normalized.master_accounts) {
      db.prepare(`
        INSERT INTO system_state (key, value, updated_at) VALUES ('bootstrap_completed', 'false', ?)
        ON CONFLICT(key) DO UPDATE SET value = 'false', updated_at = excluded.updated_at
      `).run(now)
    }

    appendAuditLogInternal(db, {
      userId: user?.userId || user?.id || 'system',
      username: user?.username || 'مدير النظام',
      userRole: user?.roleId || '',
      action: 'factory_reset',
      entity: 'system',
      reason: 'إعادة ضبط انتقائية للنظام',
      details: JSON.stringify({ selection: normalized, deletedCounts: plan.counts, revision: nextRevision }),
      outcome: 'success'
    })
  })

  resetTx()

  let backupsRemoved = 0
  const backupCleanupErrors = []
  if (normalized.report_backups) {
    try {
      const backupsPath = getBackupsPath()
      for (const entry of fs.readdirSync(backupsPath, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.startsWith('backup-')) continue
        try {
          fs.unlinkSync(path.join(backupsPath, entry.name))
          backupsRemoved++
        } catch (err) {
          backupCleanupErrors.push(entry.name)
          console.error('Could not remove selected backup file:', entry.name, err)
        }
      }
    } catch (err) {
      backupCleanupErrors.push('تعذر الوصول إلى مجلد النسخ الاحتياطية')
      console.error('Could not enumerate selected backup files:', err)
    }
  }

  return {
    success: true,
    store: getStore(),
    counts: plan.counts,
    resetSettings: plan.resetSettings,
    clearAuditHistory: plan.clearAuditHistory,
    backupsRemoved,
    backupCleanupErrors,
    revision: nextRevision
  }
}

/**
 * Save store atomically inside a SQLite ACID transaction (BEGIN IMMEDIATE)
 * Validates:
 * 1. Optimistic Concurrency Control (OCC) using monotonic revision numbers
 * 2. Referential integrity across collections
 * 3. Operational constraint checks: Strict negative balance prevention
 */

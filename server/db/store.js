import path from 'node:path'
import {
  migrateRecordUnits
} from '../../src/lib.js'
import {
  validateBackupSchema,
  validateReferentialIntegrity
} from '../../src/backupMerge.js'
import {
  getDbConnection
} from './connection.js'
import {
  createPreOperationBackup
} from './backup.js'
import {
  appendAuditLogInternal
} from './audit.js'

export function getStore() {
  const db = getDbConnection()

  // 1. Get settings and monotonic revision counter
  let settings = {
    factoryName: 'مصنع البكر - القاهرة',
    expiryAlertDays: 7,
    units: []
  }
  let revision = 1
  const settingsRow = db.prepare(`SELECT data, revision FROM settings WHERE id = 1`).get()
  if (settingsRow) {
    if (settingsRow.revision !== undefined && settingsRow.revision !== null) {
      revision = Number(settingsRow.revision)
    }
    if (settingsRow.data) {
      try {
        settings = JSON.parse(settingsRow.data)
      } catch {}
    }
  }

  // 2. Build empty store template with current revision
  const store = {
    schemaVersion: 1,
    revision,
    source: 'meat-factory-sqlite-db',
    settings,
    suppliers: [],
    materials: [],
    warehouses: [],
    storageLocations: [],
    vehicles: [],
    representatives: [],
    rawLots: [],
    products: [],
    productionOrders: [],
    finishedLots: [],
    distributors: [],
    dispatches: [],
    returns: [],
    qualityRecords: [],
    movements: [],
    users: [],
    roles: []
  }

  // 3. Query all entities
  const rows = db.prepare(`SELECT collection, data FROM entities`).all()
  for (const row of rows) {
    if (Array.isArray(store[row.collection])) {
      try {
        store[row.collection].push(JSON.parse(row.data))
      } catch (err) {
        console.error(`Error parsing entity row for collection ${row.collection}:`, err)
      }
    }
  }

  const migrated = migrateRecordUnits(store)
  migrated.revision = revision
  return migrated
}


export const STORE_COLLECTIONS = [
  'suppliers', 'materials', 'warehouses', 'storageLocations',
  'vehicles', 'representatives', 'rawLots', 'products',
  'productionOrders', 'finishedLots', 'distributors', 'dispatches',
  'returns', 'qualityRecords', 'movements', 'users', 'roles'
]


const RAW_QC_FIELDS = new Set(['status', 'qcDecision', 'qcInspector', 'qcDate', 'qcNotes'])

const RETURN_QC_FIELDS = new Set(['status', 'qcDecision', 'qcInspector', 'qcDate', 'qcNotes'])


export function sameJsonValue(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}


function changedRecordFields(before, after) {
  if (!before || !after) return ['*']
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].filter(key => !sameJsonValue(before[key], after[key]))
}


function getCollectionChanges(currentList = [], nextList = []) {
  const beforeById = new Map((Array.isArray(currentList) ? currentList : []).filter(item => item?.id).map(item => [item.id, item]))
  const afterById = new Map((Array.isArray(nextList) ? nextList : []).filter(item => item?.id).map(item => [item.id, item]))
  const ids = new Set([...beforeById.keys(), ...afterById.keys()])
  const changes = []
  for (const id of ids) {
    const before = beforeById.get(id) || null
    const after = afterById.get(id) || null
    if (!sameJsonValue(before, after)) {
      changes.push({ id, before, after, fields: changedRecordFields(before, after) })
    }
  }
  return changes
}

/**
 * Authorize whole-store writes from the actual changed records and fields.
 * Client-provided audit labels are deliberately not used for this decision.
 */

export function authorizeStoreChanges(currentStore, nextStore, sessionOrPermissions) {
  const permissions = Array.isArray(sessionOrPermissions)
    ? sessionOrPermissions
    : (Array.isArray(sessionOrPermissions?.permissions) ? sessionOrPermissions.permissions : [])
  const isAdmin = sessionOrPermissions?.roleId === 'role-admin' || permissions.includes('*')
  const can = (...keys) => isAdmin || keys.some(key => permissions.includes(key))
  const current = currentStore || {}
  const next = nextStore || {}
  const changed = Object.fromEntries(STORE_COLLECTIONS.map(key => [key, getCollectionChanges(current[key], next[key])]))
  const changedAny = key => changed[key].length > 0

  const deny = requiredPermission => ({ allowed: false, requiredPermission })

  if (!sameJsonValue(current.settings, next.settings) && !can('backup_restore')) return deny('backup_restore')

  const masterCollections = [
    'suppliers', 'materials', 'warehouses', 'storageLocations',
    'vehicles', 'representatives', 'products', 'distributors'
  ]
  if (masterCollections.some(changedAny) && !can('edit_master')) return deny('edit_master')
  if ((changedAny('users') || changedAny('roles')) && !can('manage_users')) return deny('manage_users')
  if (changedAny('qualityRecords') && !can('quality_qc')) return deny('quality_qc')
  if (changedAny('productionOrders') && !can('production')) return deny('production')
  if (changedAny('dispatches') && !can('dispatch')) return deny('dispatch')

  for (const change of changed.rawLots) {
    let allowed = false
    if (change.after && change.before) {
      const onlyQc = change.fields.every(field => RAW_QC_FIELDS.has(field))
      const stockOnly = change.fields.every(field => field === 'remaining' || field === 'status')
      if (onlyQc) allowed = can('quality_qc', 'raw_receiving')
      else if (stockOnly && changedAny('productionOrders')) allowed = can('production', 'raw_receiving')
      else if (stockOnly) allowed = can('inventory_adjust', 'raw_receiving')
      else allowed = can('raw_receiving')
    } else if (!change.after) {
      allowed = can('inventory_adjust', 'raw_receiving')
    } else {
      allowed = can('raw_receiving')
    }
    if (!allowed) return deny('raw_receiving')
  }

  for (const change of changed.finishedLots) {
    let allowed = false
    if (!change.before && change.after) {
      allowed = can('production')
    } else if (change.before && !change.after) {
      allowed = can('inventory_adjust')
    } else {
      const stockOnly = change.fields.every(field => field === 'remaining' || field === 'status')
      if (!stockOnly) allowed = can('production')
      else if (changedAny('dispatches')) allowed = can('dispatch', 'production')
      else if (changedAny('returns')) allowed = can('quality_qc', 'dispatch', 'production')
      else allowed = can('inventory_adjust', 'production')
    }
    if (!allowed) return deny('production')
  }

  for (const change of changed.returns) {
    const onlyQc = change.fields.length > 0 && change.fields.every(field => RETURN_QC_FIELDS.has(field))
    if (onlyQc ? !can('quality_qc', 'dispatch') : !can('dispatch')) {
      return deny(onlyQc ? 'quality_qc' : 'dispatch')
    }
  }

  const operationalChanged = ['rawLots', 'finishedLots', 'productionOrders', 'dispatches', 'returns'].some(changedAny)
  if (changedAny('movements') && !operationalChanged && !can('inventory_adjust')) return deny('inventory_adjust')

  const allowedStoreKeys = new Set([...STORE_COLLECTIONS, 'settings', 'revision', 'schemaVersion', 'source'])
  for (const key of new Set([...Object.keys(current), ...Object.keys(next)])) {
    if (!allowedStoreKeys.has(key) && !sameJsonValue(current[key], next[key])) return deny('read')
  }

  return { allowed: true, changed }
}

/**
 * Create a timestamped SQLite snapshot backup before any critical operation
 * Uses SQLite's atomic VACUUM INTO which safely checkpoints and flushes active WAL pages
 */

export async function saveStoreAtomic(nextStore, auditMeta = null, baseRevision = null, persistPatch = null) {
  const db = getDbConnection()
  const normalized = migrateRecordUnits(nextStore)

  const schemaCheck = validateBackupSchema(normalized)
  if (!schemaCheck.valid) {
    throw new Error('رفض الحفظ: بنية بيانات النظام غير صالحة: ' + schemaCheck.error)
  }

  // 1. Referential integrity check
  const integrityCheck = validateReferentialIntegrity(normalized)
  if (!integrityCheck.valid) {
    throw new Error('رفض الحفظ: تعارض في سلامة المراجع:\n' + integrityCheck.errors.slice(0, 3).join('\n'))
  }

  // 2. Operational constraint checks: Strict negative balance prevention
  const negativeRaw = (normalized.rawLots || []).find(l => Number(l.remaining) < 0)
  if (negativeRaw) {
    throw new Error(`رفض المعاملة: رصيد تشغيلة الخام [${negativeRaw.batchNumber || negativeRaw.id}] سالب (${negativeRaw.remaining}).`)
  }

  const negativeFin = (normalized.finishedLots || []).find(l => Number(l.remaining) < 0)
  if (negativeFin) {
    throw new Error(`رفض المعاملة: رصيد تشغيلة المنتج [${negativeFin.batchNumber || negativeFin.id}] سالب (${negativeFin.remaining}).`)
  }

  // SQLite's atomic transaction is the per-write safety boundary. Full database
  // snapshots are intentionally kept out of this hot path; taking a VACUUM INTO
  // snapshot and serializing the whole store on every save caused write latency
  // and unbounded backup churn. Scheduled/manual backups use createPreOperationBackup.

  // 3. Atomic SQLite Transaction
  let committedRevision = 1
  const executeSaveTx = db.transaction(() => {
    const now = new Date().toISOString()

    const existingUserCount = Number(db.prepare(`SELECT COUNT(*) AS count FROM entities WHERE collection = 'users'`).get()?.count || 0)
    if (existingUserCount > 0 || (Array.isArray(normalized.users) && normalized.users.length > 0)) {
      db.prepare(`
        INSERT INTO system_state (key, value, updated_at) VALUES ('bootstrap_completed', 'true', ?)
        ON CONFLICT(key) DO UPDATE SET value = 'true', updated_at = excluded.updated_at
      `).run(now)
    }

    // Concurrency / OCC Check:
    // Verify that the client is not saving updates based on a stale store revision
    const currentRow = db.prepare(`SELECT revision FROM settings WHERE id = 1`).get()
    const currentRevision = currentRow && currentRow.revision !== undefined ? Number(currentRow.revision) : 1

    const effectiveBaseRev = baseRevision !== null && baseRevision !== undefined
      ? Number(baseRevision)
      : (nextStore && nextStore.revision !== undefined && nextStore.revision !== null ? Number(nextStore.revision) : null)

    if (effectiveBaseRev !== null && !Number.isNaN(effectiveBaseRev)) {
      if (effectiveBaseRev !== currentRevision) {
        const conflictErr = new Error(`تعارض في التزامن (نسخة متقادمة): إصدار قاعدة البيانات الحالي هو [${currentRevision}] بينما التعديل مبني على الإصدار [${effectiveBaseRev}]. يرجى إعادة تحميل أحدث نسخة من البيانات لدمج التعديلات.`)
        conflictErr.code = 'STALE_REVISION_CONFLICT'
        conflictErr.currentRevision = currentRevision
        conflictErr.baseRevision = effectiveBaseRev
        throw conflictErr
      }
    }

    committedRevision = currentRevision + 1

    // A. Update Settings with incremented revision
    if (normalized.settings && (!persistPatch || Object.prototype.hasOwnProperty.call(persistPatch, 'settings'))) {
      db.prepare(`
        INSERT INTO settings (id, data, revision, updated_at)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          revision = excluded.revision,
          updated_at = excluded.updated_at
      `).run(JSON.stringify(normalized.settings), committedRevision, now)
    } else {
      db.prepare(`
        UPDATE settings SET revision = ?, updated_at = ? WHERE id = 1
      `).run(committedRevision, now)
    }

    // Prepared statements for entity persistence
    const upsertEntityStmt = db.prepare(`
      INSERT INTO entities (collection, id, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET
        data = excluded.data,
        updated_at = excluded.updated_at
    `)

    const deleteMissingEntitiesStmt = db.prepare(`
      DELETE FROM entities
      WHERE collection = ? AND id = ?
    `)

    const getExistingEntitiesStmt = db.prepare(`
      SELECT id, data FROM entities WHERE collection = ?
    `)

    const allCollections = [
      'suppliers', 'materials', 'warehouses', 'storageLocations',
      'vehicles', 'representatives', 'rawLots', 'products',
      'productionOrders', 'finishedLots', 'distributors', 'dispatches',
      'returns', 'qualityRecords', 'movements', 'users', 'roles'
    ]

    if (persistPatch?.collections && typeof persistPatch.collections === 'object') {
      const allowed = new Set(allCollections)
      for (const [colKey, changes] of Object.entries(persistPatch.collections)) {
        if (!allowed.has(colKey) || !changes || !Array.isArray(changes.upsert) || !Array.isArray(changes.delete)) {
          throw new Error(`تحديث جزئي غير صالح للمجموعة [${colKey}].`)
        }
        for (const id of changes.delete) {
          if (typeof id !== 'string' || !id.trim()) throw new Error(`معرّف حذف غير صالح في [${colKey}].`)
          deleteMissingEntitiesStmt.run(colKey, id)
        }
        const normalizedById = new Map((normalized[colKey] || []).filter(item => item?.id).map(item => [item.id, item]))
        for (const candidate of changes.upsert) {
          const item = candidate?.id ? normalizedById.get(candidate.id) : null
          if (!item) throw new Error(`تعذر العثور على السجل المعدل [${candidate?.id || ''}] داخل [${colKey}].`)
          upsertEntityStmt.run(colKey, item.id, JSON.stringify(item), item.createdAt || now, now)
        }
      }
    } else {
      for (const colKey of allCollections) {
        const items = Array.isArray(normalized[colKey]) ? normalized[colKey] : []
        const currentById = new Map(getExistingEntitiesStmt.all(colKey).map(r => [r.id, r.data]))
        const nextById = new Map()

        for (const item of items) {
          if (!item || !item.id) continue
          const serialized = JSON.stringify(item)
          nextById.set(item.id, serialized)
          if (currentById.get(item.id) !== serialized) {
            upsertEntityStmt.run(colKey, item.id, serialized, item.createdAt || now, now)
          }
        }

        // Delete only records actually removed from the candidate store.
        for (const oldId of currentById.keys()) {
          if (!nextById.has(oldId)) deleteMissingEntitiesStmt.run(colKey, oldId)
        }
      }
    }

    // B. Append Audit Log if metadata provided
    if (auditMeta) {
      appendAuditLogInternal(db, {
        ...auditMeta,
        timestamp: auditMeta.timestamp || now
      })
    }
  })

  // Execute transaction immediately
  executeSaveTx()

  normalized.revision = committedRevision
  return normalized
}

/**
 * Internal helper to append audit log within an active SQLite transaction
 */

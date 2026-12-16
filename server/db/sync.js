import crypto from 'node:crypto'
import {
  migrateRecordUnits,
  rawStatus,
  finishedStatus,
  getEffectiveExpiryDate
} from '../../src/lib.js'
import {
  validateBackupSchema,
  validateReferentialIntegrity
} from '../../src/backupMerge.js'
import {
  DEFAULT_ROLES,
  PERMISSIONS
} from '../auth.js'
import {
  ensureDirs
} from './paths.js'
import {
  getDbConnection
} from './connection.js'
import {
  getStore,
  STORE_COLLECTIONS,
  sameJsonValue,
  authorizeStoreChanges
} from './store.js'
import {
  appendAuditLogInternal
} from './audit.js'

function prepareOfflineStorePatch(currentStore, patch) {
  if (!patch || typeof patch !== 'object' || !Array.isArray(patch.changes) || patch.changes.length > 500) {
    return { valid: false, error: 'صيغة تعديل الأوفلاين غير صالحة.' }
  }

  const candidate = JSON.parse(JSON.stringify(currentStore))
  const seen = new Set()

  if (patch.settingsChange) {
    return { valid: false, error: 'تعديل إعدادات النظام غير متاح أثناء انقطاع الاتصال.' }
  }

  for (const change of patch.changes) {
    if (!change || !STORE_COLLECTIONS.includes(change.collection) || typeof change.id !== 'string' || !change.id.trim()) {
      return { valid: false, error: 'يحتوي تعديل الأوفلاين على مجموعة أو معرّف غير صالح.' }
    }
    if (['users', 'roles'].includes(change.collection)) {
      return { valid: false, error: 'إدارة المستخدمين والأدوار غير متاحة دون اتصال.' }
    }

    const changeKey = `${change.collection}\u0000${change.id}`
    if (seen.has(changeKey)) return { valid: false, error: 'تكرر السجل نفسه داخل تعديل الأوفلاين.' }
    seen.add(changeKey)

    const list = Array.isArray(candidate[change.collection]) ? candidate[change.collection] : []
    const currentIndex = list.findIndex(item => item.id === change.id)
    const currentItem = currentIndex >= 0 ? list[currentIndex] : null
    if (!sameJsonValue(currentItem, change.before)) {
      return {
        valid: false,
        conflict: true,
        error: `تغير السجل [${change.id}] على الخادم منذ آخر مزامنة.`,
        serverSnapshot: currentItem
      }
    }

    if (change.after === null) {
      if (currentIndex >= 0) list.splice(currentIndex, 1)
    } else {
      if (!change.after || typeof change.after !== 'object' || change.after.id !== change.id) {
        return { valid: false, error: 'بيانات السجل المعدل في الأوفلاين غير صالحة.' }
      }
      if (currentIndex >= 0) list[currentIndex] = change.after
      else list.push(change.after)
    }
    candidate[change.collection] = list
  }

  candidate.revision = currentStore.revision
  const normalized = migrateRecordUnits(candidate)
  const schemaCheck = validateBackupSchema(normalized)
  if (!schemaCheck.valid) return { valid: false, error: 'تعديل الأوفلاين لا يطابق بنية البيانات المطلوبة: ' + schemaCheck.error }
  const integrity = validateReferentialIntegrity(normalized)
  if (!integrity.valid) return { valid: false, error: 'تعديل الأوفلاين يكسر ترابط البيانات: ' + integrity.errors.slice(0, 3).join('، ') }
  const negativeRaw = (normalized.rawLots || []).find(lot => Number(lot.remaining) < 0)
  const negativeFinished = (normalized.finishedLots || []).find(lot => Number(lot.remaining) < 0)
  if (negativeRaw || negativeFinished) return { valid: false, error: 'تعديل الأوفلاين ينتج عنه رصيد مخزون سالب.' }

  return { valid: true, currentStore, candidate: normalized, settingsChanged: Boolean(patch.settingsChange), changes: patch.changes }
}

/**
 * Process a batch of offline operations idempotently against SQLite database
 * Validates stock balances, expiry dates, and user permissions before committing
 * Unreconcilable operations are flagged as conflicts for human review without negative balances
 */

export async function processBatchOperations(operations = [], auditEntries = [], deviceId = 'unknown', sessionUser = null) {
  const db = getDbConnection()
  ensureDirs()

  const results = []
  let mutationCount = 0
  let staleAuditCount = 0
  const resetRevision = Number(db.prepare(
    `SELECT value FROM system_state WHERE key = 'factory_reset_revision'`
  ).get()?.value || 0)

  const executeBatchTx = db.transaction(() => {
    const now = new Date().toISOString()
    const checkOpStmt = db.prepare(`SELECT status, op_id FROM processed_operations WHERE op_id = ?`)
    const insertOpStmt = db.prepare(`
      INSERT OR REPLACE INTO processed_operations (op_id, device_id, user_id, username, entity, action, record_id, status, processed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertConflictStmt = db.prepare(`
      INSERT INTO sync_conflicts (id, op_id, device_id, user_id, username, entity, record_id, reason, local_data, server_data, resolution_status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'needs_review', ?)
    `)

    // Statements for entities
    const getEntityStmt = db.prepare(`SELECT data FROM entities WHERE collection = ? AND id = ?`)
    const upsertEntityStmt = db.prepare(`
      INSERT INTO entities (collection, id, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET
        data = excluded.data,
        updated_at = excluded.updated_at
    `)
    const deleteEntityStmt = db.prepare(`DELETE FROM entities WHERE collection = ? AND id = ?`)

    for (const op of operations) {
      if (!op || typeof op.opId !== 'string' || !op.opId.trim()) continue

      // 1. Idempotency Check: if this op was already processed, return previous status
      const existing = checkOpStmt.get(op.opId)
      if (existing) {
        results.push({ opId: op.opId, status: existing.status, duplicate: true })
        continue
      }

      // Bind the operation to the authenticated actor; submitted user fields are untrusted.
      const opUserId = sessionUser?.userId || sessionUser?.id || op.userId
      const opUsername = sessionUser?.username || sessionUser?.name || op.username || 'مستخدم'
      let opPermissions = []
      const rejectOperation = (reason, localData = null) => {
        insertConflictStmt.run(
          'conf-' + crypto.randomUUID(), op.opId, op.deviceId || deviceId, opUserId || 'unknown', opUsername,
          op.entity || 'general', op.recordId || '', reason,
          JSON.stringify(localData ?? op.payload ?? {}), null, now
        )
        insertOpStmt.run(op.opId, op.deviceId || deviceId, opUserId || 'unknown', opUsername, op.entity || 'general', op.action || '', op.recordId || '', 'conflict', now)
        results.push({ opId: op.opId, status: 'conflict', reason })
        appendAuditLogInternal(db, {
          userId: opUserId,
          username: opUsername,
          userRole: sessionUser?.roleId || '',
          action: 'offline_sync_rejected',
          entity: op.entity,
          entityId: op.recordId,
          reason,
          outcome: 'conflict'
        })
      }

      const factoryResetRevision = Number(db.prepare(
        `SELECT value FROM system_state WHERE key = 'factory_reset_revision'`
      ).get()?.value || 0)
      const operationBaseRevision = Number(op.baseRevision || 0)
      if (factoryResetRevision > 0 && operationBaseRevision < factoryResetRevision) {
        rejectOperation('رُفضت العملية لأنها أُنشئت قبل إعادة ضبط المصنع. حدّث بيانات هذا الجهاز وسجّل الدخول مجدداً قبل المزامنة.')
        continue
      }

      if (!opUserId) {
        rejectOperation('تعذر تحديد المستخدم صاحب العملية المرسلة.')
        continue
      }

      const userRow = getEntityStmt.get('users', opUserId)
      if (!userRow) {
        rejectOperation('حساب المستخدم المرتبط بالعملية غير موجود على الخادم.')
        continue
      }

      let userData
      try {
        userData = JSON.parse(userRow.data)
      } catch {
        rejectOperation('تعذر قراءة بيانات المستخدم المرتبط بالعملية.')
        continue
      }
      if (!userData || userData.active === false) {
        rejectOperation('حساب المستخدم المرتبط بالعملية معطل حالياً على الخادم.')
        continue
      }

      if (userData.roleId === 'role-admin' || userData.isAdmin) {
        opPermissions = ['*']
      } else if (userData.roleId) {
        const roleRow = getEntityStmt.get('roles', userData.roleId)
        if (roleRow) {
          try {
            const roleData = JSON.parse(roleRow.data)
            opPermissions = roleData.active === false ? [] : (Array.isArray(roleData.permissions) ? roleData.permissions : [])
          } catch {
            opPermissions = []
          }
        } else {
          const defaultRole = DEFAULT_ROLES.find(role => role.id === userData.roleId)
          opPermissions = defaultRole?.permissions || []
        }
      }

      const canDo = permission => opPermissions.includes('*') || opPermissions.includes(permission)
      const simpleMasterCollections = ['materials', 'products', 'suppliers', 'distributors', 'warehouses', 'storageLocations', 'vehicles', 'representatives']
      const allowedDirectActions = new Map([
        ...simpleMasterCollections.map(entity => [entity, new Set(['create', 'update', 'delete'])]),
        ['rawLots', new Set(['create'])],
        ['productionOrders', new Set(['create', 'complete'])],
        ['dispatches', new Set(['create'])]
      ])
      const isAllowedOperation = (op.entity === 'storePatch' && op.action === 'apply') ||
        (allowedDirectActions.has(op.entity) && allowedDirectActions.get(op.entity).has(op.action))
      if (!isAllowedOperation) {
        rejectOperation(`نوع العملية [${op.entity}/${op.action || 'write'}] غير مدعوم للمزامنة الآمنة.`)
        continue
      }

      let requiredPerm = null
      if (op.entity === 'storePatch') requiredPerm = 'read'
      else if (op.entity === 'users' || op.entity === 'roles') requiredPerm = 'manage_users'
      else if (op.entity === 'settings') requiredPerm = 'backup_restore'
      else if (['materials', 'products', 'suppliers', 'distributors', 'warehouses', 'storageLocations', 'vehicles', 'representatives'].includes(op.entity)) requiredPerm = 'edit_master'
      else if (op.entity === 'productionOrders') requiredPerm = 'production'
      else if (op.entity === 'dispatches') requiredPerm = 'dispatch'
      else if (op.entity === 'returns') requiredPerm = op.action === 'return_qc_inspect' ? 'quality_qc' : 'dispatch'
      else if (op.entity === 'rawLots') requiredPerm = 'raw_receiving'
      else requiredPerm = '__unsupported_entity__'

      if (requiredPerm && !canDo(requiredPerm)) {
        const permLabel = PERMISSIONS[requiredPerm]?.label || requiredPerm
        rejectOperation(`صلاحية المستخدم الحالية غير كافية لتنفيذ العملية [${op.entity}/${op.action || 'write'}] (تتطلب: ${permLabel}).`)
        continue
      }
      // 3. Apply a field-level offline patch only if the server records still match the client's base.
      let isConflict = false
      let conflictReason = ''
      let serverStateSnapshot = null
      let operationApplied = false

      if (op.entity === 'storePatch') {
        const currentStore = getStore()
        const patchPlan = prepareOfflineStorePatch(currentStore, op.payload)
        if (!patchPlan.valid) {
          isConflict = true
          conflictReason = patchPlan.error
          serverStateSnapshot = patchPlan.serverSnapshot || { revision: currentStore.revision }
        } else {
          const authorization = authorizeStoreChanges(currentStore, patchPlan.candidate, opPermissions)
          if (!authorization.allowed) {
            isConflict = true
            const permissionLabel = PERMISSIONS[authorization.requiredPermission]?.label || authorization.requiredPermission
            conflictReason = `صلاحية المستخدم غير كافية لمزامنة تعديل الأوفلاين (تتطلب: ${permissionLabel}).`
          } else if (!patchPlan.changes.length) {
            isConflict = true
            conflictReason = 'لا يحتوي تعديل الأوفلاين على تغييرات قابلة للحفظ.'
          } else {
            for (const change of patchPlan.changes) {
              if (change.after === null) {
                deleteEntityStmt.run(change.collection, change.id)
              } else {
                const item = patchPlan.candidate[change.collection].find(record => record.id === change.id)
                upsertEntityStmt.run(change.collection, item.id, JSON.stringify(item), item.createdAt || now, now)
              }
            }
            mutationCount++
            operationApplied = true
          }
        }
      }
      // A. Dispatches validation against real-time stock
      else if (op.entity === 'dispatches' && op.action === 'create' && op.payload) {
        const dsp = op.payload
        const items = Array.isArray(dsp.items) ? dsp.items : []
        const requiredByLot = new Map()

        if (!dsp.id || dsp.id !== op.recordId || items.length === 0) {
          isConflict = true
          conflictReason = 'بيانات إذن الصرف أو معرّف العملية غير صالحة.'
        }

        for (const item of items) {
          if (isConflict) break
          if (!item || !item.finishedLotId) {
            isConflict = true
            conflictReason = 'يوجد بند صرف لا يشير إلى تشغيلة منتج نهائي.'
            break
          }
          const lotRow = getEntityStmt.get('finishedLots', item.finishedLotId)
          if (!lotRow) {
            isConflict = true
            conflictReason = `تشغيلة المنتج النهائي [${item.finishedLotId}] غير موجودة على الخادم المركزي.`
            break
          }

          const lotData = JSON.parse(lotRow.data)
          serverStateSnapshot = lotData
          const reqQty = Number(item.quantity)
          if (!Number.isFinite(reqQty) || reqQty <= 0 || (item.productId && item.productId !== lotData.productId)) {
            isConflict = true
            conflictReason = `بيانات كمية أو صنف غير صالحة للبند المرتبط بالتشغيلة [${lotData.batchNumber || lotData.id}].`
            break
          }
          if (finishedStatus(lotData) !== 'available') {
            isConflict = true
            conflictReason = `التشغيلة [${lotData.batchNumber || lotData.id}] منتهية الصلاحية أو غير متاحة للصرف.`
            break
          }

          const totalRequested = (requiredByLot.get(item.finishedLotId) || 0) + reqQty
          requiredByLot.set(item.finishedLotId, totalRequested)

          const curRemaining = Number(lotData.remaining || 0)

          if (curRemaining < totalRequested) {
            isConflict = true
            conflictReason = `تعارض صرف: إجمالي الكمية المطلوبة للتشغيلة (${totalRequested}) يتجاوز الرصيد المتاح على الخادم (${curRemaining}).`
            break
          }

          const currentExpiry = getEffectiveExpiryDate(lotData) || ''
          const olderAvailable = db.prepare(`SELECT data FROM entities WHERE collection = 'finishedLots' AND id <> ?`).all(item.finishedLotId)
            .map(row => { try { return JSON.parse(row.data) } catch { return null } })
            .filter(other => other && other.productId === lotData.productId && Number(other.remaining) > 0 && finishedStatus(other) === 'available')
            .some(other => (getEffectiveExpiryDate(other) || '') < currentExpiry)
          if (olderAvailable && !(item.fefoOverrideReason || dsp.fefoOverrideReason || '').trim()) {
            isConflict = true
            conflictReason = `توجد تشغيلة أقدم انتهاءً للمنتج [${lotData.productName || lotData.productId}] ويلزم تسجيل سبب لتجاوز قاعدة FEFO.`
            break
          }
        }

        if (!isConflict) {
          // Deduct from finished lots atomically
          for (const [finishedLotId, quantity] of requiredByLot.entries()) {
            const lotRow = getEntityStmt.get('finishedLots', finishedLotId)
            const lotData = JSON.parse(lotRow.data)
            lotData.remaining = Number(lotData.remaining || 0) - quantity
            upsertEntityStmt.run('finishedLots', lotData.id, JSON.stringify(lotData), lotData.createdAt || now, now)
          }
          // Insert dispatch record
          upsertEntityStmt.run('dispatches', dsp.id, JSON.stringify(dsp), dsp.createdAt || now, now)
          mutationCount++
          operationApplied = true
        }
      }
      // B. Raw Scrap Disposal or Production Order Consumption validation
      else if (op.entity === 'productionOrders' && op.action === 'complete' && op.payload) {
        const order = op.payload
        const reservations = Array.isArray(order.reservations) ? order.reservations : []
        const requiredByLot = new Map()

        if (!order.id || order.id !== op.recordId || order.status !== 'completed' || reservations.length === 0) {
          isConflict = true
          conflictReason = 'بيانات أمر التصنيع أو معرّف العملية غير صالحة للإكمال.'
        }

        for (const resv of reservations) {
          if (isConflict) break
          if (!resv || !resv.rawLotId) {
            isConflict = true
            conflictReason = 'يوجد حجز تصنيع لا يشير إلى تشغيلة خام.'
            break
          }
          const rawRow = getEntityStmt.get('rawLots', resv.rawLotId)
          if (!rawRow) {
            isConflict = true
            conflictReason = `تشغيلة الخام [${resv.rawLotId}] غير موجودة على الخادم.`
            break
          }
          const rawData = JSON.parse(rawRow.data)
          serverStateSnapshot = rawData
          const reqQty = Number(resv.quantity)
          if (!Number.isFinite(reqQty) || reqQty <= 0 || rawStatus(rawData) !== 'available') {
            isConflict = true
            conflictReason = `كمية الحجز أو حالة تشغيلة الخام [${rawData.batchNumber || rawData.id}] غير صالحة للتصنيع.`
            break
          }
          const totalRequested = (requiredByLot.get(resv.rawLotId) || 0) + reqQty
          requiredByLot.set(resv.rawLotId, totalRequested)
          const curRemaining = Number(rawData.remaining || 0)

          if (curRemaining < totalRequested) {
            isConflict = true
            conflictReason = `تعارض استهلاك تصنيع: إجمالي الخام المطلوب (${totalRequested}) يتجاوز الرصيد الحالي (${curRemaining}).`
            break
          }
        }

        if (!isConflict) {
          // Deduct raw lots
          for (const [rawLotId, quantity] of requiredByLot.entries()) {
            const rawRow = getEntityStmt.get('rawLots', rawLotId)
            const rawData = JSON.parse(rawRow.data)
            rawData.remaining = Number(rawData.remaining || 0) - quantity
            upsertEntityStmt.run('rawLots', rawData.id, JSON.stringify(rawData), rawData.createdAt || now, now)
          }
          upsertEntityStmt.run('productionOrders', order.id, JSON.stringify(order), order.createdAt || now, now)
          mutationCount++
          operationApplied = true
        }
      }
      // C. Generic entity creations and updates (rawLots, suppliers, materials, products, warehouses, etc.)
      else if (op.entity && op.recordId && (op.action === 'delete' || (op.payload && op.payload.id === op.recordId))) {
        if (op.entity === 'productionOrders' && op.action === 'create' && op.payload?.status === 'completed') {
          isConflict = true
          conflictReason = 'لا يمكن مزامنة أمر تصنيع مكتمل كإنشاء مباشر؛ أعد إرساله كعملية إكمال معتمدة.'
        } else {
          const currentStore = getStore()
          const candidate = JSON.parse(JSON.stringify(currentStore))
          candidate[op.entity] = Array.isArray(candidate[op.entity]) ? candidate[op.entity] : []

          if (op.action === 'delete') {
            candidate[op.entity] = candidate[op.entity].filter(item => item.id !== op.recordId)
          } else {
            const itemIndex = candidate[op.entity].findIndex(item => item.id === op.recordId)
            if (itemIndex >= 0) candidate[op.entity][itemIndex] = op.payload
            else candidate[op.entity].push(op.payload)
          }

          const normalizedCandidate = migrateRecordUnits(candidate)
          const schemaCheck = validateBackupSchema(normalizedCandidate)
          const integrityCheck = schemaCheck.valid ? validateReferentialIntegrity(normalizedCandidate) : { valid: false, errors: [] }
          const hasNegativeStock = (normalizedCandidate.rawLots || []).some(lot => Number(lot.remaining) < 0) ||
            (normalizedCandidate.finishedLots || []).some(lot => Number(lot.remaining) < 0)

          if (!schemaCheck.valid) {
            isConflict = true
            conflictReason = `بيانات السجل لا تطابق بنية النظام: ${schemaCheck.error}`
          } else if (!integrityCheck.valid) {
            isConflict = true
            conflictReason = `العملية تكسر ترابط البيانات: ${integrityCheck.errors.slice(0, 3).join('، ')}`
          } else if (hasNegativeStock) {
            isConflict = true
            conflictReason = 'العملية تنتج عنها أرصدة مخزون سالبة.'
          } else if (op.action === 'delete') {
            const result = deleteEntityStmt.run(op.entity, op.recordId)
            operationApplied = result.changes > 0
            if (operationApplied) mutationCount++
          } else {
            const normalizedItem = normalizedCandidate[op.entity].find(item => item.id === op.recordId)
            upsertEntityStmt.run(op.entity, op.recordId, JSON.stringify(normalizedItem), normalizedItem.createdAt || now, now)
            mutationCount++
            operationApplied = true
          }
        }
      }

      if (!isConflict && !operationApplied) {
        isConflict = true
        conflictReason = 'لم تُطبّق العملية على أي سجل؛ تم إيقافها بدل تسجيلها كمزامنة ناجحة.'
      }

      // Handle Conflict vs Success
      if (isConflict) {
        const conflictId = 'conf-' + crypto.randomUUID()
        insertConflictStmt.run(
          conflictId, op.opId, op.deviceId || deviceId, opUserId || 'unknown', op.username || 'مستخدم',
          op.entity || 'general', op.recordId || '', conflictReason,
          JSON.stringify(op.payload || {}), serverStateSnapshot ? JSON.stringify(serverStateSnapshot) : null,
          now
        )
        insertOpStmt.run(op.opId, op.deviceId || deviceId, opUserId || 'unknown', op.username || 'مستخدم', op.entity || 'general', op.action || '', op.recordId || '', 'conflict', now)
        results.push({ opId: op.opId, status: 'conflict', reason: conflictReason, conflictId })

        appendAuditLogInternal(db, {
          userId: opUserId,
          username: op.username,
          userRole: op.userRole,
          action: 'sync_conflict_detected',
          entity: op.entity,
          entityId: op.recordId,
          reason: conflictReason,
          outcome: 'conflict'
        })
      } else {
        insertOpStmt.run(op.opId, op.deviceId || deviceId, opUserId || 'unknown', op.username || 'مستخدم', op.entity || 'general', op.action || '', op.recordId || '', 'synced', now)
        results.push({ opId: op.opId, status: 'synced' })

        appendAuditLogInternal(db, {
          userId: opUserId,
          username: op.username,
          userRole: op.userRole,
          action: 'offline_sync_' + (op.action || 'write'),
          entity: op.entity,
          entityId: op.recordId,
          reason: `مزامنة عملية أوفلاين معتمدة من الجهاز [${op.deviceId || deviceId}]`,
          outcome: 'success'
        })
      }
    }

    // Append offline audit entries if present
    if (Array.isArray(auditEntries)) {
      for (const entry of auditEntries) {
        if (!entry) continue
        if (resetRevision > 0 && Number(entry.baseRevision || 0) < resetRevision) {
          staleAuditCount++
          continue
        }
        appendAuditLogInternal(db, {
          ...entry,
          id: entry.id || ('audit-synced-' + crypto.randomUUID()),
          reason: (entry.reason || '') + ` (أوفلاين - جهاز ${deviceId})`
        })
      }
    }

    // Increment revision if mutations occurred
    if (mutationCount > 0) {
      const curRow = db.prepare(`SELECT revision FROM settings WHERE id = 1`).get()
      const nextRev = (curRow && curRow.revision ? Number(curRow.revision) : 1) + 1
      db.prepare(`UPDATE settings SET revision = ?, updated_at = ? WHERE id = 1`).run(nextRev, now)
    }
  })

  // Execute transaction
  executeBatchTx()

  const latestStore = getStore()
  return {
    success: true,
    serverRevision: latestStore.revision,
    results,
    staleAuditCount,
    latestStore
  }
}

/**
 * Query sync conflicts needing human review
 */

export function querySyncConflicts(status = 'needs_review') {
  const db = getDbConnection()
  let sql = 'SELECT * FROM sync_conflicts'
  const params = []
  if (status) {
    sql += ' WHERE resolution_status = ?'
    params.push(status)
  }
  sql += ' ORDER BY created_at DESC'

  const rows = db.prepare(sql).all(...params)
  return rows.map(r => ({
    id: r.id,
    conflictId: r.id,
    opId: r.op_id,
    deviceId: r.device_id,
    userId: r.user_id,
    username: r.username,
    entity: r.entity,
    recordId: r.record_id,
    reason: r.reason,
    localData: r.local_data ? JSON.parse(r.local_data) : null,
    serverData: r.server_data ? JSON.parse(r.server_data) : null,
    resolutionStatus: r.resolution_status,
    resolutionAction: r.resolution_action,
    resolutionNotes: r.resolution_notes,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at,
    createdAt: r.created_at
  }))
}

/**
 * Resolve a sync conflict with an authorized decision
 */

export async function resolveSyncConflict(conflictId, { action, notes, adjustedQuantity = null, opId = null }, user = null) {
  const db = getDbConnection()
  const row = db.prepare(`
    SELECT * FROM sync_conflicts
    WHERE id = ? OR (? IS NOT NULL AND op_id = ?)
    ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END
    LIMIT 1
  `).get(conflictId || '', opId, opId, conflictId || '')
  if (!row) throw new Error('لم يتم العثور على سجل التعارض المحدد.')

  const allowedActions = new Set(['discard_operation', 'adjust_quantity', 'override_approved'])
  if (!allowedActions.has(action)) throw new Error('إجراء تسوية التعارض غير مدعوم.')

  const now = new Date().toISOString()
  const resolveTx = db.transaction(() => {
    let inventoryChanged = false

    if (action === 'override_approved') {
      if (String(row.reason || '').includes('إعادة ضبط المصنع')) {
        throw new Error('لا يمكن إعادة تطبيق عملية قديمة فوق إعادة ضبط المصنع. حدّث بيانات الجهاز وأنشئ العملية من جديد بعد تسجيل الدخول.')
      }
      if (row.entity !== 'storePatch' || !row.local_data) {
        throw new Error('إعادة التطبيق متاحة لتعديلات الأوفلاين التي تحتاج مراجعة فقط.')
      }
      const currentStore = getStore()
      const originalPatch = JSON.parse(row.local_data)
      if (!Array.isArray(originalPatch.changes)) throw new Error('بيانات التعديل المحلي غير صالحة.')
      const rebasedPatch = {
        ...originalPatch,
        changes: originalPatch.changes.map(change => {
          const current = (currentStore[change.collection] || []).find(item => item.id === change.id) || null
          return { ...change, before: current }
        })
      }
      const patchPlan = prepareOfflineStorePatch(currentStore, rebasedPatch)
      if (!patchPlan.valid) throw new Error(patchPlan.error)
      const authorization = authorizeStoreChanges(currentStore, patchPlan.candidate, user || {})
      if (!authorization.allowed) {
        const label = PERMISSIONS[authorization.requiredPermission]?.label || authorization.requiredPermission
        throw new Error(`صلاحية المستخدم غير كافية لإعادة التطبيق (تتطلب: ${label}).`)
      }
      if (!patchPlan.changes.length) throw new Error('لا توجد تغييرات محلية لإعادة تطبيقها.')

      const upsertStmt = db.prepare(`
        INSERT INTO entities (collection, id, data, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
      `)
      const deleteStmt = db.prepare(`DELETE FROM entities WHERE collection = ? AND id = ?`)
      for (const change of patchPlan.changes) {
        if (change.after === null) {
          deleteStmt.run(change.collection, change.id)
        } else {
          const item = patchPlan.candidate[change.collection].find(record => record.id === change.id)
          upsertStmt.run(change.collection, item.id, JSON.stringify(item), item.createdAt || now, now)
        }
      }
      inventoryChanged = true
    } else if (action === 'adjust_quantity') {
      if (row.entity !== 'dispatches' || !row.local_data) throw new Error('تعديل الكمية متاح لتعارضات أذونات الصرف فقط.')
      const requestedTotal = Number(adjustedQuantity)
      if (!Number.isFinite(requestedTotal) || requestedTotal <= 0) throw new Error('أدخل كمية تسوية صحيحة وموجبة.')

      const dispatch = JSON.parse(row.local_data)
      const sourceItems = Array.isArray(dispatch.items) ? dispatch.items : []
      const availability = new Map()
      const demandByLot = new Map()
      for (const item of sourceItems) {
        if (!item?.finishedLotId) continue
        const lotRow = db.prepare(`SELECT data FROM entities WHERE collection = 'finishedLots' AND id = ?`).get(item.finishedLotId)
        if (!lotRow) continue
        const lot = JSON.parse(lotRow.data)
        availability.set(item.finishedLotId, Math.max(0, Number(lot.remaining || 0)))
        demandByLot.set(item.finishedLotId, (demandByLot.get(item.finishedLotId) || 0) + Math.max(0, Number(item.quantity || 0)))
      }

      let quantityLeft = requestedTotal
      const acceptedByLot = new Map()
      for (const [lotId, demand] of demandByLot) {
        const accepted = Math.min(demand, availability.get(lotId) || 0, quantityLeft)
        if (accepted > 0) acceptedByLot.set(lotId, accepted)
        quantityLeft -= accepted
        if (quantityLeft <= 0) break
      }
      const acceptedTotal = [...acceptedByLot.values()].reduce((sum, value) => sum + value, 0)
      if (acceptedTotal <= 0) throw new Error('لا يوجد رصيد متاح لاعتماده في هذا الإذن.')

      const remainingByLot = new Map(acceptedByLot)
      const adjustedItems = []
      for (const item of sourceItems) {
        const lotId = item?.finishedLotId
        const availableForItem = remainingByLot.get(lotId) || 0
        const accepted = Math.min(Math.max(0, Number(item.quantity || 0)), availableForItem)
        if (accepted > 0) {
          adjustedItems.push({ ...item, quantity: accepted })
          remainingByLot.set(lotId, availableForItem - accepted)
        }
      }

      const upsertStmt = db.prepare(`
        INSERT INTO entities (collection, id, data, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
      `)
      for (const [lotId, accepted] of acceptedByLot) {
        const lotRow = db.prepare(`SELECT data FROM entities WHERE collection = 'finishedLots' AND id = ?`).get(lotId)
        const lot = JSON.parse(lotRow.data)
        lot.remaining = Math.max(0, Number(lot.remaining || 0) - accepted)
        upsertStmt.run('finishedLots', lot.id, JSON.stringify(lot), lot.createdAt || now, now)
      }
      dispatch.items = adjustedItems
      upsertStmt.run('dispatches', dispatch.id, JSON.stringify(dispatch), dispatch.createdAt || now, now)
      inventoryChanged = true
    }

    db.prepare(`
      UPDATE sync_conflicts SET
        resolution_status = 'resolved', resolution_action = ?, resolution_notes = ?,
        resolved_by = ?, resolved_at = ?
      WHERE id = ?
    `).run(action, notes || '', user?.username || 'مدير النظام', now, row.id)

    appendAuditLogInternal(db, {
      userId: user?.id || user?.userId || 'admin',
      username: user?.username || 'مدير النظام',
      userRole: user?.roleId || 'role-admin',
      action: 'sync_conflict_resolved',
      entity: row.entity,
      entityId: row.record_id,
      reason: `تسوية تعارض التزامن [${row.id}]: الإجراء [${action}] - ${notes || ''}`,
      outcome: 'success'
    })

    if (inventoryChanged) {
      const settingsRow = db.prepare(`SELECT revision FROM settings WHERE id = 1`).get()
      const nextRevision = Number(settingsRow?.revision || 1) + 1
      db.prepare(`UPDATE settings SET revision = ?, updated_at = ? WHERE id = 1`).run(nextRevision, now)
    }
  })

  resolveTx()
  return { success: true, conflictId: row.id, resolutionAction: action, resolvedAt: now }
}


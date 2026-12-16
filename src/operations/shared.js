import {
  number,
  reservedRawQuantities,
  saveStoreToStorage
} from '../lib.js'

export const QUANTITY_EPSILON = 0.000000001

export const roundKg = value => Number(Number(value || 0).toFixed(9))


export function statusLabel(status) {
  return ({ available: 'متاح', pending_qc: 'تحت الفحص', blocked: 'محجوز', expired: 'منتهي الصلاحية', rejected: 'مرفوض', consumed: 'مستهلك' })[status] || status
}

/**
 * Transactional Store Updater
 * Ensures candidate database is committed to storage BEFORE React state adoption.
 * Returns { success, store, error }
 */

export function updateStoreTransactional(currentStore, updater, storageDriver) {
  try {
    const next = typeof updater === 'function' ? updater(currentStore) : updater
    const normalized = saveStoreToStorage(next, storageDriver)
    return { success: true, store: normalized }
  } catch (err) {
    return {
      success: false,
      error: err?.message || 'تعذر حفظ البيانات في تخزين المتصفح (localStorage).',
      store: currentStore
    }
  }
}

/**
 * Inspect raw lot locking status based on consumption, active reservations, and trace history
 */

export function getRawLotLockInfo(store, lotId) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { isLocked: false, isConsumed: false, isReserved: false, isInTrace: false, reason: 'التشغيلة غير موجودة' }

  const isConsumed = Number(lot.remaining) < Number(lot.weight)
  const reservedMap = reservedRawQuantities(store.productionOrders || [])
  const reservedAmount = Number(reservedMap.get(lot.id) || 0)
  const isReserved = reservedAmount > 0
  const isInTrace = (store.productionOrders || []).some(o => (o.rawTrace || []).some(t => t.rawLotId === lot.id)) ||
                    (store.finishedLots || []).some(f => (f.rawTrace || []).some(t => t.rawLotId === lot.id))

  const isLocked = isConsumed || isReserved || isInTrace
  let reason = ''
  const unit = lot.unit || 'كجم'
  if (isConsumed) {
    reason = 'تم استهلاك جزء من رصيد التشغيلة في أوامر التصنيع (المتبقي ' + number(lot.remaining) + ' من ' + number(lot.weight) + ' ' + unit + ').'
  } else if (isReserved) {
    reason = 'التشغيلة محجوزة حالياً لأمر تصنيع نشط (' + number(reservedAmount) + ' ' + unit + ').'
  } else if (isInTrace) {
    reason = 'التشغيلة مسجلة بسجلات تتبع الإنتاج التاريخية.'
  }

  return { isLocked, isConsumed, isReserved, isInTrace, reservedAmount, reason }
}

/**
 * Check whether baseUnit or existing conversions of an item can be modified
 */

export function canModifyItemUnitOrConversions(store, itemType, itemId, newBaseUnit, newConversions = null) {
  if (itemType === 'materials') {
    const mat = (store.materials || []).find(m => m.id === itemId)
    if (!mat) return { allowed: true }

    const isUsedInLots = (store.rawLots || []).some(r => r.materialId === itemId)
    const isUsedInOrders = (store.productionOrders || []).some(o => (o.recipeSnapshot || []).some(r => r.materialId === itemId) || (o.reservations || []).some(res => res.materialId === itemId))
    const isUsedInMovements = (store.movements || []).some(m => m.itemName === mat.name)

    const hasOperationalHistory = isUsedInLots || isUsedInOrders || isUsedInMovements
    if (hasOperationalHistory) {
      const currentUnit = (mat.baseUnit || mat.unit || 'كجم').trim()
      if (newBaseUnit && newBaseUnit.trim() !== currentUnit) {
        return {
          allowed: false,
          reason: 'لا يمكن تغيير وحدة المخزون الأساسية لخامة ارتبطت بحركات تشغيلية أو أرصدة سابقة منعاً لتغيير معنى الأرصدة التاريخية. استخدم تسوية المخزون عند الحاجة.'
        }
      }

      // Check if existing conversions are modified or removed
      if (newConversions !== null && Array.isArray(mat.conversions) && mat.conversions.length > 0) {
        const newConvList = Array.isArray(newConversions) ? newConversions : []
        for (const oldC of mat.conversions) {
          const oldFrom = (oldC.fromUnit || oldC.unit || '').trim()
          const oldTo = (oldC.toUnit || oldC.baseUnit || currentUnit).trim()
          const oldFactor = Number(oldC.factor !== undefined ? oldC.factor : oldC.factorToBase)

          const matched = newConvList.find(n => {
            const nFrom = (n.fromUnit || n.unit || '').trim()
            const nTo = (n.toUnit || n.baseUnit || currentUnit).trim()
            return nFrom === oldFrom && nTo === oldTo
          })

          if (!matched) {
            return {
              allowed: false,
              reason: 'لا يمكن حذف معامل التحويل المعرّف سابقاً [1 ' + oldFrom + ' = ' + oldFactor + ' ' + oldTo + '] لخامة لها حركات تشغيلية سابقة منعاً لتغيير تفسير الكميات التاريخية.'
            }
          }

          const newFactor = Number(matched.factor !== undefined ? matched.factor : matched.factorToBase)
          if (Math.abs(newFactor - oldFactor) > 0.000000001) {
            return {
              allowed: false,
              reason: 'لا يمكن تعديل قيمة معامل التحويل المعرّف سابقاً [1 ' + oldFrom + ' = ' + oldFactor + ' ' + oldTo + '] لخامة لها حركات تشغيلية سابقة.'
            }
          }
        }
      }
    }
  } else if (itemType === 'products') {
    const prod = (store.products || []).find(p => p.id === itemId)
    if (!prod) return { allowed: true }

    const isUsedInOrders = (store.productionOrders || []).some(o => o.productId === itemId)
    const isUsedInLots = (store.finishedLots || []).some(f => f.productId === itemId)
    const isUsedInDispatches = (store.dispatches || []).some(d => (d.items || []).some(i => i.productId === itemId))

    const hasOperationalHistory = isUsedInOrders || isUsedInLots || isUsedInDispatches
    if (hasOperationalHistory) {
      const currentUnit = (prod.baseUnit || 'كجم').trim()
      if (newBaseUnit && newBaseUnit.trim() !== currentUnit) {
        return {
          allowed: false,
          reason: 'لا يمكن تغيير وحدة المخزون الأساسية لمنتج ارتبط بأوامر تصنيع أو تشغيلات مخزنية سابقة.'
        }
      }

      // Check if existing product conversions are modified or removed
      if (newConversions !== null && Array.isArray(prod.conversions) && prod.conversions.length > 0) {
        const newConvList = Array.isArray(newConversions) ? newConversions : []
        for (const oldC of prod.conversions) {
          const oldFrom = (oldC.fromUnit || oldC.unit || '').trim()
          const oldTo = (oldC.toUnit || oldC.baseUnit || currentUnit).trim()
          const oldFactor = Number(oldC.factor !== undefined ? oldC.factor : oldC.factorToBase)

          const matched = newConvList.find(n => {
            const nFrom = (n.fromUnit || n.unit || '').trim()
            const nTo = (n.toUnit || n.baseUnit || currentUnit).trim()
            return nFrom === oldFrom && nTo === oldTo
          })

          if (!matched) {
            return {
              allowed: false,
              reason: 'لا يمكن حذف معامل التحويل المعرّف سابقاً [1 ' + oldFrom + ' = ' + oldFactor + ' ' + oldTo + '] لمنتج له تشغيلات سابقة.'
            }
          }

          const newFactor = Number(matched.factor !== undefined ? matched.factor : matched.factorToBase)
          if (Math.abs(newFactor - oldFactor) > 0.000000001) {
            return {
              allowed: false,
              reason: 'لا يمكن تعديل قيمة معامل التحويل المعرّف سابقاً [1 ' + oldFrom + ' = ' + oldFactor + ' ' + oldTo + '] لمنتج له تشغيلات سابقة.'
            }
          }
        }
      }
    }
  }

  return { allowed: true }
}

/**
 * Central validation of warehouse and storage location linkage.
 * Ensures that if a storage location is specified, it exists and strictly belongs to the specified warehouse.
 * If warehouse is specified, it must exist in store.warehouses.
 */

export function validateWarehouseLocationLink(store, warehouseId, locationId) {
  const cleanWhId = (warehouseId || '').trim()
  const cleanLocId = (locationId || '').trim()

  if (cleanWhId) {
    const wh = (store.warehouses || []).find(w => w.id === cleanWhId)
    if (!wh) {
      return { valid: false, error: 'المخزن المحدد غير موجود في سجلات النظام' }
    }
  }

  if (cleanLocId) {
    if (!cleanWhId) {
      return { valid: false, error: 'لا يمكن تحديد موقع تخزين دون تحديد المخزن التابع له' }
    }
    const loc = (store.storageLocations || []).find(l => l.id === cleanLocId)
    if (!loc) {
      return { valid: false, error: 'موقع التخزين المحدد غير موجود في سجلات النظام' }
    }
    if (loc.warehouseId !== cleanWhId) {
      return { valid: false, error: 'موقع التخزين المحدد (' + loc.name + ') لا يتبع المخزن المحدد' }
    }
  }

  return { valid: true }
}

/**
 * Receive raw material and create new raw lot record with movement
 */

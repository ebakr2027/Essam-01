import {
  addDays,
  convertQuantity,
  isValidCalendarDate,
  makeCode,
  makeId,
  movementRow,
  number,
  reservedRawQuantities,
  todayISO,
  validateUnitQuantity
} from '../lib.js'
import {
  QUANTITY_EPSILON,
  updateStoreTransactional,
  getRawLotLockInfo,
  validateWarehouseLocationLink
} from './shared.js'

export function receiveRawMaterial(store, draft = {}) {
  const supplierId = (draft.supplierId || '').trim()
  if (!supplierId) return { success: false, error: 'المورد إلزامي ولا يمكن تركه فارغاً' }
  const supplier = (store.suppliers || []).find(s => s.id === supplierId)
  if (!supplier) return { success: false, error: 'المورد المحدد غير موجود' }
  if (supplier.active === false) return { success: false, error: 'المورد المحدد معطل ولا يمكن استلام خامات منه' }

  const materialId = (draft.materialId || '').trim()
  if (!materialId) return { success: false, error: 'الخامة إلزامية ولا يمكن تركها فارغة' }
  const material = (store.materials || []).find(m => m.id === materialId)
  if (!material) return { success: false, error: 'الخامة المحددة غير موجودة' }
  if (material.active === false) return { success: false, error: 'الخامة المحددة معطلة ولا يمكن استلامها' }

  const batchNumber = (draft.batchNumber || '').trim()
  if (!batchNumber) return { success: false, error: 'رقم التشغيلة إلزامي ولا يمكن تركه فارغاً' }

  const duplicate = (store.rawLots || []).some(lot =>
    lot.supplierId === supplierId &&
    lot.materialId === materialId &&
    (lot.batchNumber || '').trim().toLowerCase() === batchNumber.toLowerCase()
  )
  if (duplicate) return { success: false, error: 'رقم التشغيلة مسجل بالفعل لهذا المورد والخامة' }

  const prodDate = (draft.prodDate || '').trim()
  if (!prodDate || !isValidCalendarDate(prodDate)) {
    return { success: false, error: 'تاريخ الإنتاج غير صالح تقويمياً' }
  }
  if (prodDate > todayISO()) {
    return { success: false, error: 'تاريخ إنتاج الخام لا يمكن أن يكون في المستقبل' }
  }

  const shelfDays = Number(draft.shelfDays !== undefined && draft.shelfDays !== '' ? draft.shelfDays : material.defaultShelfDays)
  if (!Number.isFinite(shelfDays) || !Number.isInteger(shelfDays) || shelfDays <= 0) {
    return { success: false, error: 'مدة الصلاحية يجب أن تكون رقماً صحيحاً موجباً أكبر من صفر' }
  }
  const expiryDate = addDays(prodDate, shelfDays)
  if (!isValidCalendarDate(expiryDate)) {
    return { success: false, error: 'تاريخ الانتهاء المحسوب من مدة الصلاحية غير صالح تقويمياً' }
  }

  const enteredQty = Number(draft.quantity)
  if (!Number.isFinite(enteredQty) || enteredQty <= 0) {
    return { success: false, error: 'الكمية المستلمة يجب أن تكون رقماً محدوداً موجباً أكبر من صفر' }
  }

  const customUnits = store.settings?.units || []
  const materialBaseUnit = material.baseUnit || material.unit || 'كجم'
  const enteredUnit = (draft.unit || materialBaseUnit).trim()

  const unitVal = validateUnitQuantity(enteredQty, enteredUnit, customUnits)
  if (!unitVal.valid) {
    return { success: false, error: unitVal.error }
  }

  const conv = convertQuantity({
    quantity: enteredQty,
    fromUnit: enteredUnit,
    toUnit: materialBaseUnit,
    itemConversions: material.conversions || [],
    density: material.density,
    customUnits
  })
  if (!conv.success) {
    return { success: false, error: conv.error || 'تعذر تحويل الكمية إلى وحدة المخزون الأساسية للصنف' }
  }
  const baseQty = Number(conv.quantity)

  // Central warehouse and storage location validation
  const warehouseId = (draft.warehouseId || '').trim()
  const locationId = (draft.locationId || '').trim()
  const linkCheck = validateWarehouseLocationLink(store, warehouseId, locationId)
  if (!linkCheck.valid) {
    return { success: false, error: linkCheck.error }
  }

  let warehouseName = ''
  if (warehouseId) {
    const wh = (store.warehouses || []).find(w => w.id === warehouseId)
    if (wh) warehouseName = wh.name
  }
  let locationName = ''
  if (locationId) {
    const loc = (store.storageLocations || []).find(l => l.id === locationId)
    if (loc) locationName = loc.name
  }
  const locationText = (draft.location || '').trim() || locationName || ''

  const lot = {
    id: draft.id || makeId('raw'),
    receiptNumber: draft.receiptNumber || makeCode('RCV', store.rawLots || []),
    supplierId: supplier.id,
    supplierName: supplier.name,
    materialId: material.id,
    materialName: material.name,
    unit: materialBaseUnit,
    weight: baseQty,
    remaining: baseQty,
    receivedQty: enteredQty,
    receivedUnit: enteredUnit,
    conversionFactor: conv.factor,
    prodDate,
    shelfDays,
    expiryDate,
    batchNumber,
    certificateNumber: (draft.certificateNumber || '').trim(),
    storageType: (draft.storageType || material.defaultStorage || 'حسب تعليمات المورد').trim(),
    warehouseId,
    locationId,
    warehouseName,
    locationName,
    location: locationText,
    receivedDate: draft.receivedDate || todayISO(),
    status: 'pending_qc',
    qcDecision: null,
    notes: (draft.notes || '').trim()
  }

  const unitNote = enteredUnit !== materialBaseUnit
    ? (' (تم الاستلام: ' + enteredQty + ' ' + enteredUnit + ' بمعدل تحويل ' + conv.factor + ')')
    : ''

  const mov = movementRow({
    type: 'receipt',
    typeLabel: 'استلام خام',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: baseQty,
    unit: materialBaseUnit,
    reference: lot.receiptNumber,
    note: 'تحت فحص الجودة' + unitNote + (locationText ? ' · موقع: ' + locationText : '')
  })

  return {
    success: true,
    store: {
      ...store,
      rawLots: [lot, ...(store.rawLots || [])],
      movements: [mov, ...(store.movements || [])]
    },
    lot,
    movement: mov
  }
}

/**
 * Edit raw lot fields with referential consistency and lock enforcement
 */

export function editRawLot(store, lotId, changes = {}) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }

  const lockInfo = getRawLotLockInfo(store, lotId)

  // If locked, prevent alterations that change operational history
  if (lockInfo.isLocked) {
    if (changes.supplierId && changes.supplierId !== lot.supplierId) {
      return { success: false, error: 'لا يمكن تغيير المورد لتشغيلة مرتبطة بعمليات تشغيل: ' + lockInfo.reason }
    }
    if (changes.materialId && changes.materialId !== lot.materialId) {
      return { success: false, error: 'لا يمكن تغيير الخامة لتشغيلة مرتبطة بعمليات تشغيل: ' + lockInfo.reason }
    }
    if (changes.weight !== undefined && Number(changes.weight) !== Number(lot.weight)) {
      return { success: false, error: 'لا يمكن تغيير وزن تشغيلة محجوزة أو مستهلكة مباشرة. استخدم إجراء تسوية المخزون: ' + lockInfo.reason }
    }
    if (changes.batchNumber && changes.batchNumber.trim() !== lot.batchNumber.trim()) {
      return { success: false, error: 'لا يمكن تغيير رقم تشغيلة مسجلة بسجلات تتبع أو استهلاك: ' + lockInfo.reason }
    }
    if (changes.prodDate && changes.prodDate !== lot.prodDate) {
      return { success: false, error: 'لا يمكن تغيير تاريخ إنتاج تشغيلة مرتبطة بعمليات تشغيل: ' + lockInfo.reason }
    }
    if (changes.receivedDate && changes.receivedDate !== lot.receivedDate) {
      return { success: false, error: 'لا يمكن تغيير تاريخ استلام تشغيلة مرتبطة بعمليات تشغيل: ' + lockInfo.reason }
    }

    // Apply allowed non-operational changes
    const newShelfDays = changes.shelfDays !== undefined ? Number(changes.shelfDays) : Number(lot.shelfDays)
    if (!Number.isFinite(newShelfDays) || !Number.isInteger(newShelfDays) || newShelfDays <= 0) {
      return { success: false, error: 'مدة الصلاحية يجب أن تكون رقماً صحيحاً موجباً أكبر من صفر' }
    }
    const newExpiry = addDays(lot.prodDate, newShelfDays)
    if (!isValidCalendarDate(newExpiry)) {
      return { success: false, error: 'تاريخ الانتهاء المحسوب من مدة الصلاحية غير صالح تقويمياً' }
    }

    const warehouseId = changes.warehouseId !== undefined ? (changes.warehouseId || '') : (lot.warehouseId || '')
    const locationId = changes.locationId !== undefined ? (changes.locationId || '') : (lot.locationId || '')
    const linkCheck = validateWarehouseLocationLink(store, warehouseId, locationId)
    if (!linkCheck.valid) {
      return { success: false, error: linkCheck.error }
    }
    let warehouseName = ''
    if (warehouseId) {
      const wh = (store.warehouses || []).find(w => w.id === warehouseId)
      warehouseName = changes.warehouseName || (wh ? wh.name : '') || (lot.warehouseId === warehouseId ? lot.warehouseName : '') || ''
    }
    let locationName = ''
    if (locationId) {
      const loc = (store.storageLocations || []).find(l => l.id === locationId)
      locationName = changes.locationName || (loc ? loc.name : '') || (lot.locationId === locationId ? lot.locationName : '') || ''
    }
    const locationText = changes.location !== undefined ? (changes.location || '').trim() : (locationName || lot.location || '')

    const updatedLot = {
      ...lot,
      shelfDays: newShelfDays,
      expiryDate: newExpiry,
      certificateNumber: changes.certificateNumber !== undefined ? (changes.certificateNumber || '').trim() : lot.certificateNumber,
      storageType: changes.storageType || lot.storageType,
      warehouseId,
      locationId,
      warehouseName,
      locationName,
      location: locationText,
      notes: changes.notes !== undefined ? (changes.notes || '').trim() : lot.notes
    }

    return {
      success: true,
      store: {
        ...store,
        rawLots: store.rawLots.map(l => l.id === lotId ? updatedLot : l)
      },
      lot: updatedLot
    }
  }

  // --- UNLOCKED: Full Editing Allowed ---
  let supplierId = lot.supplierId
  let supplierName = lot.supplierName
  if (changes.supplierId) {
    const sup = (store.suppliers || []).find(s => s.id === changes.supplierId)
    if (!sup) return { success: false, error: 'المورد المحدد غير موجود' }
    supplierId = sup.id
    supplierName = sup.name
  }

  let materialId = lot.materialId
  let materialName = lot.materialName
  let unit = lot.unit || 'كجم'
  if (changes.materialId) {
    const mat = (store.materials || []).find(m => m.id === changes.materialId)
    if (!mat) return { success: false, error: 'الخامة المحددة غير موجودة' }
    materialId = mat.id
    materialName = mat.name
    unit = mat.baseUnit || mat.unit || 'كجم'
  }

  let newWeight = lot.weight
  if (changes.weight !== undefined) {
    newWeight = Number(changes.weight)
    if (!Number.isFinite(newWeight) || newWeight <= 0) {
      return { success: false, error: 'الوزن المستلم يجب أن يكون رقماً موجباً أكبر من صفر' }
    }
  }

  // Handle receiving metadata consistency if original receipt fields exist
  const hasOriginalReceipt = Object.prototype.hasOwnProperty.call(lot, 'receivedQty') &&
                             Object.prototype.hasOwnProperty.call(lot, 'receivedUnit') &&
                             lot.receivedQty !== null && lot.receivedUnit !== null;

  let nextReceivedQty = lot.receivedQty;
  let nextReceivedUnit = lot.receivedUnit;
  let nextConversionFactor = lot.conversionFactor;

  if (hasOriginalReceipt) {
    const factor = Number(lot.conversionFactor || 1);
    if (!Number.isFinite(factor) || factor <= 0) {
      return { success: false, error: 'معامل التحويل المسجل لتشغيلة الخام غير صالح' };
    }

    // Differentiate whether the user actually changed receivedQty vs weight alone (e.g. when UI submits the full record { ...lot, weight: '40' })
    const weightChanged = changes.weight !== undefined && Number(changes.weight) !== Number(lot.weight);
    const receivedQtyChanged = changes.receivedQty !== undefined && Number(changes.receivedQty) !== Number(lot.receivedQty);

    if (weightChanged && !receivedQtyChanged) {
      // User changed weight alone (or form passed old receivedQty unchanged). Compute equivalent receivedQty:
      const rawCalc = newWeight / factor;
      const rounded = Math.abs(rawCalc - Math.round(rawCalc)) < 0.000001 ? Math.round(rawCalc) : Number(rawCalc.toFixed(4));
      nextReceivedQty = rounded;
    } else if (receivedQtyChanged && !weightChanged) {
      // User changed receivedQty alone; calculate equivalent weight:
      const parsedRcv = Number(changes.receivedQty);
      if (!Number.isFinite(parsedRcv) || parsedRcv <= 0) {
        return { success: false, error: 'كمية الاستلام يجب أن تكون رقماً محدوداً موجباً أكبر من صفر' };
      }
      nextReceivedQty = parsedRcv;
      newWeight = Number((nextReceivedQty * factor).toFixed(6));
    } else if (receivedQtyChanged && weightChanged) {
      // Both changed explicitly
      const parsedRcv = Number(changes.receivedQty);
      if (!Number.isFinite(parsedRcv) || parsedRcv <= 0) {
        return { success: false, error: 'كمية الاستلام يجب أن تكون رقماً محدوداً موجباً أكبر من صفر' };
      }
      nextReceivedQty = parsedRcv;
    } else {
      // Neither changed
      nextReceivedQty = Number(lot.receivedQty);
    }

    // Validate nextReceivedQty against receivedUnit rules
    const customUnits = store.settings?.units || [];
    const vRcv = validateUnitQuantity(nextReceivedQty, lot.receivedUnit, customUnits);
    if (!vRcv.valid) {
      return {
        success: false,
        error: 'الوزن الجديد (' + newWeight + ' ' + (lot.unit || 'كجم') + ') لا يمكن تمثيله بأمان بوحدة الاستلام الأصلية [' + lot.receivedUnit + ']: ' + vRcv.error
      };
    }

    // Ensure consistency: nextReceivedQty * factor === newWeight
    const expectedWeight = nextReceivedQty * factor;
    if (Math.abs(newWeight - expectedWeight) > 0.001) {
      return {
        success: false,
        error: 'الوزن المحدد (' + newWeight + ' ' + (lot.unit || 'كجم') + ') لا يتطابق مع حاصل ضرب كمية الاستلام في معامل التحويل (' + nextReceivedQty + ' × ' + factor + ' = ' + Number(expectedWeight.toFixed(3)) + ').'
      };
    }

    nextConversionFactor = factor;
  }

  const newProdDate = changes.prodDate || lot.prodDate
  const newShelfDays = changes.shelfDays !== undefined ? Number(changes.shelfDays) : Number(lot.shelfDays)
  if (!Number.isFinite(newShelfDays) || !Number.isInteger(newShelfDays) || newShelfDays <= 0) {
    return { success: false, error: 'مدة الصلاحية يجب أن تكون رقماً صحيحاً موجباً أكبر من صفر' }
  }
  const newExpiry = addDays(newProdDate, newShelfDays)
  if (!isValidCalendarDate(newExpiry)) {
    return { success: false, error: 'تاريخ الانتهاء المحسوب من مدة الصلاحية غير صالح تقويمياً' }
  }

  const newBatch = (changes.batchNumber !== undefined ? changes.batchNumber : lot.batchNumber).trim()
  if (!newBatch) return { success: false, error: 'رقم التشغيلة لا يمكن أن يكون فارغاً' }

  const newReceivedDate = changes.receivedDate || lot.receivedDate

  const warehouseId = changes.warehouseId !== undefined ? (changes.warehouseId || '') : (lot.warehouseId || '')
  const locationId = changes.locationId !== undefined ? (changes.locationId || '') : (lot.locationId || '')
  const linkCheck = validateWarehouseLocationLink(store, warehouseId, locationId)
  if (!linkCheck.valid) {
    return { success: false, error: linkCheck.error }
  }
  let warehouseName = ''
  if (warehouseId) {
    const wh = (store.warehouses || []).find(w => w.id === warehouseId)
    warehouseName = changes.warehouseName || (wh ? wh.name : '') || (lot.warehouseId === warehouseId ? lot.warehouseName : '') || ''
  }
  let locationName = ''
  if (locationId) {
    const loc = (store.storageLocations || []).find(l => l.id === locationId)
    locationName = changes.locationName || (loc ? loc.name : '') || (lot.locationId === locationId ? lot.locationName : '') || ''
  }
  const locationText = changes.location !== undefined ? (changes.location || '').trim() : (locationName || lot.location || '')

  const updatedLot = {
    ...lot,
    supplierId,
    supplierName,
    materialId,
    materialName,
    unit,
    weight: newWeight,
    remaining: newWeight,
    prodDate: newProdDate,
    shelfDays: newShelfDays,
    expiryDate: newExpiry,
    receivedDate: newReceivedDate,
    batchNumber: newBatch,
    certificateNumber: changes.certificateNumber !== undefined ? (changes.certificateNumber || '').trim() : lot.certificateNumber,
    storageType: changes.storageType || lot.storageType,
    warehouseId,
    locationId,
    warehouseName,
    locationName,
    location: locationText,
    notes: changes.notes !== undefined ? (changes.notes || '').trim() : lot.notes
  }

  if (hasOriginalReceipt) {
    updatedLot.receivedQty = nextReceivedQty;
    updatedLot.receivedUnit = nextReceivedUnit;
    updatedLot.conversionFactor = nextConversionFactor;
  } else {
    // Preserve pure v1 records: never attach receiving fields to legacy records
    delete updatedLot.receivedQty;
    delete updatedLot.receivedUnit;
    delete updatedLot.conversionFactor;
  }

  // Synchronize initial receipt movement if present
  const updatedMovements = (store.movements || []).map(m => {
    if (m.reference === lot.receiptNumber && m.type === 'receipt') {
      const unitNote = hasOriginalReceipt && updatedLot.receivedUnit !== unit
        ? (' (تم الاستلام: ' + updatedLot.receivedQty + ' ' + updatedLot.receivedUnit + ' بمعدل تحويل ' + updatedLot.conversionFactor + ')')
        : ''
      return {
        ...m,
        itemName: materialName,
        batchNumber: newBatch,
        quantity: newWeight,
        unit,
        note: (m.note || '').includes('تم الاستلام:') ? unitNote : (m.note || unitNote),
        date: newReceivedDate
      }
    }
    return m
  })

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.map(l => l.id === lotId ? updatedLot : l),
      movements: updatedMovements
    },
    lot: updatedLot
  }
}

/**
 * Delete unconsumed, unreserved raw lot with receipt_cancellation movement
 */

export function deleteRawLot(store, lotId) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }

  const lockInfo = getRawLotLockInfo(store, lotId)
  if (lockInfo.isLocked) {
    return { success: false, error: 'لا يمكن حذف تشغيلة الخام: ' + lockInfo.reason }
  }

  const cancelMove = movementRow({
    type: 'receipt_cancellation',
    typeLabel: 'إلغاء استلام خام',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: lot.weight,
    unit: lot.unit || 'كجم',
    reference: lot.receiptNumber,
    note: 'إلغاء استلام تشغيلة غير مستخدمة'
  })

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.filter(l => l.id !== lotId),
      movements: [cancelMove, ...store.movements]
    }
  }
}

/**
 * Stock inventory adjustment for raw lot
 * Strictly requires non-empty reason and performer directly in the production function.
 * Distinguishes surplus from deficit movements and prevents lowering balance below active reservations.
 */

export function adjustRawLotInventory(store, lotId, newRemaining, reasonOrOptions = '', performerArg = '') {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }

  let reason = ''
  let performer = ''
  if (typeof reasonOrOptions === 'object' && reasonOrOptions !== null) {
    reason = reasonOrOptions.reason || reasonOrOptions.notes || ''
    performer = reasonOrOptions.performer || reasonOrOptions.user || ''
  } else {
    reason = String(reasonOrOptions || '')
    if (typeof performerArg === 'object' && performerArg !== null) {
      performer = performerArg.performer || performerArg.user || ''
      if (!reason && (performerArg.reason || performerArg.notes)) {
        reason = performerArg.reason || performerArg.notes
      }
    } else {
      performer = String(performerArg || '')
    }
  }

  reason = reason.trim()
  performer = performer.trim()

  if (!reason) {
    return { success: false, error: 'سبب تسوية المخزون إلزامي ولا يمكن تركه فارغاً.' }
  }
  if (!performer) {
    return { success: false, error: 'اسم مسؤول التسوية / المنفذ إلزامي ولا يمكن تركه فارغاً.' }
  }

  const unit = lot.unit || 'كجم'
  const valCheck = validateUnitQuantity(newRemaining, unit, store.settings?.units)
  if (!valCheck.valid && Number(newRemaining) !== 0) {
    return { success: false, error: valCheck.error }
  }

  const newQty = Number(newRemaining)
  if (!Number.isFinite(newQty) || newQty < 0 || newQty > Number(lot.weight)) {
    return { success: false, error: 'الرصيد الفعلي يجب أن يكون رقماً بين 0 والوزن المستلم (' + number(lot.weight) + ' ' + unit + ')' }
  }

  const reservedMap = reservedRawQuantities(store.productionOrders || [])
  const reservedAmount = Number(reservedMap.get(lot.id) || 0)
  if (newQty < reservedAmount) {
    return { success: false, error: 'لا يمكن خفض الرصيد إلى ما دون الكمية المحجوزة حالياً لأوامر التصنيع النشطة (' + number(reservedAmount) + ' ' + unit + ')' }
  }

  const diff = Number((newQty - Number(lot.remaining)).toFixed(9))
  if (Math.abs(diff) < 0.0000001) {
    return { success: false, error: 'الرصيد المدخل مطابق للرصيد الحالي، لم يتم إجراء تسوية' }
  }

  const isSurplus = diff > 0
  const adjMovement = movementRow({
    type: isSurplus ? 'inventory_surplus' : 'inventory_deficit',
    typeLabel: isSurplus ? 'فائض تسوية جرد خام' : 'عجز تسوية جرد خام',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: Math.abs(diff),
    unit,
    reference: lot.batchNumber,
    note: (isSurplus ? 'فائض جرد: ' : 'عجز جرد: ') + reason + ' · المنفذ: ' + performer
  })

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.map(l => l.id === lotId ? { ...l, remaining: newQty } : l),
      movements: [adjMovement, ...store.movements]
    }
  }
}

/**
 * Stock inventory adjustment for finished lot
 * Strictly requires non-empty reason and performer directly in the production function.
 * Distinguishes surplus from deficit movements and prevents treating adjustments as disposals.
 */

export function disposeRawScrap(store, lotId, { quantity, reason, performer, approver = '', date, reference = '', notes = '' } = {}) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }

  if (!reason || !String(reason).trim()) {
    return { success: false, error: 'سبب إعدام الهالك إلزامي ولا يمكن تركه فارغاً.' }
  }
  if (!performer || !String(performer).trim()) {
    return { success: false, error: 'اسم منفذ عملية الإعدام إلزامي.' }
  }

  const numQty = Number(quantity)
  if (!Number.isFinite(numQty) || numQty <= 0) {
    return { success: false, error: 'كمية الإعدام يجب أن تكون رقماً موجباً أكبر من صفر.' }
  }

  const customUnits = store.settings?.units || []
  const unit = lot.unit || 'كجم'
  const unitCheck = validateUnitQuantity(numQty, unit, customUnits)
  if (!unitCheck.valid) {
    return { success: false, error: unitCheck.error }
  }

  if (Number(lot.remaining || 0) <= 0) {
    return { success: false, error: 'رصيد التشغيلة مستهلك بالفعل ولا يوجد رصيد للإعدام.' }
  }

  if (lot.status === 'rejected') {
    return { success: false, error: 'هذه التشغيلة مرفوضة من الجودة؛ يرجى استخدام مسار إعدام الخام المرفوض المخصص.' }
  }

  // Calculate non-reserved disposable quantity. Allows disposing both available and expired lots.
  const reservedMap = reservedRawQuantities(store.productionOrders || [])
  const reservedAmount = Number(reservedMap.get(lot.id) || 0)
  const disposableQuantity = Math.max(0, Number((Number(lot.remaining || 0) - reservedAmount).toFixed(9)))

  if (numQty > disposableQuantity + QUANTITY_EPSILON) {
    return {
      success: false,
      error: 'كمية الإعدام (' + number(numQty) + ') تتجاوز الرصيد المتاح غير المحجوز القابل للإعدام (' + number(disposableQuantity) + ' ' + unit + ').'
    }
  }

  const newRemaining = Math.max(0, Number((Number(lot.remaining) - numQty).toFixed(9)))
  const refCode = reference ? reference.trim() : makeCode('SCRAP', store.movements || [])

  const scrapMovement = movementRow({
    type: 'raw_scrap_disposal',
    typeLabel: 'إعدام هالك خامات',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: numQty,
    unit,
    reference: refCode,
    note: 'إعدام هالك: ' + reason.trim() +
      ' · المنفذ: ' + performer.trim() +
      (approver && approver.trim() ? ' · الاعتماد: ' + approver.trim() : '') +
      (notes && notes.trim() ? ' (' + notes.trim() + ')' : '')
  })

  const newStatus = newRemaining <= 0 ? 'consumed' : lot.status

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.map(l => l.id === lotId ? { ...l, remaining: newRemaining, status: newStatus } : l),
      movements: [scrapMovement, ...store.movements]
    },
    disposedQuantity: numQty
  }
}

/**
 * Scrap disposal for finished product lot
 * Requires positive quantity <= available remaining, mandatory reason and performer, optional approver.
 */

export function returnRejectedRawToSupplier(store, lotId, { quantity, supplierId, date, performer, reference = '', notes = '' } = {}) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }

  if (lot.status !== 'rejected') {
    return { success: false, error: 'لا يمكن إرجاع خامة للمورد إلا إذا كانت حالتها مرفوضة من الجودة.' }
  }

  if (!performer || !String(performer).trim()) {
    return { success: false, error: 'اسم منفذ عملية الإرجاع للمورد إلزامي.' }
  }

  const numQty = Number(quantity)
  if (!Number.isFinite(numQty) || numQty <= 0) {
    return { success: false, error: 'كمية الإرجاع يجب أن تكون رقماً موجباً أكبر من صفر.' }
  }

  const customUnits = store.settings?.units || []
  const unit = lot.unit || 'كجم'
  const unitCheck = validateUnitQuantity(numQty, unit, customUnits)
  if (!unitCheck.valid) {
    return { success: false, error: unitCheck.error }
  }

  if (numQty > Number(lot.remaining) + QUANTITY_EPSILON) {
    return {
      success: false,
      error: 'كمية الإرجاع (' + number(numQty) + ') تتجاوز رصيد الخامة المرفوضة المتبقي (' + number(lot.remaining) + ' ' + unit + ').'
    }
  }

  const targetSup = (store.suppliers || []).find(s => s.id === (supplierId || lot.supplierId))
  const supName = targetSup?.name || lot.supplierName || 'المورد'
  const newRemaining = Math.max(0, Number((Number(lot.remaining) - numQty).toFixed(9)))
  const refCode = reference ? reference.trim() : makeCode('RTS', store.movements || [])

  const retMovement = movementRow({
    type: 'raw_return_supplier',
    typeLabel: 'إرجاع خام مرفوض للمورد',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: numQty,
    unit,
    reference: refCode,
    note: 'إرجاع للمورد: ' + supName +
      ' · المنفذ: ' + performer.trim() +
      (notes && notes.trim() ? ' (' + notes.trim() + ')' : '')
  })

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.map(l => l.id === lotId ? { ...l, remaining: newRemaining } : l),
      movements: [retMovement, ...store.movements]
    },
    returnedQuantity: numQty
  }
}

/**
 * Dispose rejected raw material
 * Requires status to be rejected, valid positive quantity <= remaining, mandatory reason and performer.
 */

export function disposeRejectedRaw(store, lotId, { quantity, date, performer, approver = '', reason, reference = '', notes = '' } = {}) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }

  if (lot.status !== 'rejected') {
    return { success: false, error: 'هذا الإجراء مخصص للخام المرفوض فقط.' }
  }

  if (!reason || !String(reason).trim()) {
    return { success: false, error: 'سبب إعدام الخام المرفوض إلزامي.' }
  }
  if (!performer || !String(performer).trim()) {
    return { success: false, error: 'اسم منفذ عملية الإعدام إلزامي.' }
  }

  const numQty = Number(quantity)
  if (!Number.isFinite(numQty) || numQty <= 0) {
    return { success: false, error: 'كمية الإعدام يجب أن تكون رقماً موجباً أكبر من صفر.' }
  }

  const customUnits = store.settings?.units || []
  const unit = lot.unit || 'كجم'
  const unitCheck = validateUnitQuantity(numQty, unit, customUnits)
  if (!unitCheck.valid) {
    return { success: false, error: unitCheck.error }
  }

  if (numQty > Number(lot.remaining) + QUANTITY_EPSILON) {
    return {
      success: false,
      error: 'كمية الإعدام (' + number(numQty) + ') تتجاوز رصيد الخامة المرفوضة المتبقي (' + number(lot.remaining) + ' ' + unit + ').'
    }
  }

  const newRemaining = Math.max(0, Number((Number(lot.remaining) - numQty).toFixed(9)))
  const refCode = reference ? reference.trim() : makeCode('DISP-RAW', store.movements || [])

  const dispMovement = movementRow({
    type: 'raw_rejected_disposal',
    typeLabel: 'إعدام خام مرفوض',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: numQty,
    unit,
    reference: refCode,
    note: 'إعدام خام مرفوض: ' + reason.trim() +
      ' · المنفذ: ' + performer.trim() +
      (approver && approver.trim() ? ' · الاعتماد: ' + approver.trim() : '') +
      (notes && notes.trim() ? ' (' + notes.trim() + ')' : '')
  })

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.map(l => l.id === lotId ? { ...l, remaining: newRemaining } : l),
      movements: [dispMovement, ...store.movements]
    },
    disposedQuantity: numQty
  }
}

/**
 * Check if a QC decision correction is safe
 */

export function executeRawLotEditSave({ currentStore, lotId, editingData, updateFn, notifyFn, storageDriver }) {
  if (!editingData) {
    const err = 'لا توجد بيانات محددة للتعديل';
    if (typeof notifyFn === 'function') notifyFn(err, 'error');
    return { success: false, error: err, store: currentStore };
  }

  // Pre-validate edit against currentStore
  const preCheck = editRawLot(currentStore, lotId, editingData);
  if (!preCheck.success) {
    if (typeof notifyFn === 'function') notifyFn(preCheck.error, 'error');
    return { success: false, error: preCheck.error, store: currentStore };
  }

  // If a custom update function (like React state updater in App.jsx) is provided:
  if (typeof updateFn === 'function') {
    let operationError = null;
    const saveRes = updateFn(prev => {
      const r = editRawLot(prev, lotId, editingData);
      if (!r.success) {
        operationError = r.error;
        throw new Error(r.error);
      }
      return r.store;
    });

    if (!saveRes?.success) {
      const finalError = operationError || saveRes?.error || 'فشل حفظ التعديلات في التخزين المحلي';
      if (typeof notifyFn === 'function') notifyFn(finalError, 'error');
      return { success: false, error: finalError, store: currentStore };
    }

    if (typeof notifyFn === 'function') notifyFn('تم تحديث بيانات تشغيلة الخام بنجاح', 'success');
    return { success: true, store: saveRes.store };
  }

  // Direct transactional execution with storageDriver
  const opRes = editRawLot(currentStore, lotId, editingData);
  if (!opRes.success) {
    if (typeof notifyFn === 'function') notifyFn(opRes.error, 'error');
    return { success: false, error: opRes.error, store: currentStore };
  }

  const txRes = updateStoreTransactional(currentStore, () => opRes.store, storageDriver);
  if (!txRes.success) {
    if (typeof notifyFn === 'function') notifyFn(txRes.error, 'error');
    return { success: false, error: txRes.error, store: currentStore };
  }

  if (typeof notifyFn === 'function') notifyFn('تم تحديث بيانات تشغيلة الخام بنجاح', 'success');
  return { success: true, store: txRes.store };
}

/**
 * Activate a draft production order with strict FEFO reservation
 * Ensures rejected, blocked, and expired lots are never allocated or reserved.
 */

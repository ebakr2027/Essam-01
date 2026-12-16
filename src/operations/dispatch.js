import {
  daysUntil,
  finishedStatus,
  getEffectiveExpiryDate,
  isValidCalendarDate,
  makeCode,
  makeId,
  movementRow,
  number,
  todayISO,
  validateUnitQuantity
} from '../lib.js'
import {
  QUANTITY_EPSILON,
  validateWarehouseLocationLink
} from './shared.js'

export function adjustFinishedLotInventory(store, lotId, newRemaining, reasonOrOptions = '', performerArg = '') {
  const lot = (store.finishedLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة المنتج النهائي غير موجودة' }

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
  if (!Number.isFinite(newQty) || newQty < 0) {
    return { success: false, error: 'الرصيد الفعلي يجب أن يكون رقماً موجباً أو صفراً.' }
  }

  const diff = Number((newQty - Number(lot.remaining)).toFixed(9))
  if (Math.abs(diff) < 0.0000001) {
    return { success: false, error: 'الرصيد المدخل مطابق للرصيد الحالي، لم يتم إجراء تسوية' }
  }

  const isSurplus = diff > 0
  const adjMovement = movementRow({
    type: isSurplus ? 'inventory_surplus' : 'inventory_deficit',
    typeLabel: isSurplus ? 'فائض تسوية جرد منتج نهائي' : 'عجز تسوية جرد منتج نهائي',
    itemName: lot.productName,
    batchNumber: lot.batchNumber,
    quantity: Math.abs(diff),
    unit,
    reference: lot.batchNumber,
    note: (isSurplus ? 'فائض جرد: ' : 'عجز جرد: ') + reason.trim() + ' · المنفذ: ' + performer.trim()
  })

  return {
    success: true,
    store: {
      ...store,
      finishedLots: store.finishedLots.map(l => l.id === lotId ? { ...l, remaining: newQty } : l),
      movements: [adjMovement, ...store.movements]
    }
  }
}

/**
 * Scrap disposal for raw material lot
 * Requires positive quantity <= available non-reserved quantity, mandatory reason and performer, optional approver.
 * Strictly prevents negative balance or repeating operation.
 */

export function disposeFinishedScrap(store, lotId, { quantity, reason, performer, approver = '', date, reference = '', notes = '' } = {}) {
  const lot = (store.finishedLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة المنتج النهائي غير موجودة' }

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

  if (numQty > Number(lot.remaining) + QUANTITY_EPSILON) {
    return {
      success: false,
      error: 'كمية الإعدام (' + number(numQty) + ') تتجاوز الرصيد المتبقي المتاح (' + number(lot.remaining) + ' ' + unit + ').'
    }
  }

  const newRemaining = Math.max(0, Number((Number(lot.remaining) - numQty).toFixed(9)))
  const refCode = reference ? reference.trim() : makeCode('SCRAP-FIN', store.movements || [])

  const scrapMovement = movementRow({
    type: 'finished_scrap_disposal',
    typeLabel: 'إعدام هالك منتج نهائي',
    itemName: lot.productName,
    batchNumber: lot.batchNumber,
    quantity: numQty,
    unit,
    reference: refCode,
    note: 'إعدام هالك: ' + reason.trim() +
      ' · المنفذ: ' + performer.trim() +
      (approver && approver.trim() ? ' · الاعتماد: ' + approver.trim() : '') +
      (notes && notes.trim() ? ' (' + notes.trim() + ')' : '')
  })

  const newStatus = newRemaining <= 0 ? 'depleted' : lot.status

  return {
    success: true,
    store: {
      ...store,
      finishedLots: store.finishedLots.map(l => l.id === lotId ? { ...l, remaining: newRemaining, status: newStatus } : l),
      movements: [scrapMovement, ...store.movements]
    },
    disposedQuantity: numQty
  }
}

/**
 * Return rejected raw material to supplier
 * Requires status to be rejected, valid positive quantity <= remaining, mandatory performer.
 */

export function createDispatch(store, draft = {}) {
  const recipient = (store.distributors || []).find(d => d.id === draft.recipientId && d.active !== false)
  if (!recipient) return { success: false, error: 'اختر جهة توزيع نشطة' }

  let vehicleId = ''
  let vehiclePlateNumber = ''
  if (draft.vehicleId) {
    const veh = (store.vehicles || []).find(v => v.id === draft.vehicleId)
    if (!veh) return { success: false, error: 'المركبة المحددة غير موجودة' }
    if (veh.active === false) return { success: false, error: 'المركبة المختارة معطلة' }
    vehicleId = veh.id
    vehiclePlateNumber = veh.plateNumber
  }

  let representativeId = ''
  let representativeName = ''
  if (draft.representativeId) {
    const rep = (store.representatives || []).find(r => r.id === draft.representativeId)
    if (!rep) return { success: false, error: 'المندوب المحدد غير موجود' }
    if (rep.active === false) return { success: false, error: 'المندوب المختار معطل' }
    representativeId = rep.id
    representativeName = rep.name
  }

  const vehicleNumber = vehiclePlateNumber || (draft.vehicleNumber || '').trim()

  if (!draft.date || !isValidCalendarDate(draft.date) || draft.date > todayISO()) {
    return { success: false, error: 'أدخل تاريخ صرف صحيحاً تقويمياً وغير مستقبلي' }
  }

  const items = Array.isArray(draft.items) ? draft.items : []
  if (!items.length) {
    return { success: false, error: 'أضف تشغيلة واحدة على الأقل إلى الإذن' }
  }

  const customUnits = store.settings?.units || []
  const totalRequestedByLot = new Map()

  // Validate all items and enforce FEFO rules
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const lot = (store.finishedLots || []).find(l => l.id === item.finishedLotId)
    if (!lot) {
      return { success: false, error: 'تشغيلة المنتج النهائي المحددة في البند ' + (i + 1) + ' غير موجودة' }
    }
    if (item.productId && item.productId !== lot.productId) {
      return { success: false, error: 'المنتج المحدد في البند رقم ' + (i + 1) + ' لا يطابق الصنف الفعلي للتشغيلة [' + lot.batchNumber + '].' }
    }
    if (finishedStatus(lot) !== 'available') {
      return { success: false, error: 'التشغيلة [' + lot.batchNumber + '] منتهية الصلاحية أو غير متاحة للصرف' }
    }
    const itemQty = Number(item.quantity)
    if (!Number.isFinite(itemQty) || itemQty <= 0) {
      return { success: false, error: 'كمية الصرف في البند ' + (i + 1) + ' يجب أن تكون رقماً موجباً أكبر من صفر' }
    }
    const unitCheck = validateUnitQuantity(itemQty, lot.unit || 'كجم', customUnits)
    if (!unitCheck.valid) {
      return { success: false, error: 'البند ' + (i + 1) + ': ' + unitCheck.error }
    }
    if (lot.prodDate && draft.date < lot.prodDate) {
      return { success: false, error: 'تاريخ الصرف لا يمكن أن يسبق تاريخ إنتاج التشغيلة [' + lot.batchNumber + ']' }
    }

    const currentTotal = totalRequestedByLot.get(lot.id) || 0
    totalRequestedByLot.set(lot.id, Number((currentTotal + itemQty).toFixed(9)))

    // FEFO Check: does an older available lot exist for the exact same product?
    const lotExp = getEffectiveExpiryDate(lot) || ''
    const olderAvailableLots = (store.finishedLots || []).filter(l =>
      l.productId === lot.productId &&
      l.id !== lot.id &&
      finishedStatus(l) === 'available' &&
      Number(l.remaining) > 0 &&
      (getEffectiveExpiryDate(l) || '') < lotExp
    )

    if (olderAvailableLots.length > 0) {
      const reason = (item.fefoOverrideReason || draft.fefoOverrideReason || '').trim()
      if (!reason) {
        const oldest = olderAvailableLots.sort((a, b) => (getEffectiveExpiryDate(a) || '').localeCompare(getEffectiveExpiryDate(b) || ''))[0]
        const oldestExp = getEffectiveExpiryDate(oldest) || oldest.expiryDate
        return {
          success: false,
          error: 'توجد تشغيلة أقدم انتهاءً لهذا المنتج (' + oldest.batchNumber + ' تنتهي في ' + oldestExp + ')؛ يلزم تسجيل سبب إلزامي لتجاوز قاعدة الأقرب انتهاءً (FEFO).'
        }
      }
    }
  }

  // Validate aggregated total requested per lot against remaining stock
  for (const [lotId, totalNeeded] of totalRequestedByLot.entries()) {
    const lot = store.finishedLots.find(l => l.id === lotId)
    if (totalNeeded > Number(lot.remaining) + QUANTITY_EPSILON) {
      return {
        success: false,
        error: 'إجمالي الكمية المطلوبة للتشغيلة [' + lot.batchNumber + '] عبر البنود (' + number(totalNeeded) + ' ' + (lot.unit || 'كجم') + ') يتجاوز الرصيد المتاح (' + number(lot.remaining) + ' ' + (lot.unit || 'كجم') + ').'
      }
    }
  }

  const code = makeCode('DSP', store.dispatches || [])
  const dispatchRecord = {
    id: makeId('dsp'),
    code,
    recipientId: recipient.id,
    recipientName: recipient.name,
    recipientKind: recipient.kind,
    recipientPhone: recipient.phone || '',
    date: draft.date,
    vehicleId,
    vehiclePlateNumber: vehiclePlateNumber || vehicleNumber,
    vehicleNumber,
    representativeId,
    representativeName,
    note: (draft.note || '').trim(),
    items: items.map(it => ({ ...it })),
    fefoOverrideReason: (draft.fefoOverrideReason || '').trim(),
    createdAt: new Date().toISOString()
  }

  const updatedFinishedLots = (store.finishedLots || []).map(f => {
    const totalDeduction = totalRequestedByLot.get(f.id)
    if (!totalDeduction) return f
    const newRem = Math.max(0, Number((Number(f.remaining) - totalDeduction).toFixed(9)))
    const newStat = newRem <= 0 ? 'depleted' : f.status
    return { ...f, remaining: newRem, status: newStat }
  })

  const newMovements = items.map(it => {
    const override = (it.fefoOverrideReason || draft.fefoOverrideReason || '').trim()
    const enteredNote = it.enteredUnit && it.enteredUnit !== it.unit ? (' (' + it.enteredQty + ' ' + it.enteredUnit + ')') : ''
    const fefoNote = override ? (' [استثناء FEFO: ' + override + ']') : ''
    return movementRow({
      type: 'dispatch',
      typeLabel: 'صرف توزيع',
      itemName: it.productName,
      batchNumber: it.batchNumber,
      quantity: it.quantity,
      unit: it.unit || 'كجم',
      reference: code,
      note: recipient.name + enteredNote + fefoNote
    })
  })

  return {
    success: true,
    store: {
      ...store,
      finishedLots: updatedFinishedLots,
      dispatches: [dispatchRecord, ...(store.dispatches || [])],
      movements: [...newMovements, ...(store.movements || [])]
    },
    dispatch: dispatchRecord
  }
}

/**
 * Cancel dispatch safely and return quantities to finished lots (idempotent)
 * Strictly distinguishes cancelDispatch from partial distributor returns, and prevents
 * cancelling dispatches that have recorded distributor returns.
 */

export function cancelDispatch(store, dispatchId, reason = '') {
  const dispatch = (store.dispatches || []).find(d => d.id === dispatchId)
  if (!dispatch) return { success: false, error: 'إذن الصرف غير موجود' }
  if (dispatch.status === 'cancelled') {
    return { success: false, error: 'إذن الصرف ملغي بالفعل ولا يمكن إلغاؤه مرة أخرى منعاً لتكرار الأثر المخزني' }
  }

  const hasActiveReturns = (store.returns || []).some(r => r.dispatchId === dispatchId && r.status !== 'cancelled')
  if (hasActiveReturns) {
    return {
      success: false,
      error: 'لا يمكن إلغاء إذن الصرف لاقترانه بحركات مرتجعات مسجلة؛ استخدم دورة المرتجعات لإدارة الكميات.'
    }
  }

  const updatedFinishedLots = [...store.finishedLots]
  const reversalMovements = []

  for (const item of dispatch.items || []) {
    const lotIndex = updatedFinishedLots.findIndex(f => f.id === item.finishedLotId)
    if (lotIndex !== -1) {
      const targetLot = updatedFinishedLots[lotIndex]
      const newRemaining = Math.min(targetLot.quantity, Number((Number(targetLot.remaining || 0) + Number(item.quantity || 0)).toFixed(9)))
      const newStatus = targetLot.status === 'depleted' && newRemaining > 0 ? 'available' : targetLot.status
      updatedFinishedLots[lotIndex] = {
        ...targetLot,
        remaining: newRemaining,
        status: newStatus
      }

      reversalMovements.push(movementRow({
        type: 'dispatch_reversal',
        typeLabel: 'عكس إذن صرف',
        itemName: item.productName || targetLot.productName,
        batchNumber: item.batchNumber || targetLot.batchNumber,
        quantity: item.quantity,
        unit: targetLot.unit || item.unit || 'كجم',
        reference: dispatch.code,
        note: reason.trim() || 'إلغاء إذن الصرف واستعادة الرصيد للمخزن'
      }))
    }
  }

  const updatedDispatch = {
    ...dispatch,
    status: 'cancelled',
    cancelledAt: new Date().toISOString(),
    note: (dispatch.note ? dispatch.note + ' ' : '') + (reason.trim() ? '[إلغاء: ' + reason.trim() + ']' : '[تم إلغاء الإذن وعكس الكميات]')
  }

  return {
    success: true,
    store: {
      ...store,
      dispatches: store.dispatches.map(d => d.id === dispatchId ? updatedDispatch : d),
      finishedLots: updatedFinishedLots,
      movements: [...reversalMovements, ...store.movements]
    },
    dispatch: updatedDispatch
  }
}

/**
 * Record a distributor return of a finished product
 * Links return to original dispatch, lot, and quantity.
 * Enforces unreturned quantity boundary. Enters quarantine WITHOUT increasing available stock.
 */

export function recordFinishedReturn(store, returnData = {}) {
  const dispatch = (store.dispatches || []).find(d => d.id === returnData.dispatchId)
  if (!dispatch) return { success: false, error: 'إذن الصرف الأصلي غير موجود' }
  if (dispatch.status === 'cancelled') {
    return { success: false, error: 'إذن الصرف الأصلي ملغي بالفعل ولا يمكن تسجيل مرتجع عليه.' }
  }

  const dspItem = (dispatch.items || []).find(it => it.finishedLotId === returnData.finishedLotId)
  if (!dspItem) {
    return { success: false, error: 'التشغيلة المحددة غير مدرجة ضمن بنود إذن الصرف المشار إليه.' }
  }

  const lot = (store.finishedLots || []).find(l => l.id === returnData.finishedLotId)
  if (!lot) return { success: false, error: 'تشغيلة المنتج النهائي غير موجودة' }

  const numQty = Number(returnData.quantity)
  if (!Number.isFinite(numQty) || numQty <= 0) {
    return { success: false, error: 'الكمية المرتجعة يجب أن تكون رقماً موجباً أكبر من صفر.' }
  }

  const customUnits = store.settings?.units || []
  const unit = lot.unit || 'كجم'
  const unitCheck = validateUnitQuantity(numQty, unit, customUnits)
  if (!unitCheck.valid) {
    return { success: false, error: unitCheck.error }
  }

  // Calculate previously returned quantity for this exact dispatch and lot (summing across matching items if any)
  const matchingDspItems = (dispatch.items || []).filter(it => it.finishedLotId === lot.id)
  const totalDispatchedForLot = matchingDspItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0)

  const prevReturns = (store.returns || [])
    .filter(r => r.dispatchId === dispatch.id && r.finishedLotId === lot.id && r.status !== 'cancelled')
    .reduce((sum, r) => sum + Number(r.quantity), 0)

  const maxReturnable = Number((totalDispatchedForLot - prevReturns).toFixed(9))
  if (numQty > maxReturnable + QUANTITY_EPSILON) {
    return {
      success: false,
      error: 'الكمية المرتجعة (' + number(numQty) + ') تتجاوز الكمية المصروفة المتبقية القابلة للإرجاع (' + number(maxReturnable) + ' ' + unit + ').'
    }
  }

  if (!returnData.reason || !String(returnData.reason).trim()) {
    return { success: false, error: 'سبب إرجاع المنتج النهائي إلزامي.' }
  }
  const performer = (returnData.performer || returnData.receivedBy || '').trim()
  if (!performer) {
    return { success: false, error: 'اسم مسؤول استلام المرتجع / المنفذ إلزامي.' }
  }

  const retDate = returnData.date || returnData.returnDate || todayISO()
  if (!isValidCalendarDate(retDate)) {
    return { success: false, error: 'تاريخ استلام المرتجع غير صالح تقويمياً.' }
  }
  const code = makeCode('RET', store.returns || [])
  const returnRecord = {
    id: makeId('ret'),
    code,
    dispatchId: dispatch.id,
    dispatchCode: dispatch.code,
    distributorId: dispatch.recipientId,
    distributorName: dispatch.recipientName,
    finishedLotId: lot.id,
    batchNumber: lot.batchNumber,
    productId: lot.productId,
    productName: lot.productName,
    quantity: numQty,
    unit: lot.unit || 'كجم',
    enteredQty: returnData.enteredQty ? Number(returnData.enteredQty) : numQty,
    enteredUnit: returnData.enteredUnit || lot.unit || 'كجم',
    date: retDate,
    returnDate: retDate,
    reason: returnData.reason.trim(),
    performer,
    receivedBy: performer,
    notes: (returnData.notes || '').trim(),
    status: 'quarantine', // Enters quarantine!
    qcDecision: null,     // Pending QC inspection!
    qcInspector: null,
    qcDate: null,
    qcNotes: '',
    createdAt: new Date().toISOString()
  }

  // Record movement in quarantine without increasing available stock
  const returnMovement = movementRow({
    type: 'return_received',
    typeLabel: 'استلام مرتجع توزيع',
    itemName: lot.productName,
    batchNumber: lot.batchNumber,
    quantity: numQty,
    unit: lot.unit || 'كجم',
    reference: code,
    note: 'مرتجع بالحجر من ' + dispatch.recipientName + ' (إذن ' + dispatch.code + '): ' + returnRecord.reason + ' · المنفذ: ' + returnRecord.performer
  })

  return {
    success: true,
    store: {
      ...store,
      returns: [returnRecord, ...(store.returns || [])],
      movements: [returnMovement, ...(store.movements || [])]
    },
    returnRecord
  }
}

/**
 * Perform QC inspection on a returned finished lot
 * Restocking is only allowed if not expired. Rejection or disposal logs separate movements without stock increase.
 */

export function inspectFinishedReturn(store, returnId, opts = {}) {
  const returnRecord = (store.returns || []).find(r => r.id === returnId)
  if (!returnRecord) return { success: false, error: 'سجل المرتجع غير موجود' }
  if (returnRecord.status !== 'quarantine') {
    return { success: false, error: 'تم اتخاذ قرار جودة على هذا المرتجع مسبقاً (' + returnRecord.status + ').' }
  }

  const inspector = (opts.inspector || opts.qcInspector || '').trim()
  if (!inspector) {
    return { success: false, error: 'اسم مسؤول فحص الجودة إلزامي.' }
  }

  const rawDecision = String(opts.decision || opts.action || opts.qcDecision || '').trim().toLowerCase()
  let normalizedDecision = rawDecision
  if (['restock', 'accept', 'accepted', 'available', 'مقبول'].includes(rawDecision)) {
    normalizedDecision = 'accept'
  } else if (['dispose', 'disposal', 'disposed', 'إعدام', 'اعدام'].includes(rawDecision)) {
    normalizedDecision = 'disposal'
  } else if (['reject', 'rejected', 'مرفوض'].includes(rawDecision)) {
    normalizedDecision = 'rejected'
  }

  const validDecisions = ['accept', 'available', 'rejected', 'disposal']
  if (!validDecisions.includes(normalizedDecision)) {
    return { success: false, error: 'قرار الجودة غير صالح؛ يجب أن يكون: قبول/إعادة للمخزون أو رفض أو إعدام.' }
  }

  const lot = (store.finishedLots || []).find(l => l.id === returnRecord.finishedLotId)
  if (!lot) return { success: false, error: 'تشغيلة المنتج النهائي المرتبطة بالمرتجع غير موجودة' }

  const isAccept = normalizedDecision === 'accept' || normalizedDecision === 'available'
  const isReject = normalizedDecision === 'rejected'
  const isDispose = normalizedDecision === 'disposal'

  const notes = (opts.notes || opts.qcNotes || '').trim()
  if ((isReject || isDispose) && !notes) {
    return { success: false, error: 'سبب ' + (isReject ? 'رفض' : 'إعدام') + ' المرتجع إلزامي.' }
  }

  if (isAccept) {
    // Prohibit restocking if expired or missing effective expiry
    const effectiveExpiry = getEffectiveExpiryDate(lot)
    if (!effectiveExpiry || !isValidCalendarDate(effectiveExpiry) || daysUntil(effectiveExpiry) < 0) {
      return {
        success: false,
        error: 'لا يمكن إعادة تشغيلة منتهية الصلاحية أو غير صالحة التاريخ إلى المخزون المتاح؛ يجب رفض المرتجع أو إعدامه.'
      }
    }

    const newRemaining = Number((Number(lot.remaining || 0) + Number(returnRecord.quantity)).toFixed(9))
    const updatedLot = {
      ...lot,
      remaining: newRemaining,
      status: lot.status === 'depleted' && newRemaining > 0 ? 'available' : lot.status
    }

    const updatedReturn = {
      ...returnRecord,
      status: 'restocked',
      qcDecision: 'accepted',
      qcInspector: inspector,
      qcDate: new Date().toISOString(),
      qcNotes: notes
    }

    const restockMovement = movementRow({
      type: 'return_restock',
      typeLabel: 'إعادة مرتجع للمخزون',
      itemName: lot.productName,
      batchNumber: lot.batchNumber,
      quantity: returnRecord.quantity,
      unit: lot.unit || 'كجم',
      reference: returnRecord.code,
      note: 'اعتماد جودة وإعادة للمخزون بواسطة: ' + inspector + (notes ? ' - ' + notes : '')
    })

    return {
      success: true,
      store: {
        ...store,
        finishedLots: store.finishedLots.map(l => l.id === lot.id ? updatedLot : l),
        returns: store.returns.map(r => r.id === returnId ? updatedReturn : r),
        movements: [restockMovement, ...(store.movements || [])]
      },
      returnRecord: updatedReturn
    }
  }

  // Reject or Dispose
  const finalStatus = isReject ? 'rejected' : 'disposed'
  const updatedReturn = {
    ...returnRecord,
    status: finalStatus,
    qcDecision: normalizedDecision === 'disposal' ? 'disposed' : normalizedDecision,
    qcInspector: inspector,
    qcDate: new Date().toISOString(),
    qcNotes: notes
  }

  const dispositionMovement = movementRow({
    type: isReject ? 'return_rejected' : 'return_disposal',
    typeLabel: isReject ? 'رفض مرتجع توزيع' : 'إعدام مرتجع توزيع',
    itemName: lot.productName,
    batchNumber: lot.batchNumber,
    quantity: returnRecord.quantity,
    unit: lot.unit || 'كجم',
    reference: returnRecord.code,
    note: (isReject ? 'رفض مرتجع: ' : 'إعدام مرتجع: ') + notes + ' · الفاحص: ' + inspector
  })

  return {
    success: true,
    store: {
      ...store,
      returns: store.returns.map(r => r.id === returnId ? updatedReturn : r),
      movements: [dispositionMovement, ...(store.movements || [])]
    },
    returnRecord: updatedReturn
  }
}

/**
 * Check if a master entity (supplier, material, distributor, product) can be deleted
 */

export function editFinishedLot(store, lotId, changes = {}) {
  const lot = (store.finishedLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة المنتج النهائي غير موجودة' }

  let warehouseId = changes.warehouseId !== undefined ? (changes.warehouseId || '') : (lot.warehouseId || '')
  let locationId = changes.locationId !== undefined ? (changes.locationId || '') : (lot.locationId || '')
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
      finishedLots: store.finishedLots.map(l => l.id === lotId ? updatedLot : l)
    },
    lot: updatedLot
  }
}

/**
 * Helper to resolve rawTrace with backward compatibility for legacy production orders
 * Priority:
 * 1. finishedLot.rawTrace (preferred source when present and non-empty)
 * 2. productionOrder.rawTrace (fallback compatibility when lot.rawTrace is empty/missing)
 * 3. [] (when absent in both)
 */

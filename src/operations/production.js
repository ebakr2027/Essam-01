import {
  addDays,
  availableRawQuantity,
  isCountUnit,
  convertQuantity,
  getEffectiveExpiryDate,
  makeCode,
  makeId,
  movementRow,
  number,
  rawStatus,
  reservedRawQuantities,
  todayISO
} from '../lib.js'
import {
  QUANTITY_EPSILON,
  roundKg,
  validateWarehouseLocationLink
} from './shared.js'

export function calculateOrderRecipeRequirements(recipeSnapshot, orderQuantity, productUnit = 'كجم', weightPerUnitKg = null, db = { materials: [], rawLots: [] }, reserved = new Map()) {
  const isDiscrete = isCountUnit(productUnit, db.settings?.units)
  let weightBasisKg = Number(orderQuantity || 0)

  if (isDiscrete) {
    const w = Number(weightPerUnitKg)
    if (!Number.isFinite(w) || w <= 0) {
      throw new Error('المنتج النهائي الذي يُدار بالعبوة أو القطعة يحتاج إلى تحديد وزن الوحدة بالكيلوجرام (weightPerUnitKg) لحساب الوصفة بدقة.')
    }
    weightBasisKg = Number(orderQuantity || 0) * w
  }

  const grouped = new Map()
  for (const row of recipeSnapshot || []) {
    if (!row.materialId) continue
    const material = (db.materials || []).find(entry => entry.id === row.materialId)
    const matBaseUnit = material?.baseUnit || material?.unit || 'كجم'
    const rowUnit = row.unit || matBaseUnit

    const neededInRowUnit = weightBasisKg * Number(row.qtyPer100 || 0) / 100
    if (neededInRowUnit <= 0) continue

    let neededInMatUnit = neededInRowUnit
    if (rowUnit !== matBaseUnit) {
      const conv = convertQuantity({
        quantity: neededInRowUnit,
        fromUnit: rowUnit,
        toUnit: matBaseUnit,
        itemConversions: material?.conversions || [], density: material?.density, customUnits: db.settings?.units
      })
      if (!conv.success) {
        throw new Error('فشل تحويل كمية الوصفة للخامة [' + (material?.name || row.materialId) + '] من [' + rowUnit + '] إلى [' + matBaseUnit + ']: ' + conv.error)
      }
      neededInMatUnit = conv.quantity
    }

    const current = grouped.get(row.materialId) || { materialId: row.materialId, required: 0 }
    current.required += neededInMatUnit
    grouped.set(row.materialId, current)
  }

  return [...grouped.values()].map(item => {
    const material = (db.materials || []).find(entry => entry.id === item.materialId)
    const lots = (db.rawLots || []).filter(lot => lot.materialId === item.materialId)
    const available = lots.reduce((sum, lot) => sum + (availableRawQuantity(lot, reserved) || 0), 0)
    const required = roundKg(item.required)
    const unit = material?.baseUnit || material?.unit || 'كجم'
    return {
      ...item,
      materialName: material?.name || lots[0]?.materialName || 'خامة غير معرفة',
      unit,
      required,
      available: roundKg(available),
      enough: available + QUANTITY_EPSILON >= required
    }
  })
}

/**
 * Check if all mandatory stages of a production order are completed
 */

export function checkOrderStagesCompletion(order) {
  const isNewWorkflow = order.hasStageWorkflow === true || (order.workflowVersion !== undefined && order.workflowVersion >= 2)
  const stages = Array.isArray(order.stages) ? order.stages : []

  if (!stages.length) {
    if (isNewWorkflow) {
      return {
        canComplete: false,
        pendingMandatory: ['لا يحتوي الأمر الجديد على مراحل تصنيع معرّفة؛ يُشترط توثيق مراحل التشغيل قبل إكمال التصنيع.']
      }
    }
    // Legacy orders without stages are allowed
    return { canComplete: true, pendingMandatory: [], isLegacy: true }
  }

  const pendingMandatory = []
  for (const stage of stages) {
    const isMandatory = stage.isMandatory !== false
    if (isMandatory && stage.status !== 'completed') {
      pendingMandatory.push(stage.name || ('مرحلة ' + (stage.order || '')))
    }
  }

  return {
    canComplete: pendingMandatory.length === 0,
    pendingMandatory,
    isLegacy: false
  }
}

/**
 * Update an order's stage status, timing, measurements, and notes
 */

export function updateOrderStage(store, orderId, stageId, updates = {}) {
  const order = (store.productionOrders || []).find(o => o.id === orderId)
  if (!order) return { success: false, error: 'أمر التصنيع غير موجود' }
  if (order.status === 'completed') {
    return { success: false, error: 'لا يمكن تعديل مراحل أمر تصنيع مكتمل.' }
  }

  const stages = Array.isArray(order.stages) ? order.stages : []
  const stageIndex = stages.findIndex(s => s.id === stageId)
  if (stageIndex === -1) return { success: false, error: 'مرحلة التصنيع غير موجودة بالأمر' }

  const currentStage = stages[stageIndex]

  // Sequential stage enforcement: preceding stages must be completed or skipped
  if (updates.status === 'in_progress' || updates.status === 'completed' || updates.status === 'skipped') {
    const sorted = [...stages].sort((a, b) => Number(a.order || 0) - Number(b.order || 0))
    const currentIdx = sorted.findIndex(s => s.id === stageId)
    if (currentIdx > 0) {
      for (let i = 0; i < currentIdx; i++) {
        const prevStage = sorted[i]
        if (prevStage.status !== 'completed' && prevStage.status !== 'skipped') {
          return {
            success: false,
            error: 'لا يمكن بدء أو تنفيذ المرحلة [' + (currentStage.name || ('مرحلة ' + currentStage.order)) + '] قبل إتمام أو تجاوز المرحلة السابقة [' + (prevStage.name || ('مرحلة ' + prevStage.order)) + ']. يرجى الالتزام بتسلسل مراحل التشغيل المعرّف للمنتج.'
          }
        }
      }
    }
  }

  // If attempting to skip
  if (updates.status === 'skipped') {
    if (currentStage.isMandatory !== false) {
      return { success: false, error: 'لا يمكن تجاوز مرحلة إلزامية في خطة تصنيع هذا المنتج.' }
    }
    const skipReason = (updates.skipReason || '').trim()
    if (!skipReason) {
      return { success: false, error: 'يجب تسجيل سبب تجاوز المرحلة الاختيارية.' }
    }
  }

  const updatedStage = {
    ...currentStage,
    status: updates.status || currentStage.status,
    startTime: updates.startTime !== undefined ? updates.startTime : currentStage.startTime,
    endTime: updates.endTime !== undefined ? updates.endTime : currentStage.endTime,
    notes: updates.notes !== undefined ? (updates.notes || '').trim() : currentStage.notes,
    skipReason: updates.skipReason !== undefined ? (updates.skipReason || '').trim() : currentStage.skipReason,
    measurements: Array.isArray(updates.measurements) ? updates.measurements : (currentStage.measurements || [])
  }

  const updatedStages = [...stages]
  updatedStages[stageIndex] = updatedStage

  const updatedOrder = {
    ...order,
    stages: updatedStages
  }

  return {
    success: true,
    store: {
      ...store,
      productionOrders: store.productionOrders.map(o => o.id === orderId ? updatedOrder : o)
    },
    order: updatedOrder,
    stage: updatedStage
  }
}

/**
 * Add a custom measurement to an order stage
 */

export function addStageMeasurement(store, orderId, stageId, measurement = {}) {
  const name = (measurement.name || '').trim()
  if (!name) return { success: false, error: 'اكتب اسم القياس (مثال: درجة حرارة، لزوجة)' }
  const value = String(measurement.value !== undefined ? measurement.value : '').trim()
  if (!value) return { success: false, error: 'أدخل قيمة القياس' }
  const unit = (measurement.unit || '').trim()

  const order = (store.productionOrders || []).find(o => o.id === orderId)
  if (!order) return { success: false, error: 'أمر التصنيع غير موجود' }

  const stages = Array.isArray(order.stages) ? order.stages : []
  const stage = stages.find(s => s.id === stageId)
  if (!stage) return { success: false, error: 'مرحلة التصنيع غير موجودة' }

  const currentMeasurements = Array.isArray(stage.measurements) ? stage.measurements : []
  const newMeas = {
    id: makeId('meas'),
    name,
    value,
    unit,
    recordedAt: new Date().toISOString()
  }

  return updateOrderStage(store, orderId, stageId, {
    measurements: [...currentMeasurements, newMeas]
  })
}

/**
 * Cancel a production order.
 * Computational reservation is released, but stages execution history is strictly preserved.
 */

export function cancelProductionOrder(store, orderId, notes = '') {
  const order = (store.productionOrders || []).find(o => o.id === orderId)
  if (!order) return { success: false, error: 'أمر التصنيع غير موجود' }
  if (order.status === 'cancelled') return { success: false, error: 'أمر التصنيع ملغي بالفعل ولا يمكن إلغاؤه مرة أخرى' }
  if (order.status === 'completed') {
    return { success: false, error: 'لا يمكن إلغاء أمر تصنيع مكتمل لأن الخامات استُهلكت وسُجل المنتج النهائي في المخزون' }
  }

  const releaseMovements = order.status === 'active'
    ? (order.reservations || []).map(item => movementRow({
        type: 'reservation_release',
        typeLabel: 'تحرير حجز خام',
        itemName: item.materialName,
        batchNumber: item.batchNumber,
        quantity: item.quantity,
        unit: item.unit || 'كجم',
        reference: order.code,
        note: (notes.trim() || 'إلغاء أمر التصنيع') + ' (' + order.productName + ')'
      }))
    : []

  const updatedOrder = {
    ...order,
    status: 'cancelled',
    cancelledAt: new Date().toISOString(),
    notes: (order.notes ? order.notes + ' ' : '') + (notes.trim() ? '[إلغاء: ' + notes.trim() + ']' : '[تم إلغاء الأمر وتحرير الحجوزات]')
    // Stages history is strictly kept intact
  }

  return {
    success: true,
    store: {
      ...store,
      productionOrders: store.productionOrders.map(o => o.id === orderId ? updatedOrder : o),
      movements: [...releaseMovements, ...store.movements]
    },
    order: updatedOrder
  }
}

/**
 * Delete draft production order
 */

/**
 * Complete an active production order idempotently.
 * Checks stages completion, deducts consumed raw materials once,
 * creates finished lot once, and records movements with accurate units.
 */

export function completeProductionOrder(store, orderId, completionData = {}) {
  const order = (store.productionOrders || []).find(o => o.id === orderId)
  if (!order) return { success: false, error: 'أمر التصنيع غير موجود' }
  if (order.status === 'completed') {
    return { success: false, error: 'أمر التصنيع مكتمل بالفعل ولا يمكن إعادة إكماله مرة أخرى' }
  }
  if (order.status !== 'active') {
    return { success: false, error: 'لا يمكن إكمال أمر تصنيع غير نشط' }
  }

  // 1. Check destination warehouse and location
  let warehouseId = completionData.warehouseId || completionData.targetWarehouseId || ''
  let locationId = completionData.locationId || completionData.targetLocationId || ''
  const linkCheck = validateWarehouseLocationLink(store, warehouseId, locationId)
  if (!linkCheck.valid) {
    return { success: false, error: linkCheck.error }
  }

  // 2. Check stages completion
  const stagesCheck = checkOrderStagesCompletion(order)
  if (!stagesCheck.canComplete) {
    return {
      success: false,
      error: 'لا يمكن إكمال التصنيع قبل إتمام جميع المراحل الإلزامية: ' + stagesCheck.pendingMandatory.join('، ')
    }
  }

  // 3. Check reservations
  const reservations = Array.isArray(order.reservations) ? order.reservations : []
  if (!reservations.length) {
    return { success: false, error: 'لا توجد خامات محجوزة لهذا الأمر' }
  }

  const allocationTotals = new Map()
  for (const item of reservations) {
    allocationTotals.set(item.rawLotId, (allocationTotals.get(item.rawLotId) || 0) + Number(item.quantity || 0))
  }

  // Check that all raw lots have enough remaining
  for (const [rawLotId, needed] of allocationTotals.entries()) {
    const lot = (store.rawLots || []).find(l => l.id === rawLotId)
    if (!lot) return { success: false, error: 'تشغيلة خام محجوزة غير موجودة' }
    if (Number(lot.remaining || 0) < needed - 0.0001) {
      return { success: false, error: 'رصيد التشغيلة الخام ' + lot.batchNumber + ' غير كافٍ للاستهلاك' }
    }
    if (rawStatus(lot) !== 'available') {
      return { success: false, error: 'التشغيلة الخام المحجوزة [' + lot.batchNumber + '] غير متاحة للاستهلاك في التصنيع' }
    }
  }

  const rawTrace = reservations.map(item => ({
    rawLotId: item.rawLotId,
    batchNumber: item.batchNumber,
    materialId: item.materialId,
    materialName: item.materialName,
    supplierName: item.supplierName,
    used: Number(item.quantity),
    unit: item.unit || 'كجم'
  }))

  const finishedLotId = completionData.finishedLotId || makeId('fin')
  const shelfDays = Number(order.productShelfDays || 90)
  const expiryDate = addDays(order.productionDate, shelfDays)
  let warehouseName = completionData.warehouseName || ''
  let locationName = completionData.locationName || ''
  if (warehouseId && !warehouseName) {
    const wh = (store.warehouses || []).find(w => w.id === warehouseId)
    if (wh) warehouseName = wh.name
  }
  if (locationId && !locationName) {
    const loc = (store.storageLocations || []).find(l => l.id === locationId)
    if (loc) locationName = loc.name
  }
  const locationText = completionData.location !== undefined && completionData.location !== ''
    ? completionData.location
    : (locationName || '')

  const finishedLot = {
    id: finishedLotId,
    batchNumber: order.code,
    productId: order.productId,
    productName: order.productName,
    quantity: Number(order.quantity),
    remaining: Number(order.quantity),
    unit: order.unit || 'كجم',
    weightPerUnitKg: order.weightPerUnitKg || null,
    prodDate: order.productionDate,
    shelfDays,
    expiryDate,
    storageType: order.productStorageType || 'حسب تعليمات المورد',
    status: 'available',
    warehouseId,
    locationId,
    warehouseName,
    locationName,
    location: locationText,
    rawTrace,
    notes: order.notes || ''
  }

  const now = completionData.completedAt || new Date().toISOString()
  const consumptionMovements = rawTrace.map(item => movementRow({
    type: 'consumption',
    typeLabel: 'استهلاك تصنيع',
    itemName: item.materialName,
    batchNumber: item.batchNumber,
    quantity: item.used,
    unit: item.unit || 'كجم',
    reference: order.code,
    note: order.productName
  }))

  const newRawLots = store.rawLots.map(lot => {
    const amount = allocationTotals.get(lot.id)
    if (!amount) return lot
    return { ...lot, remaining: Math.max(0, roundKg(Number(lot.remaining || 0) - amount)) }
  })

  const prodMove = movementRow({
    type: 'production',
    typeLabel: 'إنتاج منتج نهائي',
    itemName: order.productName,
    batchNumber: order.code,
    quantity: Number(order.quantity),
    unit: order.unit || 'كجم',
    reference: order.code,
    note: 'تشغيلة تامة الصنع'
  })

  const updatedOrder = {
    ...order,
    status: 'completed',
    completedAt: now,
    expiryDate,
    rawTrace,
    finishedLotId
  }

  return {
    success: true,
    store: {
      ...store,
      rawLots: newRawLots,
      productionOrders: store.productionOrders.map(item => item.id === order.id ? updatedOrder : item),
      finishedLots: [finishedLot, ...(store.finishedLots || [])],
      movements: [...consumptionMovements, prodMove, ...(store.movements || [])]
    },
    order: updatedOrder,
    finishedLot
  }
}


export function deleteDraftOrder(store, orderId) {
  const order = (store.productionOrders || []).find(o => o.id === orderId)
  if (!order) return { success: false, error: 'أمر التصنيع غير موجود' }
  if (order.status !== 'draft') {
    return { success: false, error: 'لا يمكن حذف أمر تصنيع غير مسودة. استخدم الإلغاء إذا كان الأمر نشطاً.' }
  }

  return {
    success: true,
    store: {
      ...store,
      productionOrders: store.productionOrders.filter(o => o.id !== orderId)
    }
  }
}

/**
 * Create dispatch with strict FEFO verification
 * Sorts available lots nearest-expiry first; requires mandatory reason if newer lot chosen while older available.
 * Prohibits expired, blocked, or depleted lots from being dispatched.
 */

export function createProductionOrder(store, draft = {}) {
  const products = store.products || []
  const product = products.find(p => p.id === draft.productId && p.active !== false)
  if (!product) return { success: false, error: 'اختر منتجاً نشطاً له وصفة' }

  const qty = Number(draft.quantity)
  if (!Number.isFinite(qty) || qty <= 0) {
    return { success: false, error: 'كمية الإنتاج يجب أن تكون رقماً موجباً أكبر من صفر' }
  }

  const customUnits = store.settings?.units || []
  const isDiscrete = isCountUnit(product.baseUnit, customUnits)
  if (isDiscrete && !Number.isInteger(qty)) {
    return { success: false, error: 'كمية المنتج العدّي بوحدة [' + (product.baseUnit || '') + '] يجب أن تكون عدداً صحيحاً' }
  }

  if (isDiscrete && (!product.weightPerUnitKg || Number(product.weightPerUnitKg) <= 0)) {
    return { success: false, error: 'المنتج بالعبوة أو القطعة يتطلب تحديد وزن الوحدة بالكيلوجرام في بطاقة المنتج قبل إنشاء أمر التصنيع' }
  }

  if (!draft.productionDate || draft.productionDate > todayISO()) {
    return { success: false, error: 'أدخل تاريخ إنتاج صحيحاً غير مستقبلي' }
  }

  if (!product.recipe || !product.recipe.length) {
    return { success: false, error: 'لا يمكن تصنيع منتج بدون وصفة مكونات' }
  }

  // Strictly require product to have at least one manufacturing stage
  const productStages = Array.isArray(product.stages) ? product.stages : []
  if (productStages.length === 0) {
    return {
      success: false,
      error: 'لا يمكن إنشاء أمر تصنيع لمنتج لم تُعرّف له أي مرحلة تصنيع. يرجى التوجه لصفحة المنتجات وإضافة مرحلة تصنيع واحدة على الأقل للمنتج أولاً.'
    }
  }

  const code = makeCode('PRD', store.productionOrders || [])
  const stagesSnapshot = productStages.map((stg, idx) => ({
    id: makeId('stg'),
    name: stg.name,
    order: Number(stg.order || idx + 1),
    isMandatory: stg.isMandatory !== false,
    description: stg.description || '',
    status: 'pending',
    startTime: null,
    endTime: null,
    notes: '',
    skipReason: '',
    measurements: []
  }))

  const order = {
    id: makeId('ord'),
    code,
    batchNumber: code,
    productId: product.id,
    productName: product.name,
    quantity: qty,
    unit: product.baseUnit || 'كجم',
    weightPerUnitKg: product.weightPerUnitKg || null,
    productionDate: draft.productionDate,
    status: 'draft',
    notes: (draft.notes || '').trim(),
    recipeSnapshot: product.recipe.map(row => ({
      ...row,
      materialName: (store.materials || []).find(item => item.id === row.materialId)?.name || 'خامة غير معرفة',
      unit: row.unit || (store.materials || []).find(item => item.id === row.materialId)?.baseUnit || 'كجم'
    })),
    productShelfDays: Number(product.shelfDays),
    productStorageType: product.storageType,
    hasStageWorkflow: true,
    workflowVersion: 2,
    stages: stagesSnapshot,
    reservations: [],
    createdAt: new Date().toISOString()
  }

  return {
    success: true,
    store: {
      ...store,
      productionOrders: [order, ...(store.productionOrders || [])]
    },
    order
  }
}

/**
 * Executes raw lot editing transactionally, matching the exact UI workflow in RawInventory.jsx.
 * Guards against false success by validating candidate store, writing to storage before state commit,
 * and rejecting invalid/inconsistent weights or storage failures without modifying the current store.
 */

export function activateProductionOrder(store, orderId) {
  const order = (store.productionOrders || []).find(o => o.id === orderId)
  if (!order) return { success: false, error: 'أمر التصنيع غير موجود' }
  if (order.status !== 'draft') {
    return { success: false, error: 'أمر التصنيع ليس في حالة مسودة للتفعيل.' }
  }

  const reserved = reservedRawQuantities(store.productionOrders || [])
  const requirements = calculateOrderRecipeRequirements(
    order.recipeSnapshot,
    order.quantity,
    order.unit || 'كجم',
    order.weightPerUnitKg,
    store,
    reserved
  )

  const allocations = []
  const shortages = []

  for (const requirement of requirements) {
    let needed = requirement.required
    // FEFO: sort strictly by getEffectiveExpiryDate ascending among available lots
    const eligibleLots = (store.rawLots || [])
      .filter(lot => lot.materialId === requirement.materialId && rawStatus(lot) === 'available')
      .sort((a, b) => (getEffectiveExpiryDate(a) || '').localeCompare(getEffectiveExpiryDate(b) || ''))

    for (const lot of eligibleLots) {
      if (needed <= QUANTITY_EPSILON) break
      const free = availableRawQuantity(lot, reserved)
      if (free <= QUANTITY_EPSILON) continue
      const qty = roundKg(Math.min(free, needed))
      if (qty <= 0) continue

      allocations.push({
        rawLotId: lot.id,
        batchNumber: lot.batchNumber,
        materialId: lot.materialId,
        materialName: lot.materialName,
        supplierName: lot.supplierName,
        unit: lot.unit || requirement.unit || 'كجم',
        quantity: qty
      })
      needed = roundKg(needed - qty)
    }

    if (needed > QUANTITY_EPSILON) {
      shortages.push({ materialName: requirement.materialName, quantity: needed, unit: requirement.unit || 'كجم' })
    }
  }

  if (requirements.length === 0 || shortages.length > 0) {
    const missing = shortages.map(item => item.materialName + ': ' + number(item.quantity) + ' ' + item.unit).join('، ')
    return {
      success: false,
      error: 'لا تكفي الخامات المتاحة لتفعيل الأمر' + (missing ? '؛ العجز: ' + missing : '')
    }
  }

  const activatedAt = new Date().toISOString()
  const reserveMovements = allocations.map(item => movementRow({
    type: 'reservation',
    typeLabel: 'حجز خام لأمر تصنيع',
    itemName: item.materialName,
    batchNumber: item.batchNumber,
    quantity: item.quantity,
    unit: item.unit || 'كجم',
    reference: order.code,
    note: order.productName
  }))

  const updatedOrder = {
    ...order,
    status: 'active',
    reservations: allocations,
    activatedAt
  }

  return {
    success: true,
    store: {
      ...store,
      productionOrders: store.productionOrders.map(o => o.id === orderId ? updatedOrder : o),
      movements: [...reserveMovements, ...store.movements]
    },
    order: updatedOrder
  }
}

/**
 * Save supplier entity (add new or update existing)
 */

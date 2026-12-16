import {
  number
} from '../lib.js'
import { validateReferentialIntegrity } from '../backupMerge.js'

export function getEffectiveRawTrace(store, fin, linkedOrder) {
  if (Array.isArray(fin?.rawTrace) && fin.rawTrace.length > 0) {
    return {
      rawTrace: fin.rawTrace,
      source: 'lot',
      hasTrace: true
    }
  }
  const order = linkedOrder || (store?.productionOrders || []).find(o =>
    o.finishedLotId === fin?.id || (fin?.batchNumber && (o.code === fin.batchNumber || o.batchNumber === fin.batchNumber))
  )
  if (Array.isArray(order?.rawTrace) && order.rawTrace.length > 0) {
    return {
      rawTrace: order.rawTrace,
      source: 'order',
      hasTrace: true
    }
  }
  return {
    rawTrace: [],
    source: 'none',
    hasTrace: false
  }
}

/**
 * Forward Traceability: Raw lot to finished goods, dispatches and returns
 */

export function traceRawLot(store, rawLotIdOrBatch) {
  if (!store || !rawLotIdOrBatch) return { found: false, error: 'معرّف تشغيلة الخام غير صالح' }
  const rawId = String(rawLotIdOrBatch).trim()
  const lot = (store.rawLots || []).find(l => l.id === rawId || l.batchNumber === rawId || l.receiptNumber === rawId || l.certificateNumber === rawId)
  if (!lot) return { found: false, error: 'تشغيلة الخام غير موجودة في سجلات النظام' }

  const supplier = (store.suppliers || []).find(s => s.id === lot.supplierId)
  const material = (store.materials || []).find(m => m.id === lot.materialId)
  const warehouse = (store.warehouses || []).find(w => w.id === lot.warehouseId)
  const location = (store.storageLocations || []).find(l => l.id === lot.locationId)

  const supplierName = lot.supplierName || supplier?.name || '—'
  const materialName = lot.materialName || material?.name || '—'
  const warehouseName = lot.warehouseName || warehouse?.name || ''
  const locationName = lot.locationName || location?.name || lot.location || ''
  const unit = lot.unit || material?.baseUnit || material?.unit || 'كجم'

  // Find all finished lots that used this raw lot in production
  const outputs = (store.finishedLots || []).filter(fin => {
    const { rawTrace } = getEffectiveRawTrace(store, fin)
    return rawTrace.some(t => t.rawLotId === lot.id || (t.batchNumber && t.batchNumber === lot.batchNumber))
  }).map(fin => {
    const order = (store.productionOrders || []).find(o =>
      o.finishedLotId === fin.id || o.code === fin.batchNumber || o.batchNumber === fin.batchNumber
    )
    const { rawTrace, source: traceSource } = getEffectiveRawTrace(store, fin, order)
    const rawTraceItems = rawTrace.filter(t => t.rawLotId === lot.id || (t.batchNumber && t.batchNumber === lot.batchNumber))
    const usedAmount = rawTraceItems.reduce((sum, t) => sum + Number(t.used || 0), 0)

    const isLegacyOrder = !(order && Array.isArray(order.stages) && order.stages.length > 0)
    const stages = order && Array.isArray(order.stages) ? order.stages : []

    // Deliveries for this finished lot
    const deliveries = (store.dispatches || []).flatMap(dsp =>
      (dsp.items || [])
        .filter(it => it.finishedLotId === fin.id)
        .map(it => {
          const isCancelled = dsp.status === 'cancelled'
          const fefoOverrideReason = it.fefoOverrideReason || dsp.fefoOverrideReason || ''
          const vehicle = dsp.vehiclePlateNumber || dsp.vehicleNumber || ''
          const rep = dsp.representativeName || (store.representatives || []).find(r => r.id === dsp.representativeId)?.name || ''
          return {
            dispatchId: dsp.id,
            dispatchCode: dsp.code,
            date: dsp.date,
            recipientId: dsp.recipientId,
            recipientName: dsp.recipientName,
            recipientPhone: dsp.recipientPhone || '',
            quantity: Number(it.quantity || 0),
            unit: it.unit || fin.unit || 'كجم',
            vehiclePlateNumber: vehicle,
            vehicleNumber: dsp.vehicleNumber || vehicle,
            representativeId: dsp.representativeId || '',
            representativeName: rep,
            status: dsp.status || 'active',
            isCancelled,
            fefoOverrideReason,
            dispatch: dsp
          }
        })
    )

    // Returns for this finished lot
    const lotReturns = (store.returns || []).filter(r => r.finishedLotId === fin.id).map(r => ({
      id: r.id,
      code: r.code,
      dispatchId: r.dispatchId,
      dispatchCode: r.dispatchCode || '',
      distributorId: r.distributorId || '',
      distributorName: r.distributorName || '',
      quantity: Number(r.quantity || 0),
      unit: r.unit || fin.unit || 'كجم',
      date: r.date,
      reason: r.reason || '',
      performer: r.performer || r.receivedBy || '',
      qcDecision: r.qcDecision || null,
      qcInspector: r.qcInspector || null,
      status: r.status || 'quarantine',
      isCancelled: r.status === 'cancelled',
      isRestocked: r.status === 'restocked'
    }))

    const activeLotReturns = lotReturns.filter(r => !r.isCancelled)
    const cancelledLotReturns = lotReturns.filter(r => r.isCancelled)

    return {
      id: fin.id,
      batchNumber: fin.batchNumber,
      productId: fin.productId,
      productName: fin.productName,
      quantity: Number(fin.quantity || 0),
      remaining: Number(fin.remaining || 0),
      unit: fin.unit || 'كجم',
      prodDate: fin.prodDate,
      expiryDate: fin.expiryDate,
      storageType: fin.storageType || '',
      warehouseName: fin.warehouseName || '',
      locationName: fin.locationName || fin.location || '',
      usedRawAmount: usedAmount,
      rawUnit: unit,
      traceSource,
      order: order ? {
        id: order.id,
        code: order.code,
        productionDate: order.productionDate,
        status: order.status,
        stages,
        isLegacy: isLegacyOrder,
        stagesNote: isLegacyOrder ? 'سجل تصنيع قديم غير مفصل (لا توجد مراحل مسجلة)' : ''
      } : null,
      deliveries,
      returns: lotReturns,
      activeReturnsCount: activeLotReturns.length,
      cancelledReturnsCount: cancelledLotReturns.length,
      totalActiveReturnedQty: activeLotReturns.reduce((sum, r) => sum + r.quantity, 0),
      totalCancelledReturnedQty: cancelledLotReturns.reduce((sum, r) => sum + r.quantity, 0)
    }
  })

  // Calculate aggregated summaries
  const allDeliveries = outputs.flatMap(o => o.deliveries)
  const allReturns = outputs.flatMap(o => o.returns)

  const activeDeliveries = allDeliveries.filter(d => !d.isCancelled)
  const cancelledDeliveries = allDeliveries.filter(d => d.isCancelled)

  const activeReturns = allReturns.filter(r => !r.isCancelled)
  const cancelledReturns = allReturns.filter(r => r.isCancelled)

  const totalUsedInProduction = outputs.reduce((sum, o) => sum + o.usedRawAmount, 0)
  const totalActiveDispatchedQty = activeDeliveries.reduce((sum, d) => sum + d.quantity, 0)
  const totalCancelledDispatchedQty = cancelledDeliveries.reduce((sum, d) => sum + d.quantity, 0)

  const activeReturnsCount = activeReturns.length
  const cancelledReturnsCount = cancelledReturns.length
  const totalReturnsCount = activeReturns.length // actual active returns count
  const totalAllReturnsCount = allReturns.length
  const totalReturnedQty = activeReturns.reduce((sum, r) => sum + r.quantity, 0) // actual returned quantity excluding cancelled
  const totalCancelledReturnedQty = cancelledReturns.reduce((sum, r) => sum + r.quantity, 0)
  const totalRestockedQty = activeReturns.filter(r => r.isRestocked).reduce((sum, r) => sum + r.quantity, 0)
  const totalRejectedOrDisposedQty = activeReturns.filter(r => r.status === 'rejected' || r.status === 'disposed').reduce((sum, r) => sum + r.quantity, 0)

  return {
    found: true,
    lot: {
      ...lot,
      supplierName,
      materialName,
      warehouseName,
      locationName,
      unit,
      receivedQty: lot.receivedQty !== undefined ? lot.receivedQty : lot.weight,
      receivedUnit: lot.receivedUnit || lot.unit || 'كجم',
      baseUnit: lot.unit || material?.baseUnit || 'كجم',
      inventoryUnit: lot.unit || material?.baseUnit || 'كجم'
    },
    outputs,
    summary: {
      outputsCount: outputs.length,
      totalUsedInProduction,
      activeDispatchesCount: activeDeliveries.length,
      cancelledDispatchesCount: cancelledDeliveries.length,
      totalActiveDispatchedQty,
      totalCancelledDispatchedQty,
      activeReturnsCount,
      cancelledReturnsCount,
      totalReturnsCount,
      totalAllReturnsCount,
      totalReturnedQty,
      totalCancelledReturnedQty,
      totalRestockedQty,
      totalRejectedOrDisposedQty
    }
  }
}

/**
 * Reverse Traceability: Finished lot to raw materials, production orders, stages, dispatches and returns
 */

export function traceFinishedLot(store, finishedLotIdOrBatch) {
  if (!store || !finishedLotIdOrBatch) return { found: false, error: 'معرّف تشغيلة المنتج النهائي غير صالح' }
  const finId = String(finishedLotIdOrBatch).trim()
  const lot = (store.finishedLots || []).find(l =>
    l.id === finId ||
    l.batchNumber === finId ||
    (store.productionOrders || []).some(o => o.finishedLotId === l.id && (o.code === finId || o.id === finId))
  )
  if (!lot) return { found: false, error: 'تشغيلة المنتج النهائي غير موجودة في سجلات النظام' }

  const warehouse = (store.warehouses || []).find(w => w.id === lot.warehouseId)
  const location = (store.storageLocations || []).find(l => l.id === lot.locationId)
  const warehouseName = lot.warehouseName || warehouse?.name || ''
  const locationName = lot.locationName || location?.name || lot.location || ''
  const unit = lot.unit || 'كجم'

  // Production order & stages
  const order = (store.productionOrders || []).find(o =>
    o.finishedLotId === lot.id || o.code === lot.batchNumber || o.batchNumber === lot.batchNumber
  )
  const hasStages = Boolean(order && Array.isArray(order.stages) && order.stages.length > 0)
  const stages = hasStages ? order.stages : []
  const stagesNote = hasStages ? '' : 'سجل تصنيع قديم غير مفصل: تم تصنيع هذه التشغيلة قبل اعتماد توثيق مراحل التصنيع، ولا توجد مراحل مسجلة لها.'

  // Raw materials used in this finished lot (with backward compatibility fallback to productionOrder.rawTrace)
  const { rawTrace: effectiveRawTrace, hasTrace: hasRawTrace, source: traceSource } = getEffectiveRawTrace(store, lot, order)
  const rawMaterials = hasRawTrace
    ? effectiveRawTrace.map(t => {
        const rawLot = (store.rawLots || []).find(r => r.id === t.rawLotId || (t.batchNumber && r.batchNumber === t.batchNumber))
        return {
          rawLotId: t.rawLotId,
          batchNumber: t.batchNumber,
          materialId: t.materialId,
          materialName: t.materialName || (store.materials || []).find(m => m.id === t.materialId)?.name || '—',
          supplierName: t.supplierName || rawLot?.supplierName || '—',
          used: Number(t.used || 0),
          unit: t.unit || rawLot?.unit || 'كجم',
          receiptNumber: rawLot?.receiptNumber || '',
          certificateNumber: rawLot?.certificateNumber || '',
          receivedDate: rawLot?.receivedDate || '',
          prodDate: rawLot?.prodDate || '',
          expiryDate: rawLot?.expiryDate || '',
          status: rawLot?.status || '',
          isLotPresent: Boolean(rawLot)
        }
      })
    : []
  const rawTraceNote = hasRawTrace ? '' : 'سجل تصنيع قديم غير مفصل: لا توجد تفاصيل خامات مسجلة لهذه التشغيلة.'

  // Dispatches for this finished lot
  const deliveries = (store.dispatches || []).flatMap(dsp =>
    (dsp.items || [])
      .filter(it => it.finishedLotId === lot.id)
      .map(it => {
        const isCancelled = dsp.status === 'cancelled'
        const fefoOverrideReason = it.fefoOverrideReason || dsp.fefoOverrideReason || ''
        const vehicle = dsp.vehiclePlateNumber || dsp.vehicleNumber || ''
        const rep = dsp.representativeName || (store.representatives || []).find(r => r.id === dsp.representativeId)?.name || ''
        return {
          dispatchId: dsp.id,
          dispatchCode: dsp.code,
          date: dsp.date,
          recipientId: dsp.recipientId,
          recipientName: dsp.recipientName,
          recipientPhone: dsp.recipientPhone || '',
          quantity: Number(it.quantity || 0),
          unit: it.unit || lot.unit || 'كجم',
          vehiclePlateNumber: vehicle,
          vehicleNumber: dsp.vehicleNumber || vehicle,
          representativeId: dsp.representativeId || '',
          representativeName: rep,
          status: dsp.status || 'active',
          isCancelled,
          fefoOverrideReason,
          dispatch: dsp
        }
      })
  )

  // Returns for this finished lot
  const lotReturns = (store.returns || []).filter(r => r.finishedLotId === lot.id).map(r => ({
    id: r.id,
    code: r.code,
    dispatchId: r.dispatchId,
    dispatchCode: r.dispatchCode || '',
    distributorId: r.distributorId || '',
    distributorName: r.distributorName || '',
    quantity: Number(r.quantity || 0),
    unit: r.unit || lot.unit || 'كجم',
    date: r.date,
    reason: r.reason || '',
    performer: r.performer || r.receivedBy || '',
    qcDecision: r.qcDecision || null,
    qcInspector: r.qcInspector || null,
    status: r.status || 'quarantine',
    isCancelled: r.status === 'cancelled',
    isRestocked: r.status === 'restocked'
  }))

  const activeDeliveries = deliveries.filter(d => !d.isCancelled)
  const cancelledDeliveries = deliveries.filter(d => d.isCancelled)

  const activeReturns = lotReturns.filter(r => !r.isCancelled)
  const cancelledReturns = lotReturns.filter(r => r.isCancelled)

  const totalActiveDispatchedQty = activeDeliveries.reduce((sum, d) => sum + d.quantity, 0)
  const totalCancelledDispatchedQty = cancelledDeliveries.reduce((sum, d) => sum + d.quantity, 0)

  const activeReturnsCount = activeReturns.length
  const cancelledReturnsCount = cancelledReturns.length
  const totalReturnsCount = activeReturns.length // actual active returns count
  const totalAllReturnsCount = lotReturns.length
  const totalReturnedQty = activeReturns.reduce((sum, r) => sum + r.quantity, 0) // actual returned quantity excluding cancelled
  const totalCancelledReturnedQty = cancelledReturns.reduce((sum, r) => sum + r.quantity, 0)
  const totalRestockedQty = activeReturns.filter(r => r.isRestocked).reduce((sum, r) => sum + r.quantity, 0)
  const totalRejectedOrDisposedQty = activeReturns.filter(r => r.status === 'rejected' || r.status === 'disposed').reduce((sum, r) => sum + r.quantity, 0)

  return {
    found: true,
    lot: {
      ...lot,
      warehouseName,
      locationName,
      unit
    },
    order: order ? {
      id: order.id,
      code: order.code,
      productionDate: order.productionDate,
      status: order.status,
      stages,
      hasStages,
      stagesNote
    } : null,
    stages,
    hasStages,
    stagesNote,
    rawMaterials,
    hasRawTrace,
    traceSource,
    rawTraceNote,
    deliveries,
    returns: lotReturns,
    summary: {
      activeDispatchesCount: activeDeliveries.length,
      cancelledDispatchesCount: cancelledDeliveries.length,
      totalActiveDispatchedQty,
      totalCancelledDispatchedQty,
      activeReturnsCount,
      cancelledReturnsCount,
      totalReturnsCount,
      totalAllReturnsCount,
      totalReturnedQty,
      totalCancelledReturnedQty,
      totalRestockedQty,
      totalRejectedOrDisposedQty
    }
  }
}

/**
 * Bidirectional Traceability Search
 * Supports searching by raw lot, finished lot, receipt number, certificate number, dispatch code, supplier, product/material, or distributor name
 */

export function searchTraceability(store, query) {
  if (!store) return { query: '', rawLots: [], finishedLots: [] }
  const q = String(query || '').trim().toLowerCase()
  if (!q) return { query: '', rawLots: [], finishedLots: [] }

  const matchingRawLotIds = new Set()
  const matchingFinishedLotIds = new Set()

  // 1. Raw lots direct matches
  for (const raw of store.rawLots || []) {
    const supplier = (store.suppliers || []).find(s => s.id === raw.supplierId)
    const material = (store.materials || []).find(m => m.id === raw.materialId)
    const rawMatches = [
      raw.id,
      raw.batchNumber,
      raw.receiptNumber,
      raw.certificateNumber,
      raw.supplierName,
      supplier?.name,
      raw.materialName,
      material?.name,
      raw.notes
    ].filter(Boolean).join(' ').toLowerCase().includes(q)

    if (rawMatches) {
      matchingRawLotIds.add(raw.id)
    }
  }

  // 2. Dispatches direct matches (code, recipientName, phone, vehicle, representative)
  for (const dsp of store.dispatches || []) {
    const distributor = (store.distributors || []).find(d => d.id === dsp.recipientId)
    const rep = (store.representatives || []).find(r => r.id === dsp.representativeId)
    const dspMatches = [
      dsp.id,
      dsp.code,
      dsp.recipientName,
      distributor?.name,
      dsp.recipientPhone,
      dsp.vehiclePlateNumber,
      dsp.vehicleNumber,
      dsp.representativeName,
      rep?.name,
      dsp.notes,
      dsp.fefoOverrideReason
    ].filter(Boolean).join(' ').toLowerCase().includes(q)

    if (dspMatches) {
      for (const it of dsp.items || []) {
        if (it.finishedLotId) {
          matchingFinishedLotIds.add(it.finishedLotId)
        }
      }
    }
  }

  // 3. Returns direct matches (code, dispatchCode, distributorName, reason, performer)
  for (const ret of store.returns || []) {
    const distributor = (store.distributors || []).find(d => d.id === ret.distributorId)
    const retMatches = [
      ret.id,
      ret.code,
      ret.dispatchCode,
      ret.distributorName,
      distributor?.name,
      ret.reason,
      ret.performer,
      ret.receivedBy,
      ret.notes
    ].filter(Boolean).join(' ').toLowerCase().includes(q)

    if (retMatches && ret.finishedLotId) {
      matchingFinishedLotIds.add(ret.finishedLotId)
    }
  }

  // 4. Production orders direct matches (code, productName, rawTrace)
  for (const ord of store.productionOrders || []) {
    const product = (store.products || []).find(p => p.id === ord.productId)
    const rawTraceTerms = (ord.rawTrace || []).flatMap(t => [t.batchNumber, t.materialName, t.supplierName])
    const ordMatches = [
      ord.id,
      ord.code,
      ord.productName,
      product?.name,
      ord.batchNumber,
      ...rawTraceTerms
    ].filter(Boolean).join(' ').toLowerCase().includes(q)

    if (ordMatches) {
      if (ord.finishedLotId) {
        matchingFinishedLotIds.add(ord.finishedLotId)
      }
      for (const fin of store.finishedLots || []) {
        if (fin.batchNumber === ord.code || fin.batchNumber === ord.batchNumber) {
          matchingFinishedLotIds.add(fin.id)
        }
      }
      for (const t of ord.rawTrace || []) {
        if (t.rawLotId) matchingRawLotIds.add(t.rawLotId)
        else if (t.batchNumber) {
          const matchedRaw = (store.rawLots || []).find(r => r.batchNumber === t.batchNumber)
          if (matchedRaw) matchingRawLotIds.add(matchedRaw.id)
        }
      }
    }
  }

  // 5. Finished lots direct matches
  for (const fin of store.finishedLots || []) {
    const product = (store.products || []).find(p => p.id === fin.productId)
    const finMatches = [
      fin.id,
      fin.batchNumber,
      fin.productName,
      product?.name,
      fin.notes
    ].filter(Boolean).join(' ').toLowerCase().includes(q)

    if (finMatches) {
      matchingFinishedLotIds.add(fin.id)
    }
  }

  // 6. Bidirectional graph expansion:
  // Forward: from matched raw lots -> find all finished lots that used them (via lot.rawTrace or order.rawTrace)
  for (const fin of store.finishedLots || []) {
    const { rawTrace } = getEffectiveRawTrace(store, fin)
    const usedMatchedRaw = rawTrace.some(t =>
      matchingRawLotIds.has(t.rawLotId) || (store.rawLots || []).some(r => matchingRawLotIds.has(r.id) && r.batchNumber === t.batchNumber)
    )
    if (usedMatchedRaw) {
      matchingFinishedLotIds.add(fin.id)
    }
  }

  // Reverse: from matched finished lots -> find all raw lots that went into them (via lot.rawTrace or order.rawTrace)
  for (const finId of matchingFinishedLotIds) {
    const fin = (store.finishedLots || []).find(f => f.id === finId)
    if (fin) {
      const { rawTrace } = getEffectiveRawTrace(store, fin)
      for (const t of rawTrace) {
        if (t.rawLotId) {
          matchingRawLotIds.add(t.rawLotId)
        } else if (t.batchNumber) {
          const matchedRaw = (store.rawLots || []).find(r => r.batchNumber === t.batchNumber)
          if (matchedRaw) matchingRawLotIds.add(matchedRaw.id)
        }
      }
    }
  }

  // 7. Map to full trace models
  const rawLots = Array.from(matchingRawLotIds)
    .map(id => traceRawLot(store, id))
    .filter(res => res.found)

  const finishedLots = Array.from(matchingFinishedLotIds)
    .map(id => traceFinishedLot(store, id))
    .filter(res => res.found)

  return {
    query: q,
    rawLots,
    finishedLots
  }
}

/**
 * Validate Referential Integrity of Traceability Relations
 * Checks that all linked entities exist and have valid references
 */

export function validateTraceabilityIntegrity(store) {
  return validateReferentialIntegrity(store)
}

/**
 * ----------------------------------------------------
 * Operational Reports: Raw Inventory & Quality Reports
 * ----------------------------------------------------
 */

/**
 * Build Raw Inventory Report with support for receivedDate (and legacy receiptDate fallback)
 */



export function buildRawInventoryReport(db = {}, { search = '', fromDate = '', toDate = '' } = {}) {
  const rawLots = Array.isArray(db.rawLots) ? db.rawLots : []
  const q = String(search || '').trim().toLowerCase()

  return rawLots.filter(lot => {
    if (!lot) return false
    const matchSearch = !q || [
      lot.materialName,
      lot.batchNumber,
      lot.supplierName,
      lot.warehouseName
    ].filter(Boolean).join(' ').toLowerCase().includes(q)

    // Primary date field is receivedDate, fallback to receiptDate for legacy records
    const dateVal = lot.receivedDate || lot.receiptDate || ''
    const matchDate = (!fromDate || (dateVal && dateVal >= fromDate)) && (!toDate || (dateVal && dateVal <= toDate))

    return matchSearch && matchDate
  }).sort((a, b) => String(a.expiryDate || '').localeCompare(String(b.expiryDate || '')))
}

/**
 * Build Quality & Returns Report
 * Correctly maps actual system fields: qcDecision, qcInspector, qcDate, qcNotes, status
 * Supports: accepted, rejected, quarantined (محجوز), decision correction (تصحيح قرار)
 * Displays cancelled returns as 'ملغي (سجل تاريخي)' rather than 'معدم'
 */

export function buildQualityReturnsReport(db = {}, { search = '', fromDate = '', toDate = '' } = {}) {
  const q = String(search || '').trim().toLowerCase()

  // 1. Raw Lots QC Inspections
  const rawInspections = (db.rawLots || [])
    .filter(l => {
      if (!l) return false
      // Has explicit qcDecision, or has progressed past pending_qc status, or has legacy qcStatus
      return Boolean(
        l.qcDecision ||
        (l.status && l.status !== 'pending_qc') ||
        (l.qcStatus && l.qcStatus !== 'pending')
      )
    })
    .map(l => {
      // Determine raw decision label
      let decision = l.qcDecision || ''
      if (!decision) {
        if (l.status === 'available') decision = 'مقبول'
        else if (l.status === 'rejected') decision = 'مرفوض'
        else if (l.status === 'blocked') decision = 'محجوز'
        else if (l.qcStatus === 'accepted') decision = 'مقبول'
        else if (l.qcStatus === 'rejected') decision = 'مرفوض'
        else if (l.qcStatus === 'quarantine' || l.qcStatus === 'blocked') decision = 'محجوز'
        else decision = '—'
      }

      // Normalize English terms if any
      if (decision === 'accepted' || decision === 'available') decision = 'مقبول'
      else if (decision === 'rejected') decision = 'مرفوض'
      else if (decision === 'blocked' || decision === 'quarantine') decision = 'محجوز'

      // Detect decision correction
      const isCorrected = Boolean(
        (l.qcNotes && l.qcNotes.includes('[تصحيح]')) ||
        (db.movements || []).some(m =>
          m.type === 'qc_correction' && (
            (l.batchNumber && m.batchNumber === l.batchNumber) ||
            (l.receiptNumber && m.reference === l.receiptNumber) ||
            (l.id && m.reference === l.id)
          )
        )
      )
      const decisionDisplay = isCorrected ? `${decision} (تصحيح قرار)` : decision

      return {
        kind: 'raw',
        code: l.batchNumber || l.id,
        item: l.materialName || 'خام',
        date: l.qcDate || l.receivedDate || l.receiptDate || '',
        inspector: l.qcInspector || l.inspector || '—',
        decision: decisionDisplay,
        notes: l.qcNotes || l.notes || '—'
      }
    })

  // 2. Finished Goods Returns Inspections
  const returnsInspections = (db.returns || []).map(r => {
    if (!r) return null
    const isCancelled = r.status === 'cancelled' || r.isCancelled

    let decision = '—'
    if (isCancelled) {
      decision = 'ملغي (سجل تاريخي)'
    } else if (r.status === 'quarantine') {
      decision = 'حجر صحي'
    } else if (r.status === 'restocked') {
      decision = 'معاد للمخزون'
    } else if (r.status === 'rejected') {
      decision = 'مرفوض'
    } else if (r.status === 'disposed') {
      decision = 'معدم'
    } else if (r.qcDecision) {
      if (r.qcDecision === 'accepted' || r.qcDecision === 'accept') decision = 'معاد للمخزون'
      else if (r.qcDecision === 'rejected') decision = 'مرفوض'
      else if (r.qcDecision === 'disposed' || r.qcDecision === 'disposal') decision = 'معدم'
      else decision = r.qcDecision
    }

    return {
      kind: 'return',
      code: r.code || r.id,
      item: r.productName || 'منتج مرتجع',
      date: r.qcDate || r.date || '',
      inspector: r.qcInspector || r.receivedBy || '—',
      decision,
      notes: isCancelled ? (r.notes ? `ملغي: ${r.notes}` : 'سجل مرتجع ملغي (تراجع)') : (r.qcNotes || r.reason || '—')
    }
  }).filter(Boolean)

  return [...rawInspections, ...returnsInspections].filter(item => {
    const matchSearch = !q || [item.code, item.item, item.inspector, item.decision, item.notes]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q)

    const matchDate = (!fromDate || (item.date && item.date >= fromDate)) && (!toDate || (item.date && item.date <= toDate))
    return matchSearch && matchDate
  }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
}

/**
 * ----------------------------------------------------
 * Navigation Context Passing & Lifecycle Helpers
 * ----------------------------------------------------
 */


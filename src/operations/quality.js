import {
  movementRow,
  number,
  reservedRawQuantities
} from '../lib.js'
import {
  statusLabel
} from './shared.js'

export function checkQcDecisionCorrection(store, lotId, newDecision) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { canCorrect: false, reason: 'تشغيلة الخام غير موجودة' }

  if (['rejected', 'blocked', 'pending_qc'].includes(newDecision)) {
    const isConsumed = Number(lot.remaining) < Number(lot.weight)
    const reservedMap = reservedRawQuantities(store.productionOrders || [])
    const isReserved = (reservedMap.get(lot.id) || 0) > 0
    const isInTrace = (store.productionOrders || []).some(o => (o.rawTrace || []).some(t => t.rawLotId === lot.id)) ||
                      (store.finishedLots || []).some(f => (f.rawTrace || []).some(t => t.rawLotId === lot.id))

    const unit = lot.unit || 'كجم'
    if (isConsumed) {
      return {
        canCorrect: false,
        reason: 'لا يمكن تحويل التشغيلة إلى [' + statusLabel(newDecision) + '] لأن جزءاً من رصيدها استُهلك بالفعل في أوامر التصنيع (المتبقي ' + number(lot.remaining) + ' من ' + number(lot.weight) + ' ' + unit + '). الإجراء الآمن: راجع أوامر التصنيع المرتبطة وسجل إشعار عدم مطابقة تشغيلي أو تتبع استدعاء.'
      }
    }
    if (isReserved) {
      return {
        canCorrect: false,
        reason: 'لا يمكن تحويل التشغيلة إلى [' + statusLabel(newDecision) + '] لأنها محجوزة حالياً لأمر تصنيع نشط (' + number(reservedMap.get(lot.id)) + ' ' + unit + '). الإجراء الآمن: ألغِ أمر التصنيع أولاً لتحرير الحجز قبل تغيير قرار الجودة.'
      }
    }
    if (isInTrace) {
      return {
        canCorrect: false,
        reason: 'لا يمكن تحويل التشغيلة إلى [' + statusLabel(newDecision) + '] لأنها مسجلة في شجرة التتبع لمنتجات تم تصنيعها بالفعل.'
      }
    }
  }

  return { canCorrect: true }
}

/**
 * Correct a recorded QC decision safely without deleting historical movements
 */

export function correctQcDecision(store, lotId, { newDecision, inspector, notes = '' }) {
  const lot = (store.rawLots || []).find(l => l.id === lotId)
  if (!lot) return { success: false, error: 'تشغيلة الخام غير موجودة' }
  if (!inspector || !inspector.trim()) return { success: false, error: 'اكتب اسم مسؤول الفحص قبل اعتماد التصحيح' }
  if (!notes || !notes.trim()) return { success: false, error: 'اكتب سبب تصحيح قرار الجودة' }

  const check = checkQcDecisionCorrection(store, lotId, newDecision)
  if (!check.canCorrect) {
    return { success: false, error: check.reason }
  }

  const decisionLabel = newDecision === 'available' ? 'مقبول' : newDecision === 'rejected' ? 'مرفوض' : newDecision === 'blocked' ? 'محجوز' : 'تحت الفحص'
  const oldDecision = lot.qcDecision || 'تحت الفحص'

  const correctionMovement = movementRow({
    type: 'qc_correction',
    typeLabel: 'تصحيح قرار جودة',
    itemName: lot.materialName,
    batchNumber: lot.batchNumber,
    quantity: lot.remaining,
    unit: lot.unit || 'كجم',
    reference: lot.receiptNumber,
    note: 'تصحيح قرار من [' + oldDecision + '] إلى [' + decisionLabel + ']: ' + notes.trim() + ' (المسؤول: ' + inspector.trim() + ')'
  })

  const updatedLot = {
    ...lot,
    status: newDecision,
    qcDecision: newDecision === 'pending_qc' ? null : decisionLabel,
    qcInspector: inspector.trim(),
    qcDate: new Date().toISOString(),
    qcNotes: (lot.qcNotes ? lot.qcNotes + ' | ' : '') + '[تصحيح]: ' + notes.trim()
  }

  return {
    success: true,
    store: {
      ...store,
      rawLots: store.rawLots.map(l => l.id === lotId ? updatedLot : l),
      movements: [correctionMovement, ...store.movements]
    },
    lot: updatedLot
  }
}

/**
 * Calculate recipe raw material requirements for an order considering units and weight basis
 */

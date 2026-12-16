import React, { useEffect, useMemo, useState } from 'react'
import { ActionBanner, Badge, Button, Field, FieldGrid, Input, Modal, PageHeading, Panel, SearchBox, SectionTitle, Select, TabBar, TextArea, WorkflowBar } from '../components.jsx'
import { daysUntil, formatDate, getEffectiveExpiryDate, makeId, movementRow, number, rawStatus } from '../lib.js'
import QualityRecords from './QualityRecords.jsx'
import {
  checkQcDecisionCorrection,
  correctQcDecision,
  returnRejectedRawToSupplier,
  disposeRejectedRaw,
  inspectFinishedReturn
} from '../operations.js'

export default function Quality({ db, update, notify, onNavigate, navParams, clearNavParams, currentUser }) {
  const [activeTab, setActiveTab] = useState('pending') // existing incoming QC + operational quality records
  const [search, setSearch] = useState('')
  const [inspector, setInspector] = useState('')
  const [notes, setNotes] = useState({})

  useEffect(() => {
    if (['pending', 'returns', 'rejected', 'history', 'forms'].includes(navParams?.qualityTab)) {
      setActiveTab(navParams.qualityTab)
      clearNavParams?.()
    }
  }, [navParams, clearNavParams])

  // Correction Modal State
  const [correctingLot, setCorrectingLot] = useState(null)
  const [correctionData, setCorrectionData] = useState({
    newDecision: 'available',
    inspector: '',
    notes: ''
  })
  const [isProcessing, setIsProcessing] = useState(false)

  // Quarantined Returns Inspection State
  const [inspectingReturn, setInspectingReturn] = useState(null)
  const [returnInspectData, setReturnInspectData] = useState({
    decision: 'accept',
    inspector: '',
    notes: ''
  })

  // Rejected Raw Material Disposition State
  const [returnSupplierTarget, setReturnSupplierTarget] = useState(null)
  const [returnSupplierData, setReturnSupplierData] = useState({ quantity: '', performer: '', notes: '' })

  const [disposeRejectedTarget, setDisposeRejectedTarget] = useState(null)
  const [disposeRejectedData, setDisposeRejectedData] = useState({ quantity: '', reason: '', performer: '', approver: '', notes: '' })

  const pending = db.rawLots.filter(lot => lot.status === 'pending_qc')
  const history = [...db.rawLots].filter(lot => lot.qcDecision).slice(0, 15)

  // Quarantined finished returns
  const quarantinedReturns = (db.returns || []).filter(r => r.status === 'quarantine')

  // Rejected raw lots with balance > 0
  const rejectedRawLots = (db.rawLots || []).filter(l => l.status === 'rejected' && Number(l.remaining) > 0)

  function decide(lot, decision) {
    if (!inspector.trim()) return notify('اكتب اسم مسؤول الفحص قبل تسجيل القرار', 'error')
    const note = (notes[lot.id] || '').trim()
    if (decision === 'rejected' && !note) return notify('اكتب سبب الرفض قبل اعتماد القرار', 'error')
    const accepted = decision === 'available'

    const saveRes = update(prev => ({
      ...prev,
      rawLots: prev.rawLots.map(item => item.id === lot.id ? {
        ...item,
        status: accepted ? 'available' : decision === 'rejected' ? 'rejected' : 'blocked',
        qcDecision: accepted ? 'مقبول' : decision === 'rejected' ? 'مرفوض' : 'محجوز',
        qcInspector: inspector.trim(),
        qcDate: new Date().toISOString(),
        qcNotes: note
      } : item),
      movements: [movementRow({
        type: accepted ? 'qc_accepted' : decision === 'rejected' ? 'qc_rejected' : 'qc_hold',
        typeLabel: accepted ? 'اعتماد جودة' : decision === 'rejected' ? 'رفض جودة' : 'حجز جودة',
        itemName: lot.materialName,
        batchNumber: lot.batchNumber,
        quantity: lot.weight,
        unit: lot.unit || 'كجم',
        reference: lot.receiptNumber,
        note: note || inspector.trim()
      }), ...prev.movements]
    }))

    if (!saveRes?.success) return

    setNotes(prev => ({ ...prev, [lot.id]: '' }))
    notify(accepted ? 'تم اعتماد التشغيلة وإتاحتها للمخزون' : decision === 'rejected' ? 'تم رفض التشغيلة' : 'تم حجز التشغيلة')
  }

  // --- Correction Handlers ---
  function openCorrection(lot) {
    const defaultNew = lot.status === 'available' ? 'rejected' : 'available'
    setCorrectingLot(lot)
    setCorrectionData({
      newDecision: defaultNew,
      inspector: inspector.trim() || lot.qcInspector || '',
      notes: ''
    })
  }

  const safetyCheck = correctingLot
    ? checkQcDecisionCorrection(db, correctingLot.id, correctionData.newDecision)
    : { canCorrect: true }

  function handleSaveCorrection(e) {
    e.preventDefault()
    if (!correctingLot) return

    const opRes = correctQcDecision(db, correctingLot.id, {
      newDecision: correctionData.newDecision,
      inspector: correctionData.inspector,
      notes: correctionData.notes
    })

    if (!opRes.success) {
      return notify(opRes.error, 'error')
    }

    setIsProcessing(true)
    try {
      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setCorrectingLot(null)
      notify('تم تسجيل تصحيح قرار الجودة وتحديث حالة التشغيلة بنجاح')
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Quarantined Return Inspection Handlers ---
  function openInspectQuarantinedReturn(ret) {
    const lotObj = db.finishedLots.find(l => l.id === ret.finishedLotId)
    const isExpired = lotObj ? daysUntil(lotObj.expiryDate) < 0 : false
    setInspectingReturn(ret)
    setReturnInspectData({
      decision: isExpired ? 'rejected' : 'accept',
      inspector: inspector.trim() || '',
      notes: ''
    })
  }

  function handleSaveReturnInspection(e) {
    e.preventDefault()
    if (!inspectingReturn) return
    if (!returnInspectData.inspector.trim()) return notify('اسم مسؤول فحص الجودة إلزامي', 'error')

    setIsProcessing(true)
    try {
      const opRes = inspectFinishedReturn(db, inspectingReturn.id, {
        decision: returnInspectData.decision,
        inspector: returnInspectData.inspector,
        notes: returnInspectData.notes
      })
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setInspectingReturn(null)
      const msg = returnInspectData.decision === 'accept'
        ? 'تم قبول المرتجع وإعادته لرصيد المنتج النهائي المتاح.'
        : returnInspectData.decision === 'rejected'
          ? 'تم اعتماد رفض المرتجع وتوثيق الحركة دون زيادة الرصيد المتاح.'
          : 'تم اعتماد إعدام المرتجع وتوثيق الحركة دون زيادة الرصيد المتاح.'
      notify(msg)
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Rejected Raw Return to Supplier Handlers ---
  function openReturnSupplier(lot) {
    setReturnSupplierTarget(lot)
    setReturnSupplierData({
      quantity: String(lot.remaining),
      performer: inspector.trim() || '',
      notes: ''
    })
  }

  function handleSaveReturnSupplier(e) {
    e.preventDefault()
    if (!returnSupplierTarget) return
    if (!returnSupplierData.performer.trim()) return notify('اسم مسؤول التنفيذ إلزامي', 'error')

    const numQty = Number(returnSupplierData.quantity)
    if (!Number.isFinite(numQty) || numQty <= 0) return notify('أدخل كمية صحيحة موجبة', 'error')

    setIsProcessing(true)
    try {
      const opRes = returnRejectedRawToSupplier(db, returnSupplierTarget.id, {
        quantity: numQty,
        performer: returnSupplierData.performer,
        notes: returnSupplierData.notes
      })
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setReturnSupplierTarget(null)
      notify('تم تسجيل إرجاع الخام المرفوض للمورد [' + returnSupplierTarget.supplierName + '] وتوثيق الحركة بنجاح.')
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Rejected Raw Disposal Handlers ---
  function openDisposeRejected(lot) {
    setDisposeRejectedTarget(lot)
    setDisposeRejectedData({
      quantity: String(lot.remaining),
      reason: lot.qcNotes || 'تلف جودة غير قابل للاستخدام',
      performer: inspector.trim() || '',
      approver: '',
      notes: ''
    })
  }

  function handleSaveDisposeRejected(e) {
    e.preventDefault()
    if (!disposeRejectedTarget) return
    if (!disposeRejectedData.reason.trim()) return notify('سبب الإعدام إلزامي', 'error')
    if (!disposeRejectedData.performer.trim()) return notify('اسم المنفذ إلزامي', 'error')

    const numQty = Number(disposeRejectedData.quantity)
    if (!Number.isFinite(numQty) || numQty <= 0) return notify('أدخل كمية إعدام صحيحة موجبة', 'error')

    setIsProcessing(true)
    try {
      const opRes = disposeRejectedRaw(db, disposeRejectedTarget.id, {
        quantity: numQty,
        reason: disposeRejectedData.reason,
        performer: disposeRejectedData.performer,
        approver: disposeRejectedData.approver,
        notes: disposeRejectedData.notes
      })
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setDisposeRejectedTarget(null)
      notify('تم توثيق إعدام الخام المرفوض وخصمه من المخزون بنجاح.')
    } finally {
      setIsProcessing(false)
    }
  }

  const filteredPending = useMemo(() => {
    return pending.filter(lot => !search || [lot.materialName, lot.supplierName, lot.batchNumber, lot.receiptNumber].join(' ').toLowerCase().includes(search.toLowerCase()))
  }, [pending, search])

  const filteredReturns = useMemo(() => {
    return quarantinedReturns.filter(ret => !search || [ret.code, ret.productName, ret.batchNumber, ret.distributorName, ret.reason].join(' ').toLowerCase().includes(search.toLowerCase()))
  }, [quarantinedReturns, search])

  const filteredRejected = useMemo(() => {
    return rejectedRawLots.filter(lot => !search || [lot.materialName, lot.supplierName, lot.batchNumber, lot.qcNotes].join(' ').toLowerCase().includes(search.toLowerCase()))
  }, [rejectedRawLots, search])

  const filteredHistory = useMemo(() => {
    return history.filter(lot => !search || [lot.materialName, lot.supplierName, lot.batchNumber, lot.qcInspector, lot.qcDecision, lot.qcNotes].join(' ').toLowerCase().includes(search.toLowerCase()))
  }, [history, search])

  const qcTabs = [
    { id: 'pending', label: 'فحص الخامات الواردة', count: pending.length, icon: '✓' },
    { id: 'returns', label: 'مرتجعات بالحجر الصحي', count: quarantinedReturns.length, icon: '⚠' },
    { id: 'rejected', label: 'الخامات المرفوضة والتصريف', count: rejectedRawLots.length, icon: '✖' },
    { id: 'history', label: 'سجل قرارات الجودة وتصحيحها', icon: '◷' },
    { id: 'forms', label: 'نماذج الجودة التشغيلية', count: (db.qualityRecords || []).length, icon: '▤' }
  ]

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ضبط الجودة والاعتماد"
        title={activeTab === 'forms' ? 'نماذج وسجلات الجودة' : 'فحص الخامات ومرتجعات التوزيع'}
        description={activeTab === 'forms' ? 'سجّل فحوصات التشغيل والجودة واربطها بمواقع التخزين وأوامر الإنتاج والتشغيلات والمركبات المسجلة.' : 'لا تُتاح الخامات أو المرتجعات للتداول إلا بقرار فحص صريح. تصريف الخامات المرفوضة بالإرجاع للمورد أو الإعدام الموثق.'}
      />

      <WorkflowBar
        currentStep="quality"
        onNavigate={onNavigate}
        nextStep="rawInventory"
        nextLabel="الانتقال لمخزن الخامات"
      />

      {activeTab !== 'forms' && <Panel className="inspector-panel">
        <Field label="اسم مسؤول فحص الجودة (يُسجل في كل قرار)" required>
          <Input value={inspector} onChange={event => setInspector(event.target.value)} placeholder="اسم الفاحص المسؤول..." />
        </Field>
        <div className="inspector-note">
          <b>قواعد الاعتماد الصارمة</b>
          <span>الخامات المرفوضة أو المحجوزة محظورة من الاستهلاك في أوامر التشغيل. المرتجعات المنتهية يمنع إعادتها للمخزون ويجب رفضها أو إعدامها.</span>
        </div>
      </Panel>}

      <TabBar
        tabs={qcTabs}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === 'forms' && (
        <QualityRecords db={db} update={update} notify={notify} currentUser={currentUser} />
      )}

      {activeTab !== 'forms' && <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <SearchBox
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="ابحث بالصنف، المورد، التشغيلة، أو الكود..."
        />
        {activeTab === 'pending' && (
          <div style={{ color: '#64748b', fontSize: '12px' }}>
            {filteredPending.length} تشغيلة معروضة
          </div>
        )}
      </div>}

      {/* 1. Raw Lots Pending Inspection Tab */}
      {activeTab === 'pending' && (
        <Panel>
          <SectionTitle
            title="تشغيلات خامات بانتظار قرار الجودة"
            subtitle={pending.length + ' تشغيلة تتطلب الاعتماد أو الرفض'}
            action={
              onNavigate && (
                <Button variant="light" onClick={() => onNavigate('receiving')}>
                  ＋ استلام شحنة جديدة
                </Button>
              )
            }
          />
          {filteredPending.length ? (
            <div className="quality-list">
              {filteredPending.map(lot => (
                <article className="quality-card" key={lot.id}>
                  <div className="quality-card-head">
                    <div className="quality-product">
                      <span className="quality-icon">✓</span>
                      <div>
                        <h3>{lot.materialName}</h3>
                        <p>{lot.supplierName} · تشغيلة {lot.batchNumber} (إذن: {lot.receiptNumber})</p>
                      </div>
                    </div>
                    <span className="badge badge-warning">تحت الفحص</span>
                  </div>
                  <div className="quality-facts">
                    <div><small>الكمية المستلمة</small><b>{number(lot.weight)} {lot.unit || 'كجم'}</b></div>
                    <div><small>المستودع والموقع</small><b>{lot.warehouseName || 'مخزن رئيسي'} - {lot.locationName || lot.location || 'رف استلام'}</b></div>
                    <div><small>تاريخ الإنتاج</small><b>{formatDate(lot.prodDate)}</b></div>
                    <div><small>تاريخ الانتهاء</small><b>{formatDate(lot.expiryDate)}</b></div>
                    <div><small>الشهادة الصحية</small><b>{lot.certificateNumber || 'غير مسجلة'}</b></div>
                  </div>
                  <Field label="ملاحظات الفحص / سبب الرفض (إلزامي عند الرفض)">
                    <TextArea
                      rows="2"
                      value={notes[lot.id] || ''}
                      onChange={event => setNotes(prev => ({ ...prev, [lot.id]: event.target.value }))}
                      placeholder="اكتب ملاحظات الفحص أو سبب الرفض هنا..."
                    />
                  </Field>
                  <div className="quality-actions">
                    <Button variant="danger-light" onClick={() => decide(lot, 'rejected')}>
                      ✖ رفض التشغيلة وعزلها
                    </Button>
                    <Button variant="outline" onClick={() => decide(lot, 'blocked')}>
                      حجز / استكمال مستندات
                    </Button>
                    <Button onClick={() => decide(lot, 'available')}>
                      ✓ قبول واعتماد وإتاحة للمخزون
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-mark">✓</div>
              <strong>{search ? 'لا توجد نتائج مطابقة لبحثك' : 'قائمة فحص الخامات خالية'}</strong>
              <span>{search ? 'جرب البحث بكلمات أخرى' : 'جميع الخامات المستلمة تم البت فيها، أو لم تسجل استلامات بعد.'}</span>
            </div>
          )}
        </Panel>
      )}

      {/* 2. Quarantined Finished Goods Returns Tab */}
      {activeTab === 'returns' && (
        <Panel>
          <SectionTitle
            title="مرتجعات المنتج النهائي بالحجر الصحي"
            subtitle={quarantinedReturns.length + ' مرتجع بانتظار فحص الجودة'}
          />
          {filteredReturns.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>رقم المرتجع</th>
                    <th>إذن الصرف</th>
                    <th>المنتج</th>
                    <th>رقم التشغيلة</th>
                    <th>الكمية بالحجر</th>
                    <th>حالة الصلاحية</th>
                    <th>السبب المسجل</th>
                    <th>تاريخ الاستلام</th>
                    <th>الإجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredReturns.map(ret => {
                    const lotObj = db.finishedLots.find(l => l.id === ret.finishedLotId)
                    const dsp = db.dispatches.find(d => d.id === ret.dispatchId)
                    const isExpired = lotObj ? daysUntil(lotObj.expiryDate) < 0 : false

                    return (
                      <tr key={ret.id}>
                        <td className="mono strong-cell">{ret.code}</td>
                        <td className="mono">{dsp ? dsp.code : '—'}</td>
                        <td className="strong-cell">{ret.productName || lotObj?.productName}</td>
                        <td className="mono">{ret.batchNumber || lotObj?.batchNumber}</td>
                        <td><b>{number(ret.quantity)}</b> {ret.unit || 'كجم'}</td>
                        <td>
                          <span style={{ color: isExpired ? '#dc2626' : '#16a34a', fontWeight: 'bold' }}>
                            {formatDate(lotObj?.expiryDate)} {isExpired ? '(منتهية الصلاحية)' : '(صالحة)'}
                          </span>
                        </td>
                        <td>{ret.reason}</td>
                        <td>{formatDate(ret.date)}</td>
                        <td>
                          <button
                            type="button"
                            className="mini-btn"
                            style={{ background: '#0284c7', color: '#fff', border: 'none' }}
                            onClick={() => openInspectQuarantinedReturn(ret)}
                          >
                            فحص الجودة والبت ➔
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="quiet-empty">
              <span className="empty-check">✓</span>
              <strong>{search ? 'لا توجد نتائج مطابقة' : 'لا توجد مرتجعات منتج نهائي بالحجر حالياً'}</strong>
              <small>المرتجعات الواردة من الموزعين تظهر هنا فور استلامها للفحص.</small>
            </div>
          )}
        </Panel>
      )}

      {/* 3. Rejected Raw Materials Disposition Tab */}
      {activeTab === 'rejected' && (
        <Panel>
          <SectionTitle
            title="الخامات المرفوضة المعزولة بالمخزن"
            subtitle={rejectedRawLots.length + ' تشغيلة مرفوضة برصيد متبقي'}
          />
          {filteredRejected.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الخامة</th>
                    <th>المورد</th>
                    <th>التشغيلة</th>
                    <th>الرصيد المرفوض</th>
                    <th>تاريخ الانتهاء</th>
                    <th>سبب الرفض</th>
                    <th>الفاحص</th>
                    <th>إجراءات التصريف</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRejected.map(lot => (
                    <tr key={lot.id}>
                      <td className="strong-cell">{lot.materialName}</td>
                      <td>{lot.supplierName}</td>
                      <td className="mono">{lot.batchNumber}</td>
                      <td><b style={{ color: '#dc2626' }}>{number(lot.remaining)}</b> {lot.unit || 'كجم'}</td>
                      <td>{formatDate(lot.expiryDate)}</td>
                      <td>{lot.qcNotes || 'مرفوضة بجودة الاستلام'}</td>
                      <td>{lot.qcInspector || '—'}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => openReturnSupplier(lot)}
                            title="إرجاع الكمية المرفوضة للمورد"
                          >
                            إرجاع للمورد
                          </button>
                          <button
                            type="button"
                            className="mini-btn danger"
                            onClick={() => openDisposeRejected(lot)}
                            title="إعدام وإتلاف الخام المرفوض"
                          >
                            إعدام هالك
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="quiet-empty">
              <span className="empty-check">✓</span>
              <strong>لا توجد تشغيلات خام مرفوضة برصيد معلق</strong>
            </div>
          )}
        </Panel>
      )}

      {/* 4. QC Decision History Tab */}
      {activeTab === 'history' && (
        <Panel>
          <SectionTitle title="سجل قرارات الجودة وتصحيحها" subtitle="يمكن تصحيح أي قرار أُدخل بالخطأ بمسار تدقيق آمن" />
          {filteredHistory.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الخامة</th>
                    <th>المورد</th>
                    <th>التشغيلة</th>
                    <th>القرار</th>
                    <th>الفاحص</th>
                    <th>التاريخ</th>
                    <th>الملاحظات</th>
                    <th>الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.map(lot => (
                    <tr key={lot.id}>
                      <td className="strong-cell">{lot.materialName}</td>
                      <td>{lot.supplierName}</td>
                      <td className="mono">{lot.batchNumber}</td>
                      <td><Badge status={rawStatus(lot)}>{lot.qcDecision}</Badge></td>
                      <td>{lot.qcInspector}</td>
                      <td>{new Date(lot.qcDate).toLocaleDateString('ar-EG')}</td>
                      <td>{lot.qcNotes || '—'}</td>
                      <td>
                        <button
                          type="button"
                          className="mini-btn edit-btn"
                          onClick={() => openCorrection(lot)}
                          title="تصحيح قرار الجودة"
                        >
                          تصحيح القرار
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="quiet-empty">
              <span className="empty-check">✓</span>
              <strong>لا يوجد سجل فحص بعد</strong>
            </div>
          )}
        </Panel>
      )}

      {/* QC Decision Correction Modal */}
      {correctingLot && (
        <Modal
          isOpen={true}
          onClose={() => !isProcessing && setCorrectingLot(null)}
          title={'تصحيح قرار جودة: ' + correctingLot.batchNumber}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setCorrectingLot(null)} disabled={isProcessing}>إلغاء</Button>
              <Button
                type="submit"
                form="qc-correction-form"
                disabled={isProcessing || !safetyCheck.canCorrect}
                variant={safetyCheck.canCorrect ? 'primary' : 'outline'}
              >
                {isProcessing ? 'جاري الحفظ...' : 'اعتماد التصحيح وتوثيق الحركة'}
              </Button>
            </>
          }
        >
          <form id="qc-correction-form" onSubmit={handleSaveCorrection}>
            <div className="dialog-info-card">
              <div>• الخامة: <b>{correctingLot.materialName}</b> ({correctingLot.supplierName})</div>
              <div>• رقم التشغيلة: <b>{correctingLot.batchNumber}</b></div>
              <div>• إذن الاستلام: <b>{correctingLot.receiptNumber}</b></div>
              <div>• القرار الحالي: <Badge status={rawStatus(correctingLot)}>{correctingLot.qcDecision || 'تحت الفحص'}</Badge></div>
              <div>• الرصيد الحالي: <b>{number(correctingLot.remaining)}</b> من <b>{number(correctingLot.weight)}</b> {correctingLot.unit || 'كجم'}</div>
            </div>

            {!safetyCheck.canCorrect ? (
              <div className="form-alert-box danger" style={{ marginTop: '14px' }}>
                <span className="alert-box-icon">⚠️</span>
                <div>
                  <strong>لا يمكن اعتماد هذا القرار لأسباب تشغيلية:</strong>
                  <p>{safetyCheck.reason}</p>
                </div>
              </div>
            ) : null}

            <Field label="القرار المصحح الجديد" required>
              <Select
                value={correctionData.newDecision}
                onChange={e => setCorrectionData({ ...correctionData, newDecision: e.target.value })}
              >
                <option value="available">قبول وإتاحة للتصنيع (مقبول)</option>
                <option value="rejected">رفض التشغيلة وعزلها (مرفوض)</option>
                <option value="blocked">حجز التشغيلة (محجوز)</option>
              </Select>
            </Field>

            <Field label="اسم مسؤول التصحيح" required>
              <Input
                value={correctionData.inspector}
                onChange={e => setCorrectionData({ ...correctionData, inspector: e.target.value })}
                placeholder="اسم المسؤول"
                required
              />
            </Field>

            <Field label="سبب ومبررات التصحيح" required>
              <TextArea
                rows="2"
                value={correctionData.notes}
                onChange={e => setCorrectionData({ ...correctionData, notes: e.target.value })}
                placeholder="بيان سبب إعادة الفحص أو تعديل القرار السابق إلزامي..."
                required
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* Quarantined Return Inspection Modal */}
      {inspectingReturn && (
        <Modal
          isOpen={true}
          onClose={() => !isProcessing && setInspectingReturn(null)}
          title={'فحص جودة مرتجع بالحجر: ' + inspectingReturn.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setInspectingReturn(null)} disabled={isProcessing}>إلغاء</Button>
              <Button type="submit" form="inspect-quarantined-form" disabled={isProcessing}>
                {isProcessing ? 'جاري الحفظ...' : 'اعتماد قرار الجودة'}
              </Button>
            </>
          }
        >
          {(() => {
            const lotObj = db.finishedLots.find(l => l.id === inspectingReturn.finishedLotId)
            const effExp = getEffectiveExpiryDate(lotObj)
            const isExpired = lotObj ? (daysUntil(effExp) === null || daysUntil(effExp) < 0) : false

            return (
              <form id="inspect-quarantined-form" onSubmit={handleSaveReturnInspection}>
                <div style={{ background: '#f8fafc', padding: '12px', borderRadius: 8, border: '1px solid #e2e8f0', marginBottom: '14px', fontSize: '13px' }}>
                  <div>• رقم المرتجع: <b>{inspectingReturn.code}</b></div>
                  <div>• المنتج: <b>{inspectingReturn.productName || lotObj?.productName}</b> (تشغيلة: <b>{inspectingReturn.batchNumber || lotObj?.batchNumber}</b>)</div>
                  <div>• الكمية المحجورة: <b>{number(inspectingReturn.quantity)} {inspectingReturn.unit || 'كجم'}</b></div>
                  <div>• الصلاحية: <b>{formatDate(effExp || lotObj?.expiryDate)}</b> ({isExpired ? '⚠️ منتهية الصلاحية' : 'صالحة'})</div>
                  <div>• سبب الإرجاع المسجل: <b>{inspectingReturn.reason}</b></div>
                </div>

                {isExpired && (
                  <div style={{ background: '#fee2e2', border: '1px solid #fca5a5', padding: '10px 14px', borderRadius: 6, color: '#991b1b', fontSize: '13px', marginBottom: '14px' }}>
                    ⛔ <b>قاعدة صارمة:</b> تشغيلة هذا المنتج منتهية الصلاحية؛ يمنع منعاً باتاً إعادتها للمخزون المتاح، ويجب رفضها أو إعدامها بحركة مستقلة.
                  </div>
                )}

                <Field label="قرار مسؤول الجودة" required>
                  <Select
                    value={returnInspectData.decision}
                    onChange={e => setReturnInspectData({ ...returnInspectData, decision: e.target.value })}
                    required
                  >
                    {!isExpired && <option value="accept">قبول وإعادة للمخزون المتاح (مطابق للمواصفات)</option>}
                    <option value="rejected">رفض المرتجع (دون زيادة المخزون)</option>
                    <option value="disposal">إعدام المرتجع التالف (دون زيادة المخزون)</option>
                  </Select>
                </Field>

                <Field label="اسم مسؤول فحص الجودة" required>
                  <Input
                    value={returnInspectData.inspector}
                    onChange={e => setReturnInspectData({ ...returnInspectData, inspector: e.target.value })}
                    placeholder="اسم الفاحص"
                    required
                  />
                </Field>

                <Field label="ملاحظات وتفاصيل الفحص">
                  <TextArea
                    rows="2"
                    value={returnInspectData.notes}
                    onChange={e => setReturnInspectData({ ...returnInspectData, notes: e.target.value })}
                    placeholder="بيان حالة العبوة، درجة الحرارة، أو مبررات الرفض/الإعدام..."
                  />
                </Field>
              </form>
            )
          })()}
        </Modal>
      )}

      {/* Return Rejected Raw to Supplier Modal */}
      {returnSupplierTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isProcessing && setReturnSupplierTarget(null)}
          title={'إرجاع خام مرفوض للمورد: ' + returnSupplierTarget.batchNumber}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setReturnSupplierTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button type="submit" form="return-supplier-form" disabled={isProcessing}>
                {isProcessing ? 'جاري التنفيذ...' : 'تأكيد إرجاع الخام للمورد'}
              </Button>
            </>
          }
        >
          <form id="return-supplier-form" onSubmit={handleSaveReturnSupplier}>
            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: 8, border: '1px solid #e2e8f0', marginBottom: '14px', fontSize: '13px' }}>
              <div>• الخامة: <b>{returnSupplierTarget.materialName}</b></div>
              <div>• المورد: <b>{returnSupplierTarget.supplierName}</b></div>
              <div>• رقم التشغيلة: <b>{returnSupplierTarget.batchNumber}</b></div>
              <div>• الرصيد المرفوض المتاح للإرجاع: <b>{number(returnSupplierTarget.remaining)} {returnSupplierTarget.unit || 'كجم'}</b></div>
              <div>• سبب الرفض الأصلي: <b>{returnSupplierTarget.qcNotes || 'مرفوض بالجودة'}</b></div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <Field label="الكمية المرتجعة للمورد" required>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={returnSupplierTarget.remaining}
                  value={returnSupplierData.quantity}
                  onChange={e => setReturnSupplierData({ ...returnSupplierData, quantity: e.target.value })}
                  required
                />
              </Field>

              <Field label="اسم منفذ الإرجاع" required>
                <Input
                  value={returnSupplierData.performer}
                  onChange={e => setReturnSupplierData({ ...returnSupplierData, performer: e.target.value })}
                  placeholder="اسم المسؤول"
                  required
                />
              </Field>
            </div>

            <Field label="ملاحظات الإرجاع / رقم إذن الخروج">
              <TextArea
                rows="2"
                value={returnSupplierData.notes}
                onChange={e => setReturnSupplierData({ ...returnSupplierData, notes: e.target.value })}
                placeholder="رقم بوليصة الإرجاع، اسم السائق، مستلم المورد..."
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* Dispose Rejected Raw Modal */}
      {disposeRejectedTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isProcessing && setDisposeRejectedTarget(null)}
          title={'إعدام خام مرفوض: ' + disposeRejectedTarget.batchNumber}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setDisposeRejectedTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button variant="danger" type="submit" form="dispose-rejected-form" disabled={isProcessing}>
                {isProcessing ? 'جاري الإعدام...' : 'تأكيد إعدام الكمية وخصمها'}
              </Button>
            </>
          }
        >
          <form id="dispose-rejected-form" onSubmit={handleSaveDisposeRejected}>
            <div style={{ background: '#fef2f2', padding: '12px', borderRadius: 8, border: '1px solid #fecaca', marginBottom: '14px', fontSize: '13px' }}>
              <div>• الخامة: <b>{disposeRejectedTarget.materialName}</b> (تشغيلة: <b>{disposeRejectedTarget.batchNumber}</b>)</div>
              <div>• المورد: <b>{disposeRejectedTarget.supplierName}</b></div>
              <div>• الرصيد المرفوض المتبقي: <b>{number(disposeRejectedTarget.remaining)} {disposeRejectedTarget.unit || 'كجم'}</b></div>
              <div>• هذا الإجراء يخصم الكمية نهائياً من المخزون مع توثيق حركة إعدام خام مرفوض رسمية.</div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <Field label="كمية الإعدام" required>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={disposeRejectedTarget.remaining}
                  value={disposeRejectedData.quantity}
                  onChange={e => setDisposeRejectedData({ ...disposeRejectedData, quantity: e.target.value })}
                  required
                />
              </Field>

              <Field label="اسم منفذ الإعدام" required>
                <Input
                  value={disposeRejectedData.performer}
                  onChange={e => setDisposeRejectedData({ ...disposeRejectedData, performer: e.target.value })}
                  placeholder="اسم المنفذ"
                  required
                />
              </Field>
            </div>

            <Field label="سبب الإعدام" required>
              <Input
                value={disposeRejectedData.reason}
                onChange={e => setDisposeRejectedData({ ...disposeRejectedData, reason: e.target.value })}
                placeholder="سبب الإعدام (تلف بكتيري، تغير خواص، انتهاء صلاحية...)"
                required
              />
            </Field>

            <Field label="اسم مسؤول الاعتماد الإضافي (اختياري)">
              <Input
                value={disposeRejectedData.approver}
                onChange={e => setDisposeRejectedData({ ...disposeRejectedData, approver: e.target.value })}
                placeholder="مدير الجودة / مدير المصنع"
              />
            </Field>

            <Field label="ملاحظات ومحضر الإتلاف">
              <TextArea
                rows="2"
                value={disposeRejectedData.notes}
                onChange={e => setDisposeRejectedData({ ...disposeRejectedData, notes: e.target.value })}
                placeholder="طريقة الإعدام، رقم المحضر، مكان التخلص..."
              />
            </Field>
          </form>
        </Modal>
      )}
    </div>
  )
}

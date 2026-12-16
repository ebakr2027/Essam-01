import React, { useEffect, useMemo, useState } from 'react'
import {
  ActionBanner,
  Badge,
  Button,
  Field,
  Input,
  Modal,
  PageHeading,
  Panel,
  SectionTitle,
  Select,
  TabBar,
  TextArea,
  WorkflowBar
} from '../components.jsx'
import {
  daysUntil,
  finishedStatus,
  formatDate,
  getEffectiveExpiryDate,
  makeCode,
  makeId,
  number,
  todayISO,
  getAllUnits,
  convertQuantity,
  validateUnitQuantity,
  formatGroupedQuantities,
  isCountUnit
} from '../lib.js'
import {
  createDispatch,
  cancelDispatch,
  recordFinishedReturn,
  inspectFinishedReturn
} from '../operations.js'

export default function Dispatch({ db, update, notify, onNavigate, navParams, clearNavParams }) {
  const [activeTab, setActiveTab] = useState('dispatch') // 'dispatch' | 'returns'
  const [lastReturnRecorded, setLastReturnRecorded] = useState(null)

  const [draft, setDraft] = useState({
    recipientId: '',
    date: todayISO(),
    vehicleId: '',
    representativeId: '',
    vehicleNumber: '',
    note: '',
    selectedLotId: '',
    quantity: '',
    unit: 'كجم',
    fefoOverrideReason: ''
  })
  const [items, setItems] = useState([])
  const [selectedDispatch, setSelectedDispatch] = useState(null)

  const recipients = db.distributors.filter(item => item.active !== false)
  const activeVehicles = (db.vehicles || []).filter(v => v.active !== false)
  const activeRepresentatives = (db.representatives || []).filter(r => r.active !== false && (!draft.recipientId || !r.distributorIds?.length || r.distributorIds.includes(draft.recipientId)))
  const lot = db.finishedLots.find(item => item.id === draft.selectedLotId)
  const product = lot ? db.products.find(p => p.id === lot.productId) : null
  const lotBaseUnit = lot?.unit || product?.baseUnit || 'كجم'
  const allUnits = getAllUnits(db.settings?.units)

  const alreadyDrafted = lot ? items.filter(item => item.finishedLotId === lot.id).reduce((sum, item) => sum + item.quantity, 0) : 0
  const remainingForDraft = lot ? Math.max(0, Number(lot.remaining) - alreadyDrafted) : 0

  // FEFO Ordering: Available lots sorted by nearest expiry first (using effective expiry)
  const activeLots = useMemo(() => {
    return (db.finishedLots || [])
      .filter(item => finishedStatus(item) === 'available' && Number(item.remaining) > 0)
      .sort((a, b) => (getEffectiveExpiryDate(a) || '').localeCompare(getEffectiveExpiryDate(b) || ''))
  }, [db.finishedLots])

  // Detect if an older available lot exists for the selected product
  const olderAvailableLot = useMemo(() => {
    if (!lot) return null
    const lotExp = getEffectiveExpiryDate(lot) || ''
    return (db.finishedLots || []).find(other =>
      other.productId === lot.productId &&
      other.id !== lot.id &&
      finishedStatus(other) === 'available' &&
      Number(other.remaining) > 0 &&
      (getEffectiveExpiryDate(other) || '') < lotExp
    )
  }, [lot, db.finishedLots])

  // Conversion Preview
  const conversionPreview = useMemo(() => {
    if (!lot || !draft.quantity || Number(draft.quantity) <= 0) return null
    return convertQuantity({
      quantity: Number(draft.quantity),
      fromUnit: draft.unit || lotBaseUnit,
      toUnit: lotBaseUnit,
      itemConversions: product?.conversions || [],
      density: product?.density,
      customUnits: db.settings?.units
    })
  }, [lot, product, draft.quantity, draft.unit, lotBaseUnit, db.settings?.units])

  const history = useMemo(() => [...db.dispatches].sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date))), [db.dispatches])
  const printed = db.dispatches.find(item => item.id === selectedDispatch)

  function handleSelectLot(lotId) {
    const targetLot = db.finishedLots.find(l => l.id === lotId)
    const targetProd = targetLot ? db.products.find(p => p.id === targetLot.productId) : null
    const bUnit = targetLot?.unit || targetProd?.baseUnit || 'كجم'
    setDraft(prev => ({
      ...prev,
      selectedLotId: lotId,
      unit: bUnit,
      quantity: '',
      fefoOverrideReason: ''
    }))
  }

  // Handle transient navigation params from shortcuts (e.g. "صرف" from Finished Inventory page)
  useEffect(() => {
    if (['dispatch', 'returns'].includes(navParams?.dispatchTab)) {
      setActiveTab(navParams.dispatchTab)
      clearNavParams?.()
      return
    }
    if (navParams?.finishedLotId) {
      const targetLot = (db.finishedLots || []).find(l => l.id === navParams.finishedLotId)
      if (targetLot) {
        handleSelectLot(targetLot.id)
        setActiveTab('dispatch')
        notify(`تم اختيار التشغيلة [${targetLot.batchNumber}] (${targetLot.productName}). يُرجى كتابة الكمية المطلوبة أدناه.`, 'info')
      }
      clearNavParams?.()
    }
  }, [navParams, clearNavParams, db.finishedLots])

  function addItem(event) {
    event.preventDefault()
    if (!lot) return notify('اختر تشغيلة منتج نهائي', 'error')

    const valRes = validateUnitQuantity(draft.quantity, draft.unit, db.settings?.units)
    if (!valRes.valid) return notify(valRes.error, 'error')

    if (finishedStatus(lot) !== 'available') return notify('التشغيلة منتهية أو غير متاحة للصرف', 'error')

    // FEFO Override Check: If an older lot exists, override reason is mandatory
    if (olderAvailableLot && !draft.fefoOverrideReason?.trim()) {
      return notify('توجد تشغيلة أقدم لنفس المنتج تنتهي أولاً؛ إدخال سبب تجاوز قاعدة FEFO إلزامي.', 'error')
    }

    if (!conversionPreview || !conversionPreview.success) {
      return notify(conversionPreview?.error || 'تعذر تحويل الكمية إلى وحدة مخزون المنتج', 'error')
    }

    const baseQty = Number(conversionPreview.quantity)
    if (baseQty > remainingForDraft + 0.0001) {
      return notify('الكمية المطلوبة (' + number(baseQty) + ' ' + lotBaseUnit + ') تتجاوز الرصيد المتاح (' + number(remainingForDraft) + ' ' + lotBaseUnit + ')', 'error')
    }

    const existing = items.find(item => item.finishedLotId === lot.id)
    const nextItem = {
      finishedLotId: lot.id,
      batchNumber: lot.batchNumber,
      productId: lot.productId,
      productName: lot.productName,
      expiryDate: lot.expiryDate,
      unit: lotBaseUnit,
      enteredQty: Number(draft.quantity),
      enteredUnit: draft.unit,
      conversionFactor: conversionPreview.factor,
      fefoOverrideReason: olderAvailableLot ? draft.fefoOverrideReason.trim() : (existing?.fefoOverrideReason || ''),
      quantity: Number((baseQty + (existing?.quantity || 0)).toFixed(3))
    }

    setItems(existing ? items.map(item => item.finishedLotId === lot.id ? nextItem : item) : [...items, nextItem])
    setDraft(prev => ({ ...prev, quantity: '', fefoOverrideReason: '' }))
    notify('تمت إضافة الكمية إلى مسودة إذن الصرف')
  }

  function removeItem(id) {
    setItems(items.filter(item => item.finishedLotId !== id))
  }

  function postDispatch(event) {
    event.preventDefault()
    if (!draft.recipientId) return notify('اختر الموزع أو جهة الاستلام', 'error')
    if (!draft.date || draft.date > todayISO()) return notify('أدخل تاريخ صرف صحيحًا غير مستقبلي', 'error')
    if (!items.length) return notify('أضف تشغيلة واحدة على الأقل إلى الإذن', 'error')

    const opRes = createDispatch(db, {
      recipientId: draft.recipientId,
      date: draft.date,
      vehicleId: draft.vehicleId,
      representativeId: draft.representativeId,
      vehicleNumber: draft.vehicleNumber,
      note: draft.note,
      items
    })

    if (!opRes.success) {
      return notify(opRes.error, 'error')
    }

    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return

    setItems([])
    setDraft({
      recipientId: '',
      date: todayISO(),
      vehicleId: '',
      representativeId: '',
      vehicleNumber: '',
      note: '',
      selectedLotId: '',
      quantity: '',
      unit: 'كجم',
      fefoOverrideReason: ''
    })
    setSelectedDispatch(opRes.dispatch.id)
    notify('تم تسجيل إذن الصرف ' + opRes.dispatch.code + ' وتحديث أرصدة التشغيلات بنجاح')
  }

  function printDispatch(id) {
    setSelectedDispatch(id)
    window.setTimeout(() => window.print(), 100)
  }

  const [cancelTarget, setCancelTarget] = useState(null)
  const [isCancelling, setIsCancelling] = useState(false)

  function openCancelDispatch(dsp) {
    if (dsp.status === 'cancelled') {
      return notify('هذا الإذن ملغي بالفعل', 'warning')
    }
    setCancelTarget(dsp)
  }

  function handleConfirmCancelDispatch() {
    if (!cancelTarget) return
    if (cancelTarget.status === 'cancelled') {
      setCancelTarget(null)
      return notify('هذا الإذن تم إلغاؤه بالفعل', 'warning')
    }

    const opRes = cancelDispatch(db, cancelTarget.id)
    if (!opRes.success) return notify(opRes.error, 'error')

    setIsCancelling(true)
    try {
      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      notify('تم إلغاء إذن الصرف ' + cancelTarget.code + ' واستعادة الكميات للمخزن بنجاح')
      setCancelTarget(null)
    } finally {
      setIsCancelling(false)
    }
  }

  // -------------------- RETURN WORKFLOW STATE --------------------
  const [returnModalOpen, setReturnModalOpen] = useState(false)
  const [returnDraft, setReturnDraft] = useState({
    dispatchId: '',
    finishedLotId: '',
    quantity: '',
    reason: '',
    receivedBy: '',
    notes: ''
  })
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false)

  // Returns list
  const returnsList = useMemo(() => {
    return [...(db.returns || [])].sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)))
  }, [db.returns])

  // Return inspection modal
  const [inspectModalTarget, setInspectModalTarget] = useState(null)
  const [inspectData, setInspectData] = useState({
    decision: 'accept',
    inspector: '',
    notes: ''
  })
  const [isSubmittingInspect, setIsSubmittingInspect] = useState(false)

  function openReturnModal() {
    setReturnDraft({
      dispatchId: '',
      finishedLotId: '',
      quantity: '',
      reason: '',
      receivedBy: '',
      notes: ''
    })
    setReturnModalOpen(true)
  }

  const selectedDispatchForReturn = db.dispatches.find(d => d.id === returnDraft.dispatchId)
  const selectedItemForReturn = selectedDispatchForReturn?.items?.find(it => it.finishedLotId === returnDraft.finishedLotId)
  const returnLot = selectedItemForReturn ? db.finishedLots.find(l => l.id === selectedItemForReturn.finishedLotId) : null

  // Calculate returnable quantity boundary
  const returnableQtyInfo = useMemo(() => {
    if (!selectedDispatchForReturn || !selectedItemForReturn) return { max: 0, returned: 0, dispatched: 0 }
    const dispatched = Number(selectedItemForReturn.quantity || 0)
    const returned = (db.returns || [])
      .filter(r => r.dispatchId === selectedDispatchForReturn.id && r.finishedLotId === selectedItemForReturn.finishedLotId && r.status !== 'cancelled')
      .reduce((sum, r) => sum + Number(r.quantity || 0), 0)
    const max = Math.max(0, Number((dispatched - returned).toFixed(3)))
    return { dispatched, returned, max }
  }, [selectedDispatchForReturn, selectedItemForReturn, db.returns])

  function handleSaveReturn(e) {
    e.preventDefault()
    if (!returnDraft.dispatchId) return notify('اختر إذن الصرف الأصلي', 'error')
    if (!returnDraft.finishedLotId) return notify('اختر بند التشغيلة المرتجعة', 'error')
    if (!returnDraft.reason?.trim()) return notify('سبب إرجاع المنتج إلزامي', 'error')
    if (!returnDraft.receivedBy?.trim()) return notify('اسم مستلم المرتجع إلزامي', 'error')

    const numQty = Number(returnDraft.quantity)
    if (!Number.isFinite(numQty) || numQty <= 0) return notify('أدخل كمية مرتجع صحيحة موجبة', 'error')
    if (numQty > returnableQtyInfo.max + 0.0001) {
      return notify('كمية المرتجع (' + number(numQty) + ') تتجاوز الكمية المتبقية القابلة للإرجاع (' + number(returnableQtyInfo.max) + ')', 'error')
    }

    setIsSubmittingReturn(true)
    try {
      const opRes = recordFinishedReturn(db, {
        dispatchId: returnDraft.dispatchId,
        finishedLotId: returnDraft.finishedLotId,
        quantity: numQty,
        reason: returnDraft.reason,
        receivedBy: returnDraft.receivedBy,
        notes: returnDraft.notes
      })
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setReturnModalOpen(false)
      setLastReturnRecorded({
        code: opRes.returnRecord?.code || 'مرتجع جديد',
        productName: opRes.returnRecord?.productName || ''
      })
      notify('تم تسجيل مرتجع التوزيع بنجاح ودخل الحجر الصحي بانتظار فحص الجودة (لم يُزد الرصيد المتاح).')
    } finally {
      setIsSubmittingReturn(false)
    }
  }

  function openInspectReturn(ret) {
    const lotObj = db.finishedLots.find(l => l.id === ret.finishedLotId)
    const effExp = getEffectiveExpiryDate(lotObj)
    const isExpired = lotObj ? (daysUntil(effExp) === null || daysUntil(effExp) < 0) : false
    setInspectModalTarget(ret)
    setInspectData({
      decision: isExpired ? 'rejected' : 'accept',
      inspector: '',
      notes: ''
    })
  }

  function handleSaveInspectReturn(e) {
    e.preventDefault()
    if (!inspectModalTarget) return
    if (!inspectData.inspector?.trim()) return notify('اسم مسؤول فحص الجودة إلزامي', 'error')

    setIsSubmittingInspect(true)
    try {
      const opRes = inspectFinishedReturn(db, inspectModalTarget.id, {
        decision: inspectData.decision,
        inspector: inspectData.inspector,
        notes: inspectData.notes
      })
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setInspectModalTarget(null)
      const msg = inspectData.decision === 'accept'
        ? 'تم اعتماد قرار الجودة وقبول المرتجع وإعادته لرصيد المنتج النهائي المتاح.'
        : inspectData.decision === 'rejected'
          ? 'تم اعتماد رفض المرتجع وتوثيق الحركة دون زيادة الرصيد المتاح.'
          : 'تم اعتماد إعدام المرتجع وتوثيق الحركة دون زيادة الرصيد المتاح.'
      notify(msg)
    } finally {
      setIsSubmittingInspect(false)
    }
  }

  function returnStatusBadge(status) {
    switch (status) {
      case 'quarantine':
        return <Badge status="blocked">حجر صحي (بانتظار الفحص)</Badge>
      case 'restocked':
        return <Badge status="available">معاد للمخزون المتاح</Badge>
      case 'rejected':
        return <Badge status="rejected">مرفوض</Badge>
      case 'disposed':
        return <Badge status="expired">معدم</Badge>
      default:
        return <Badge status="blocked">{status}</Badge>
    }
  }

  return (
    <div className="page-stack no-print">
      <WorkflowBar
        currentStep="dispatch"
        onNavigate={onNavigate}
        nextStep="traceability"
        nextLabel="التتبع والاستدعاء"
      />

      <PageHeading
        eyebrow="الخروج للأسواق"
        title="الصرف والتوزيع والمرتجعات"
        description="إدارة أذونات الصرف حسب أسبقية الانتهاء (FEFO)، وتتبع دورة المرتجعات بحجر الجودة."
      />

      {lastReturnRecorded && (
        <ActionBanner
          variant="warning"
          title={`تم تسجيل المرتجع [${lastReturnRecorded.code}] وإيداعه بالحجر الصحي`}
          description="المرتجع معزول حالياً ولا يدخل المخزون المتاح إلا بعد فحص الجودة واعتماده."
          actionLabel="الانتقال إلى فحص الجودة لاعتماد المرتجع ➔"
          onAction={() => onNavigate?.('quality')}
        />
      )}

      <TabBar
        tabs={[
          { key: 'dispatch', label: 'أذونات الصرف والتوزيع', count: history.length, badge: history.length },
          { key: 'returns', label: 'مرتجعات التوزيع بالحجر الصحي', count: returnsList.length, badge: returnsList.filter(r => r.status === 'quarantine').length }
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      {!recipients.length && (
        <Panel className="notice-panel">
          <span className="notice-symbol">!</span>
          <div>
            <strong>أضف جهة توزيع أولًا</strong>
            <p>سجّل الموزعين والمناديب من الإعدادات قبل إنشاء إذن صرف.</p>
          </div>
        </Panel>
      )}

      {/* -------------------- TAB 1: DISPATCH -------------------- */}
      {activeTab === 'dispatch' && (
        <div className="dispatch-layout">
          <Panel>
            <form onSubmit={postDispatch}>
              <div className="form-heading">
                <div>
                  <h2>بيانات إذن الصرف</h2>
                  <p>الصرف المنضبط يتبع قاعدة الأقرب انتهاءً (FEFO)، مع إمكانية التجاوز المبرر.</p>
                </div>
                <span className="step-chip">09 <i>توزيع</i></span>
              </div>

              <div className="dispatch-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '12px' }}>
                <Field label="الموزع / جهة الاستلام" required>
                  <Select value={draft.recipientId} onChange={event => setDraft({ ...draft, recipientId: event.target.value })}>
                    <option value="">اختر الجهة</option>
                    {recipients.map(item => <option key={item.id} value={item.id}>{item.name} · {item.kind}</option>)}
                  </Select>
                </Field>

                <Field label="المركبة">
                  <Select value={draft.vehicleId} onChange={event => {
                    const v = activeVehicles.find(veh => veh.id === event.target.value)
                    setDraft({ ...draft, vehicleId: event.target.value, vehicleNumber: v ? v.plateNumber : draft.vehicleNumber })
                  }}>
                    <option value="">اختر المركبة من الأسطول</option>
                    {activeVehicles.map(v => (
                      <option key={v.id} value={v.id}>{v.plateNumber} ({v.type}{v.isRefrigerated ? ' - مبردة' : ''})</option>
                    ))}
                  </Select>
                </Field>

                <Field label="المندوب">
                  <Select value={draft.representativeId} onChange={event => setDraft({ ...draft, representativeId: event.target.value })}>
                    <option value="">اختر المندوب (اختياري)</option>
                    {activeRepresentatives.map(r => (
                      <option key={r.id} value={r.id}>{r.name}{r.phone ? ' (' + r.phone + ')' : ''}</option>
                    ))}
                  </Select>
                </Field>

                <Field label="تاريخ الصرف" required>
                  <Input type="date" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} />
                </Field>
              </div>

              {/* Add items to dispatch */}
              <div className="add-lot-box" style={{ background: '#f8fafc', padding: '16px', borderRadius: 8, border: '1px solid #e2e8f0', marginTop: '14px' }}>
                <div style={{ fontWeight: 'bold', fontSize: '13px', marginBottom: '10px', color: '#1e293b' }}>
                  إضافة تشغيلة للإذن (مرتبة بالأقرب انتهاءً أولاً FEFO):
                </div>

                {lot && (
                  <div style={{ marginBottom: '12px', padding: '10px 14px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '6px', fontSize: '13px', color: '#166534', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                      ✓ التشغيلة المحددة: <b>{lot.batchNumber}</b> ({lot.productName}) · الرصيد المتاح: <b>{number(remainingForDraft)} {lot.unit || 'كجم'}</b>
                      <div><small style={{ color: '#15803d' }}>أدخل الكمية المطلوبة أدناه واضغط «＋ إضافة للبنود» لإدراجها في مسودة الصرف.</small></div>
                    </div>
                    {remainingForDraft > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        style={{ fontSize: '11px', padding: '3px 8px' }}
                        onClick={() => setDraft(prev => ({ ...prev, quantity: String(remainingForDraft) }))}
                      >
                        صرف كامل المتاح ({number(remainingForDraft)})
                      </Button>
                    )}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: '10px', alignItems: 'end' }}>
                  <Field label="تشغيلة المنتج المتاحة">
                    <Select value={draft.selectedLotId} onChange={event => handleSelectLot(event.target.value)}>
                      <option value="">اختر التشغيلة...</option>
                      {activeLots.map(item => (
                        <option key={item.id} value={item.id}>
                          {item.productName} · {item.batchNumber} (انتهاء: {formatDate(getEffectiveExpiryDate(item) || item.expiryDate)} · متبقي {number(item.remaining)} {item.unit || 'كجم'})
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <Field label="الكمية المطلوبة">
                    <Input
                      type="number"
                      min={isCountUnit(draft.unit, db.settings?.units) ? "1" : "0.001"}
                      step={isCountUnit(draft.unit, db.settings?.units) ? "1" : "0.001"}
                      value={draft.quantity}
                      onChange={event => setDraft({ ...draft, quantity: event.target.value })}
                      placeholder="0.00"
                    />
                  </Field>

                  <Field label="الوحدة">
                    <Select value={draft.unit} onChange={event => setDraft({ ...draft, unit: event.target.value })}>
                      {allUnits.map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}
                    </Select>
                  </Field>

                  <Button type="button" onClick={addItem} disabled={!lot || !draft.quantity || Number(draft.quantity) <= 0}>
                    ＋ إضافة للبنود
                  </Button>
                </div>

                {/* FEFO Warning and Mandatory Override Reason */}
                {olderAvailableLot && (
                  <div style={{ marginTop: '12px', padding: '12px 14px', borderRadius: 6, background: '#fffbeb', border: '1px solid #fde68a', fontSize: '13px', color: '#92400e' }}>
                    <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>
                      ⚠️ تنبيه استثناء قاعدة الأقرب انتهاءً (FEFO):
                    </div>
                    <div>
                      توجد تشغيلة أقدم تنتهي في [<b>{formatDate(olderAvailableLot.expiryDate)}</b>] (تشغيلة: <b>{olderAvailableLot.batchNumber}</b>) برصيد متاح [<b>{number(olderAvailableLot.remaining)} {olderAvailableLot.unit || 'كجم'}</b>].
                      <br />
                      اختيار تشغيلة أحدث يتطلب إدخال سبب استثناء إلزامي لتوثيقه في الإذن والحركات المخزنية وسجل التتبع.
                    </div>
                    <div style={{ marginTop: '8px' }}>
                      <Field label="سبب تجاوز الأقرب انتهاءً (إلزامي)" required>
                        <Input
                          value={draft.fefoOverrideReason || ''}
                          onChange={e => setDraft({ ...draft, fefoOverrideReason: e.target.value })}
                          placeholder="اكتب سبب تجاوز التشغيلة الأقدم (مثل: طلب عميل محدد، مواصفة عقد...)"
                          required
                        />
                      </Field>
                    </div>
                  </div>
                )}

                {conversionPreview && (
                  <div style={{
                    marginTop: '10px',
                    padding: '8px 12px',
                    borderRadius: 6,
                    background: conversionPreview.success ? '#f0fdf4' : '#fef2f2',
                    border: '1px solid ' + (conversionPreview.success ? '#bbf7d0' : '#fecaca'),
                    fontSize: '12px'
                  }}>
                    {conversionPreview.success ? (
                      <div>
                        ⚡ <b>الكمية المخصومة من المخزون: </b>
                        <b style={{ color: '#15803d' }}>{number(conversionPreview.quantity)} {lotBaseUnit}</b>
                        {draft.unit !== lotBaseUnit && (
                          <span> (معامل التحويل: 1 {draft.unit} = {conversionPreview.factor} {lotBaseUnit})</span>
                        )}
                        &nbsp;· المتبقي المتاح بعد الخصم: {number(remainingForDraft - conversionPreview.quantity)} {lotBaseUnit}
                      </div>
                    ) : (
                      <span style={{ color: '#b91c1c' }}>⚠️ {conversionPreview.error}</span>
                    )}
                  </div>
                )}
              </div>

              {/* Current Draft Items Table */}
              <div style={{ marginTop: '16px' }}>
                <div style={{ fontWeight: 'bold', fontSize: '13px', marginBottom: '8px', color: '#1e293b' }}>بنود الإذن الحالية ({items.length}):</div>
                {items.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>المنتج</th>
                          <th>التشغيلة</th>
                          <th>صلاحية التشغيلة</th>
                          <th>الكمية بالإذن</th>
                          <th>ملاحظة FEFO</th>
                          <th>حذف</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map(item => (
                          <tr key={item.finishedLotId}>
                            <td className="strong-cell">{item.productName}</td>
                            <td className="mono">{item.batchNumber}</td>
                            <td>{formatDate(item.expiryDate)}</td>
                            <td>
                              <b>{number(item.quantity)}</b> {item.unit || 'كجم'}
                              {item.enteredUnit && item.enteredUnit !== item.unit && (
                                <small style={{ display: 'block', color: '#64748b' }}>({item.enteredQty} {item.enteredUnit})</small>
                              )}
                            </td>
                            <td>
                              {item.fefoOverrideReason ? (
                                <span style={{ color: '#b45309', fontSize: '12px', fontWeight: 'bold' }}>
                                  ⚠️ استثناء: {item.fefoOverrideReason}
                                </span>
                              ) : (
                                <span style={{ color: '#16a34a', fontSize: '12px' }}>✓ مطابق لـ FEFO</span>
                              )}
                            </td>
                            <td>
                              <button type="button" className="icon-button danger-icon" onClick={() => removeItem(item.finishedLotId)}>×</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr style={{ background: '#f8fafc', fontWeight: 'bold' }}>
                          <td colSpan="3" style={{ padding: '8px' }}>إجمالي كميات الإذن:</td>
                          <td colSpan="3" style={{ padding: '8px' }}>{formatGroupedQuantities(items, it => it.quantity, it => it.unit || 'كجم')}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ) : (
                  <div style={{ padding: '16px', background: '#f8fafc', borderRadius: 6, textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
                    لم يتم إضافة أي تشغيلات إلى الإذن بعد.
                  </div>
                )}
              </div>

              <Field label="ملاحظات الصرف">
                <TextArea rows="2" value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} placeholder="ملاحظات التسليم، رقم الفاتورة الخارجية، السائق..." />
              </Field>

              <div className="form-footer">
                <span className="helper-line">خصم الأرصدة فوري وموثق بدقة مع منع الصرف غير المطابق.</span>
                <Button type="submit" disabled={!items.length}>اعتماد وترحيل إذن الصرف</Button>
              </div>
            </form>
          </Panel>

          {/* History Panel */}
          <Panel>
            <SectionTitle title="سجل أذونات الصرف والتوزيع" subtitle={history.length + ' إذن مسجل'} />
            {history.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>رقم الإذن</th>
                      <th>الجهة المستلمة</th>
                      <th>التاريخ</th>
                      <th>عدد الأصناف</th>
                      <th>المركبة والمندوب</th>
                      <th>الحالة</th>
                      <th>الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map(dsp => (
                      <tr key={dsp.id}>
                        <td className="mono strong-cell">{dsp.code}</td>
                        <td>{dsp.recipientName}</td>
                        <td>{formatDate(dsp.date)}</td>
                        <td>{(dsp.items || []).length} تشغيلة</td>
                        <td>
                          <div>
                            <b>{dsp.vehiclePlateNumber || dsp.vehicleNumber || '—'}</b>
                            {dsp.representativeName && <div><small style={{ color: '#64748b' }}>المندوب: {dsp.representativeName}</small></div>}
                          </div>
                        </td>
                        <td>
                          <Badge status={dsp.status === 'cancelled' ? 'rejected' : 'available'}>
                            {dsp.status === 'cancelled' ? 'ملغي' : 'معتمد'}
                          </Badge>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button type="button" className="mini-btn" onClick={() => printDispatch(dsp.id)}>عرض / طباعة</button>
                            <button type="button" className="mini-btn" onClick={() => onNavigate?.('traceability')} title="شجرة تتبع هذا الإذن">تتبع ➔</button>
                            {dsp.status !== 'cancelled' && (
                              <button type="button" className="mini-btn danger" onClick={() => openCancelDispatch(dsp)}>إلغاء الإذن</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">
                <div className="empty-mark">↗</div>
                <strong>لا توجد أذونات صرف</strong>
                <span>أنشئ أول إذن صرف لتوزيع المنتجات النهائية.</span>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* -------------------- TAB 2: DISTRIBUTOR RETURNS -------------------- */}
      {activeTab === 'returns' && (
        <div className="page-stack">
          <Panel>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '18px' }}>سجل مرتجعات المنتجات من الموزعين</h2>
                <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '13px' }}>
                  المرتجع يدخل الحجر الصحي مباشرة دون زيادة رصيد المتاح، ولا يُعاد للمخزون إلا بقرار فحص جودة صريح يمنع إعادة المنتهي.
                </p>
              </div>
              <Button type="button" onClick={openReturnModal}>
                ＋ تسجيل مرتجع من موزع
              </Button>
            </div>

            {returnsList.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>رقم المرتجع</th>
                      <th>إذن الصرف الأصلي</th>
                      <th>الموزع</th>
                      <th>المنتج</th>
                      <th>رقم التشغيلة</th>
                      <th>الكمية</th>
                      <th>تاريخ المرتجع</th>
                      <th>المستلم</th>
                      <th>السبب</th>
                      <th>الحالة</th>
                      <th>الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {returnsList.map(ret => {
                      const dsp = db.dispatches.find(d => d.id === ret.dispatchId)
                      const lotObj = db.finishedLots.find(l => l.id === ret.finishedLotId)
                      return (
                        <tr key={ret.id}>
                          <td className="mono strong-cell">{ret.code}</td>
                          <td className="mono">{dsp ? dsp.code : '—'}</td>
                          <td>{dsp ? dsp.recipientName : '—'}</td>
                          <td className="strong-cell">{ret.productName || lotObj?.productName || '—'}</td>
                          <td className="mono">{ret.batchNumber || lotObj?.batchNumber || '—'}</td>
                          <td><b>{number(ret.quantity)}</b> {ret.unit || 'كجم'}</td>
                          <td>{formatDate(ret.date)}</td>
                          <td>{ret.receivedBy || '—'}</td>
                          <td>{ret.reason}</td>
                          <td>{returnStatusBadge(ret.status)}</td>
                          <td>
                            {ret.status === 'quarantine' && (
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <button
                                  type="button"
                                  className="mini-btn"
                                  style={{ background: '#0284c7', color: '#fff' }}
                                  onClick={() => openInspectReturn(ret)}
                                >
                                  فحص الجودة
                                </button>
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() => onNavigate?.('quality')}
                                  title="الانتقال لشاشة الجودة المركزية"
                                >
                                  الجودة ➔
                                </button>
                              </div>
                            )}
                            {ret.status !== 'quarantine' && (
                              <span style={{ fontSize: '12px', color: '#64748b' }}>
                                {ret.qcDecision ? ('قرار: ' + ret.qcDecision) : 'تم الفحص'}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">
                <div className="empty-mark">↩</div>
                <strong>لا توجد مرتجعات مسجلة</strong>
                <span>سجّل مرتجعات الموزعين لمتابعتها بالحجر الصحي وإجراء الفحص الرقابي.</span>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* -------------------- RECORD RETURN MODAL -------------------- */}
      {returnModalOpen && (
        <Modal
          isOpen={true}
          onClose={() => !isSubmittingReturn && setReturnModalOpen(false)}
          title="تسجيل مرتجع منتج نهائي من موزع"
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setReturnModalOpen(false)} disabled={isSubmittingReturn}>إلغاء</Button>
              <Button type="submit" form="return-record-form" disabled={isSubmittingReturn || !returnDraft.dispatchId || !returnDraft.finishedLotId || returnableQtyInfo.max <= 0}>
                {isSubmittingReturn ? 'جاري التسجيل...' : 'تسجيل المرتجع وإدخاله الحجر'}
              </Button>
            </>
          }
        >
          <form id="return-record-form" onSubmit={handleSaveReturn}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <Field label="إذن الصرف الأصلي" required>
                <Select
                  value={returnDraft.dispatchId}
                  onChange={e => setReturnDraft({ ...returnDraft, dispatchId: e.target.value, finishedLotId: '', quantity: '' })}
                  required
                >
                  <option value="">اختر إذن الصرف...</option>
                  {db.dispatches
                    .filter(d => d.status !== 'cancelled')
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {d.code} · {d.recipientName} ({formatDate(d.date)})
                      </option>
                    ))}
                </Select>
              </Field>

              <Field label="تشغيلة الصنف المرتجع" required>
                <Select
                  value={returnDraft.finishedLotId}
                  onChange={e => setReturnDraft({ ...returnDraft, finishedLotId: e.target.value, quantity: '' })}
                  disabled={!selectedDispatchForReturn}
                  required
                >
                  <option value="">اختر التشغيلة من الإذن...</option>
                  {(selectedDispatchForReturn?.items || []).map(it => (
                    <option key={it.finishedLotId} value={it.finishedLotId}>
                      {it.productName} · {it.batchNumber} (مصروف: {number(it.quantity)} {it.unit || 'كجم'})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            {selectedItemForReturn && (
              <div style={{ background: '#f8fafc', padding: '10px 14px', borderRadius: 6, border: '1px solid #e2e8f0', margin: '12px 0', fontSize: '13px' }}>
                <div>• الكمية المنصرفة بالإذن: <b>{number(returnableQtyInfo.dispatched)} {selectedItemForReturn.unit || 'كجم'}</b></div>
                <div>• تم إرجاعه سابقاً: <b>{number(returnableQtyInfo.returned)} {selectedItemForReturn.unit || 'كجم'}</b></div>
                <div>• الحد الأقصى القابل للإرجاع حالياً: <b style={{ color: '#0369a1' }}>{number(returnableQtyInfo.max)} {selectedItemForReturn.unit || 'كجم'}</b></div>
                {returnLot && (
                  <div>• تاريخ انتهاء التشغيلة: <b>{formatDate(returnLot.expiryDate)}</b> ({daysUntil(returnLot.expiryDate) < 0 ? 'منتهية الصلاحية' : ('متبقي ' + daysUntil(returnLot.expiryDate) + ' يوم')})</div>
                )}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <Field label="الكمية المرتجعة" required>
                <Input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max={returnableQtyInfo.max}
                  value={returnDraft.quantity}
                  onChange={e => setReturnDraft({ ...returnDraft, quantity: e.target.value })}
                  placeholder={'أقصى حد: ' + returnableQtyInfo.max}
                  required
                />
              </Field>

              <Field label="اسم مستلم المرتجع" required>
                <Input
                  value={returnDraft.receivedBy}
                  onChange={e => setReturnDraft({ ...returnDraft, receivedBy: e.target.value })}
                  placeholder="اسم أمين المخزن أو المسؤول"
                  required
                />
              </Field>
            </div>

            <Field label="سبب الإرجاع" required>
              <Input
                value={returnDraft.reason}
                onChange={e => setReturnDraft({ ...returnDraft, reason: e.target.value })}
                placeholder="سبب الإرجاع (مثال: فائض لدى الموزع، تلف كرتونة، خطأ طلبية...)"
                required
              />
            </Field>

            <Field label="ملاحظات إضافية">
              <TextArea
                rows="2"
                value={returnDraft.notes}
                onChange={e => setReturnDraft({ ...returnDraft, notes: e.target.value })}
                placeholder="حالة التغليف، ملاحظات السائق أو المعاينة المبدئية..."
              />
            </Field>

            <div style={{ background: '#fef3c7', padding: '10px 14px', borderRadius: 6, fontSize: '12px', color: '#92400e', marginTop: '10px' }}>
              ℹ️ تنبيه تشغيلي: تسجيل المرتجع يضعه في الحجر الصحي فوراً، ولا يُضاف للمخزون المتاح إلا بعد قرار فحص جودة رسمي.
            </div>
          </form>
        </Modal>
      )}

      {/* -------------------- INSPECT RETURN MODAL -------------------- */}
      {inspectModalTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isSubmittingInspect && setInspectModalTarget(null)}
          title={'فحص جودة مرتجع: ' + inspectModalTarget.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setInspectModalTarget(null)} disabled={isSubmittingInspect}>إلغاء</Button>
              <Button type="submit" form="inspect-return-form" disabled={isSubmittingInspect}>
                {isSubmittingInspect ? 'جاري الاعتماد...' : 'اعتماد قرار الجودة'}
              </Button>
            </>
          }
        >
          {(() => {
            const lotObj = db.finishedLots.find(l => l.id === inspectModalTarget.finishedLotId)
            const isExpired = lotObj ? daysUntil(lotObj.expiryDate) < 0 : false

            return (
              <form id="inspect-return-form" onSubmit={handleSaveInspectReturn}>
                <div style={{ background: '#f8fafc', padding: '12px', borderRadius: 8, border: '1px solid #e2e8f0', marginBottom: '14px', fontSize: '13px' }}>
                  <div>• رقم المرتجع: <b>{inspectModalTarget.code}</b></div>
                  <div>• المنتج: <b>{inspectModalTarget.productName || lotObj?.productName}</b> (تشغيلة: <b>{inspectModalTarget.batchNumber || lotObj?.batchNumber}</b>)</div>
                  <div>• الكمية بالحجر: <b>{number(inspectModalTarget.quantity)} {inspectModalTarget.unit || 'كجم'}</b></div>
                  <div>• تاريخ الانتهاء: <b>{formatDate(lotObj?.expiryDate)}</b> ({isExpired ? '⚠️ منتهية الصلاحية' : 'صالحة'})</div>
                  <div>• سبب الإرجاع المسجل: <b>{inspectModalTarget.reason}</b></div>
                </div>

                {isExpired && (
                  <div style={{ background: '#fee2e2', border: '1px solid #fca5a5', padding: '10px 14px', borderRadius: 6, color: '#991b1b', fontSize: '13px', marginBottom: '14px' }}>
                    ⛔ <b>قاعدة صارمة:</b> تشغيلة هذا المنتج منتهية الصلاحية؛ يمنع منعاً باتاً إعادتها للمخزون المتاح. يجب رفض المرتجع أو إعدامه بحركة مستقلة.
                  </div>
                )}

                <Field label="قرار مسؤول الجودة" required>
                  <Select
                    value={inspectData.decision}
                    onChange={e => setInspectData({ ...inspectData, decision: e.target.value })}
                    required
                  >
                    {!isExpired && <option value="accept">قبول وإعادة للمخزون المتاح (مطابق للمواصفات)</option>}
                    <option value="rejected">رفض المرتجع (دون زيادة المخزون)</option>
                    <option value="disposal">إعدام المرتجع التالف (دون زيادة المخزون)</option>
                  </Select>
                </Field>

                <Field label="اسم مسؤول فحص الجودة" required>
                  <Input
                    value={inspectData.inspector}
                    onChange={e => setInspectData({ ...inspectData, inspector: e.target.value })}
                    placeholder="اسم الفاحص"
                    required
                  />
                </Field>

                <Field label="ملاحظات وتفاصيل الفحص">
                  <TextArea
                    rows="2"
                    value={inspectData.notes}
                    onChange={e => setInspectData({ ...inspectData, notes: e.target.value })}
                    placeholder="بيان حالة العبوة، درجة الحرارة، أو مبررات الرفض/الإعدام..."
                  />
                </Field>
              </form>
            )
          })()}
        </Modal>
      )}

      {/* -------------------- CANCEL DISPATCH MODAL -------------------- */}
      {cancelTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isCancelling && setCancelTarget(null)}
          title={'تأكيد إلغاء إذن الصرف: ' + cancelTarget.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setCancelTarget(null)} disabled={isCancelling}>تراجع</Button>
              <Button variant="danger" type="button" onClick={handleConfirmCancelDispatch} disabled={isCancelling}>
                {isCancelling ? 'جاري الإلغاء...' : 'تأكيد إلغاء الإذن وعكس الأرصدة'}
              </Button>
            </>
          }
        >
          <div className="confirm-dialog-content">
            <p>
              هل أنت متأكد من رغبتك في إلغاء إذن الصرف <b>[{cancelTarget.code}]</b> الصادر إلى <b>[{cancelTarget.recipientName}]</b>؟
            </p>
            <div className="confirm-details-box">
              <div>• سيتم استعادة كامل كميات التشغيلات المصروفة بهذا الإذن إلى رصيد مخزن المنتج النهائي فوراً.</div>
              <div>• سيتم توثيق حركة عكس الصرف في سجل الحركات المخزنية للأغراض الرقابية.</div>
              <div>• لا يمكن إلغاء الإذن في حال وجود مرتجعات مسجلة عليه (يجب تسوية المرتجع بدلاً من ذلك).</div>
            </div>
          </div>
        </Modal>
      )}

      {/* -------------------- PRINT / VIEW INVOICE MODAL -------------------- */}
      {printed && (
        <Modal
          isOpen={true}
          onClose={() => setSelectedDispatch(null)}
          title={'إذن صرف وتوزيع: ' + printed.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setSelectedDispatch(null)}>إغلاق</Button>
              <Button variant="primary" type="button" onClick={() => window.print()}>طباعة الإذن</Button>
            </>
          }
        >
          <div className="invoice-print-view" style={{ fontSize: '13px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', background: '#f8fafc', padding: '12px', borderRadius: 8, marginBottom: '14px', border: '1px solid #e2e8f0' }}>
              <div><b>المستلم:</b> {printed.recipientName} ({printed.recipientKind})</div>
              <div><b>تاريخ الصرف:</b> {formatDate(printed.date)}</div>
              <div><b>المركبة:</b> {printed.vehiclePlateNumber || printed.vehicleNumber || 'غير محدد'}</div>
              <div><b>المندوب:</b> {printed.representativeName || '—'}</div>
              <div><b>الحالة:</b> {printed.status === 'cancelled' ? 'ملغي' : 'معتمد'}</div>
              <div><b>رقم الهاتف:</b> {printed.recipientPhone || '—'}</div>
              <div style={{ gridColumn: 'span 3' }}><b>ملاحظات:</b> {printed.note || '—'}</div>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '10px' }}>
              <thead>
                <tr style={{ background: '#f1f5f9', borderBottom: '2px solid #cbd5e1' }}>
                  <th style={{ padding: '8px', textAlign: 'right' }}>المنتج</th>
                  <th style={{ padding: '8px', textAlign: 'right' }}>Batch</th>
                  <th style={{ padding: '8px', textAlign: 'right' }}>الصلاحية</th>
                  <th style={{ padding: '8px', textAlign: 'right' }}>الكمية المصروفة</th>
                  <th style={{ padding: '8px', textAlign: 'right' }}>ملاحظات FEFO</th>
                </tr>
              </thead>
              <tbody>
                {(printed.items || []).map((it, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '8px' }}><b>{it.productName}</b></td>
                    <td style={{ padding: '8px', fontFamily: 'monospace' }}>{it.batchNumber}</td>
                    <td style={{ padding: '8px' }}>{formatDate(it.expiryDate)}</td>
                    <td style={{ padding: '8px' }}>
                      <b>{number(it.quantity)}</b> {it.unit || 'كجم'}
                      {it.enteredUnit && it.enteredUnit !== it.unit && (
                        <small style={{ display: 'block', color: '#64748b' }}>({it.enteredQty} {it.enteredUnit})</small>
                      )}
                    </td>
                    <td style={{ padding: '8px', fontSize: '11px', color: it.fefoOverrideReason ? '#b45309' : '#16a34a' }}>
                      {it.fefoOverrideReason ? ('استثناء FEFO: ' + it.fefoOverrideReason) : 'مطابق للأقرب انتهاءً'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: '#f8fafc', fontWeight: 'bold', borderTop: '2px solid #cbd5e1' }}>
                  <td colSpan="3" style={{ padding: '8px' }}>إجمالي الكميات المنصرفة:</td>
                  <td colSpan="2" style={{ padding: '8px' }}>{formatGroupedQuantities(printed.items, it => it.quantity, it => it.unit || 'كجم')}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Modal>
      )}
      {/* -------------------- OFFICIAL A4 PRINT DOCUMENT (ONLY VISIBLE ON PRINT) -------------------- */}
      {printed && (
        <div className="print-document" dir="rtl">
          <div className="print-brand">
            <div>
              <div style={{ fontSize: '18px', fontWeight: 'bold' }}>{db.settings?.factoryName || 'مصنع اللحوم الحديث'}</div>
              <span>نظام إدارة وتتبع مصانع اللحوم (Meat Factory ERP)</span>
            </div>
            <div style={{ textAlign: 'left' }}>
              <div>إذن صرف وتوزيع بضاعة</div>
              <span style={{ fontSize: '13px' }}>كود الإذن: {printed.code}</span>
            </div>
          </div>

          <div className="print-meta">
            <div><strong>جهة الاستلام / الموزع:</strong> {printed.recipientName} ({printed.recipientKind})</div>
            <div><strong>تاريخ الصرف:</strong> {formatDate(printed.date)}</div>
            <div><strong>رقم المركبة:</strong> {printed.vehiclePlateNumber || printed.vehicleNumber || '—'}</div>
            <div><strong>المندوب:</strong> {printed.representativeName || '—'}</div>
            <div><strong>حالة الإذن:</strong> {printed.status === 'cancelled' ? 'ملغي' : 'معتمد'}</div>
            <div><strong>هاتف المستلم:</strong> {printed.recipientPhone || '—'}</div>
            <div style={{ gridColumn: 'span 2' }}><strong>ملاحظات:</strong> {printed.note || '—'}</div>
          </div>

          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>اسم المنتج</th>
                <th>رقم التشغيلة (Batch)</th>
                <th>تاريخ الانتهاء</th>
                <th>الكمية المنصرفة</th>
                <th>مطابقة قاعدة FEFO</th>
              </tr>
            </thead>
            <tbody>
              {(printed.items || []).map((it, idx) => (
                <tr key={idx}>
                  <td>{idx + 1}</td>
                  <td><strong>{it.productName}</strong></td>
                  <td style={{ fontFamily: 'monospace' }}>{it.batchNumber}</td>
                  <td>{formatDate(it.expiryDate)}</td>
                  <td>
                    <strong>{number(it.quantity)}</strong> {it.unit || 'كجم'}
                    {it.enteredUnit && it.enteredUnit !== it.unit && ` (${it.enteredQty} ${it.enteredUnit})`}
                  </td>
                  <td>
                    {it.fefoOverrideReason ? `استثناء: ${it.fefoOverrideReason}` : 'مطابق للأقرب انتهاءً'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="4"><strong>إجمالي الكميات المنصرفة:</strong></td>
                <td colSpan="2"><strong>{formatGroupedQuantities(printed.items, it => it.quantity, it => it.unit || 'كجم')}</strong></td>
              </tr>
            </tfoot>
          </table>

          <div className="print-signatures">
            <span>أمين مخزن المنتج النهائي<br /><br />....................</span>
            <span>مسؤول مراقبة الجودة<br /><br />....................</span>
            <span>السائق / المندوب<br /><br />....................</span>
            <span>المستلم / الموزع<br /><br />....................</span>
          </div>
        </div>
      )}
    </div>
  )
}

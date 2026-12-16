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
  QuickFilterPills,
  SectionTitle,
  Select,
  TextArea,
  WorkflowBar
} from '../components.jsx'
import { addDays, availableRawQuantity, formatDate, makeCode, makeId, movementRow, number, rawStatus, reservedRawQuantities, todayISO, isCountUnit } from '../lib.js'
import {
  createProductionOrder,
  cancelProductionOrder,
  deleteDraftOrder,
  updateOrderStage,
  addStageMeasurement,
  checkOrderStagesCompletion,
  completeProductionOrder,
  calculateOrderRecipeRequirements
} from '../operations.js'

const QUANTITY_EPSILON = 0.000000001
const roundKg = value => Number(Number(value || 0).toFixed(9))

function recipeRequirements(recipe, quantity, productUnit, weightPerUnitKg, db, reserved) {
  try {
    return calculateOrderRecipeRequirements(recipe, quantity, productUnit, weightPerUnitKg, db, reserved)
  } catch (err) {
    return []
  }
}

function allocationPlan(order, db, reserved) {
  const requirements = recipeRequirements(order.recipeSnapshot, order.quantity, order.unit || 'كجم', order.weightPerUnitKg, db, reserved)
  const allocations = []
  const shortages = []

  for (const requirement of requirements) {
    let needed = requirement.required
    const eligibleLots = db.rawLots
      .filter(lot => lot.materialId === requirement.materialId && rawStatus(lot) === 'available')
      .sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate)))
    for (const lot of eligibleLots) {
      if (needed <= QUANTITY_EPSILON) break
      const free = availableRawQuantity(lot, reserved)
      if (free <= QUANTITY_EPSILON) continue
      const quantity = roundKg(Math.min(free, needed))
      if (quantity <= 0) continue
      allocations.push({
        rawLotId: lot.id,
        batchNumber: lot.batchNumber,
        materialId: lot.materialId,
        materialName: lot.materialName,
        supplierName: lot.supplierName,
        unit: lot.unit || requirement.unit || 'كجم',
        quantity
      })
      needed = roundKg(needed - quantity)
    }
    if (needed > QUANTITY_EPSILON) {
      shortages.push({ materialName: requirement.materialName, quantity: needed, unit: requirement.unit || 'كجم' })
    }
  }

  return { requirements, allocations, shortages, canActivate: requirements.length > 0 && shortages.length === 0 }
}

function reservationIssues(order, db) {
  const reservations = Array.isArray(order.reservations) ? order.reservations : []
  if (!reservations.length) return ['لا توجد خامات محجوزة لهذا الأمر. ألغِه وأنشئ أمرًا جديدًا.']
  const orderTotals = new Map()
  for (const reservation of reservations) {
    orderTotals.set(reservation.rawLotId, (orderTotals.get(reservation.rawLotId) || 0) + Number(reservation.quantity || 0))
  }
  const allReserved = reservedRawQuantities(db.productionOrders)
  const issues = []
  for (const [rawLotId, quantity] of orderTotals) {
    const lot = db.rawLots.find(item => item.id === rawLotId)
    if (!lot || rawStatus(lot) !== 'available') {
      issues.push('تشغيلة خام محجوزة انتهت صلاحيتها أو لم تعد متاحة.')
      continue
    }
    if (quantity > Number(lot.remaining || 0) + QUANTITY_EPSILON || Number(allReserved.get(rawLotId) || 0) > Number(lot.remaining || 0) + QUANTITY_EPSILON) {
      issues.push('الرصيد الفعلي لا يغطي الحجز المسجل على إحدى التشغيلات.')
    }
  }
  return [...new Set(issues)]
}

function statusLabel(status) {
  return ({ draft: 'مسودة', active: 'قيد التنفيذ', completed: 'مكتمل', cancelled: 'ملغي' })[status] || status || '—'
}

function stageStatusLabel(status) {
  return ({
    pending: 'بانتظار البدء',
    in_progress: 'قيد التنفيذ',
    completed: 'مكتملة',
    skipped: 'تم التجاوز'
  })[status] || status || 'بانتظار البدء'
}

export default function Production({ db, update, notify, onNavigate, navParams, clearNavParams }) {
  const [draft, setDraft] = useState({ productId: '', quantity: '', productionDate: todayISO(), notes: '' })

  // Handle transient navigation params from shortcuts (e.g. "بدء تصنيع" from Products page)
  useEffect(() => {
    if (['all', 'active', 'draft', 'completed', 'cancelled'].includes(navParams?.productionStatus)) {
      setStatusFilter(navParams.productionStatus)
    }
    if (navParams?.productId) {
      setDraft(prev => ({ ...prev, productId: navParams.productId }))
    }
    if (navParams?.productId || navParams?.productionStatus) clearNavParams?.()
  }, [navParams, clearNavParams])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [lastCompletedOrder, setLastCompletedOrder] = useState(null)

  // Modals state
  const [editingDraftOrder, setEditingDraftOrder] = useState(null)
  const [cancelTargetOrder, setCancelTargetOrder] = useState(null)
  const [deleteDraftTarget, setDeleteDraftTarget] = useState(null)
  const [editingNotesOrder, setEditingNotesOrder] = useState(null)
  const [completeTargetOrder, setCompleteTargetOrder] = useState(null)
  const [completionData, setCompletionData] = useState({ warehouseId: '', locationId: '', location: '', notes: '' })
  const [isProcessing, setIsProcessing] = useState(false)

  // Stage execution modal state
  const [stagesModalOrder, setStagesModalOrder] = useState(null)
  const [stageSkipModal, setStageSkipModal] = useState(null) // { orderId, stage }
  const [skipReasonInput, setSkipReasonInput] = useState('')
  const [measInput, setMeasInput] = useState({ stageId: null, name: '', value: '', unit: '' })

  const product = db.products.find(item => item.id === draft.productId && item.active !== false)
  const isDiscrete = product && isCountUnit(product.baseUnit, db.settings?.units)
  const reserved = useMemo(() => reservedRawQuantities(db.productionOrders), [db.productionOrders])

  const requirements = useMemo(() => product
    ? recipeRequirements(product.recipe, draft.quantity, product.baseUnit || 'كجم', product.weightPerUnitKg, db, reserved)
    : [], [product, draft.quantity, db.materials, db.rawLots, reserved])

  const canCreateDraft = Boolean(
    product &&
    Number(draft.quantity) > 0 &&
    draft.productionDate &&
    draft.productionDate <= todayISO() &&
    product.recipe?.length &&
    product.stages?.length > 0 &&
    (!isDiscrete || (Number(product.weightPerUnitKg) > 0))
  )

  const statusCounts = useMemo(() => {
    const counts = { all: db.productionOrders.length, active: 0, draft: 0, completed: 0, cancelled: 0 }
    for (const o of db.productionOrders) {
      if (counts[o.status] !== undefined) counts[o.status]++
    }
    return counts
  }, [db.productionOrders])

  const orders = useMemo(() => db.productionOrders
    .filter(order => {
      const matchesStatus = statusFilter === 'all' || order.status === statusFilter
      const matchesSearch = !search || [order.code, order.productName, order.batchNumber].join(' ').toLowerCase().includes(search.toLowerCase())
      return matchesStatus && matchesSearch
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))), [db.productionOrders, search, statusFilter])

  const activeCount = db.productionOrders.filter(order => order.status === 'active').length

  // Synchronize modal order reference with active DB
  const currentModalOrder = useMemo(() => {
    if (!stagesModalOrder) return null
    return db.productionOrders.find(o => o.id === stagesModalOrder.id) || stagesModalOrder
  }, [db.productionOrders, stagesModalOrder])

  function createDraft(event) {
    event.preventDefault()
    const opRes = createProductionOrder(db, draft)
    if (!opRes.success) {
      return notify(opRes.error, 'error')
    }

    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) {
      // Storage failed: preserve form state without clearing fields or showing false success
      return
    }

    setDraft({ productId: draft.productId, quantity: '', productionDate: todayISO(), notes: '' })
    notify('تم حفظ أمر التصنيع كمسودة مع تجميد مراحل التصنيع المحددة للمنتج. لم يتم حجز أو خصم خامات.')
  }

  function activateOrder(order) {
    if (order.status !== 'draft') return
    const isNew = order.hasStageWorkflow === true || (order.workflowVersion !== undefined && order.workflowVersion >= 2)
    if (isNew && (!order.stages || order.stages.length === 0)) {
      return notify('لا يمكن تفعيل هذا الأمر؛ يتطلب توثيق خطة مراحل التصنيع المعتمدة للمنتج.', 'error')
    }
    const plan = allocationPlan(order, db, reserved)
    if (!plan.canActivate) {
      const missing = plan.shortages.map(item => item.materialName + ': ' + number(item.quantity) + ' ' + item.unit).join('، ')
      return notify('لا تكفي الخامات المتاحة لتفعيل الأمر' + (missing ? '؛ العجز: ' + missing : ''), 'error')
    }
    const activatedAt = new Date().toISOString()
    const reserveMovements = plan.allocations.map(item => movementRow({
      type: 'reservation',
      typeLabel: 'حجز خام لأمر تصنيع',
      itemName: item.materialName,
      batchNumber: item.batchNumber,
      quantity: item.quantity,
      unit: item.unit || 'كجم',
      reference: order.code,
      note: order.productName
    }))
    const saveRes = update(prev => ({
      ...prev,
      productionOrders: prev.productionOrders.map(item => item.id === order.id
        ? { ...item, status: 'active', reservations: plan.allocations, activatedAt }
        : item),
      movements: [...reserveMovements, ...prev.movements]
    }))
    if (!saveRes?.success) return
    notify('تم تفعيل الأمر وحجز الخامات حسب الأقرب انتهاءً')
  }

  function completeOrder(order) {
    if (order.status !== 'active') return

    // 1. Check manufacturing stages completion
    const stagesCheck = checkOrderStagesCompletion(order)
    if (!stagesCheck.canComplete) {
      setStagesModalOrder(order)
      return notify('لا يمكن إكمال التصنيع قبل إتمام جميع المراحل الإلزامية: ' + stagesCheck.pendingMandatory.join('، '), 'error')
    }

    // 2. Check reservation issues
    const issues = reservationIssues(order, db)
    if (issues.length) return notify(issues[0] + ' لا يمكن إكمال التصنيع قبل مراجعة الحجز.', 'error')

    setCompletionData({ warehouseId: '', locationId: '', location: '', notes: '' })
    setCompleteTargetOrder(order)
  }

  function handleConfirmCompleteOrder() {
    if (!completeTargetOrder) return
    const opRes = completeProductionOrder(db, completeTargetOrder.id, completionData)
    if (!opRes.success) return notify(opRes.error, 'error')

    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return

    const orderCode = completeTargetOrder.code
    const finishedLot = opRes.finishedLot
    setLastCompletedOrder({
      code: orderCode,
      batchNumber: finishedLot?.batchNumber || completeTargetOrder.batchNumber || orderCode,
      productName: completeTargetOrder.productName
    })
    setCompleteTargetOrder(null)
    if (stagesModalOrder?.id === completeTargetOrder.id) {
      setStagesModalOrder(null)
    }
    notify('اكتمل التصنيع بعد استيفاء جميع المراحل؛ تم خصم الخامات وسُجلت تشغيلة المنتج النهائي ' + orderCode)
  }

  // --- Stage Execution Handlers inside Modal ---
  function handleStartStage(orderId, stageId) {
    const res = updateOrderStage(db, orderId, stageId, {
      status: 'in_progress',
      startTime: new Date().toISOString()
    })
    if (!res.success) return notify(res.error, 'error')
    update(() => res.store)
    notify('تم بدء تنفيذ المرحلة وتوثيق وقت البدء')
  }

  function handleCompleteStage(orderId, stageId, note = '') {
    const res = updateOrderStage(db, orderId, stageId, {
      status: 'completed',
      endTime: new Date().toISOString(),
      notes: note
    })
    if (!res.success) return notify(res.error, 'error')
    update(() => res.store)
    notify('تم إتمام المرحلة وتوثيق وقت الانتهاء بنجاح')
  }

  function openSkipModal(order, stage) {
    if (stage.isMandatory !== false) {
      return notify('لا يمكن تجاوز مرحلة إلزامية في خطة تصنيع هذا المنتج.', 'error')
    }
    setStageSkipModal({ orderId: order.id, stage })
    setSkipReasonInput('')
  }

  function confirmSkipStage() {
    if (!stageSkipModal) return
    const reason = skipReasonInput.trim()
    if (!reason) return notify('يجب إدخال سبب التجاوز لاعتماد تخطي المرحلة الاختيارية', 'error')

    const res = updateOrderStage(db, stageSkipModal.orderId, stageSkipModal.stage.id, {
      status: 'skipped',
      endTime: new Date().toISOString(),
      skipReason: reason
    })
    if (!res.success) return notify(res.error, 'error')
    update(() => res.store)
    setStageSkipModal(null)
    notify('تم تجاوز المرحلة الاختيارية وتوثيق سبب التجاوز')
  }

  function handleAddMeasurement(orderId, stageId) {
    if (!measInput.name.trim() || !measInput.value.trim()) {
      return notify('أدخل اسم القياس وقيمته ووحدته (اختياري)', 'error')
    }
    const res = addStageMeasurement(db, orderId, stageId, measInput)
    if (!res.success) return notify(res.error, 'error')
    update(() => res.store)
    setMeasInput({ stageId: null, name: '', value: '', unit: '' })
    notify('تم تسجيل القياس في سجل المرحلة')
  }

  // --- Draft Edit Handlers ---
  function openEditDraft(order) {
    setEditingDraftOrder({
      id: order.id,
      code: order.code,
      productId: order.productId,
      quantity: String(order.quantity),
      productionDate: order.productionDate,
      notes: order.notes || ''
    })
  }

  function handleSaveEditDraft(e) {
    e.preventDefault()
    if (!editingDraftOrder) return
    const qty = Number(editingDraftOrder.quantity)
    if (!Number.isFinite(qty) || qty <= 0) return notify('كمية الإنتاج يجب أن تكون رقماً موجباً أكبر من صفر', 'error')
    if (!editingDraftOrder.productionDate || editingDraftOrder.productionDate > todayISO()) {
      return notify('أدخل تاريخ إنتاج صحيحاً غير مستقبلي', 'error')
    }
    const prd = db.products.find(p => p.id === editingDraftOrder.productId && p.active !== false)
    if (!prd) return notify('اختر منتجاً نشطاً', 'error')

    const isDisc = isCountUnit(prd.baseUnit, db.settings?.units)
    if (isDisc && (!prd.weightPerUnitKg || Number(prd.weightPerUnitKg) <= 0)) {
      return notify('المنتج بالعبوة يتطلب وزناً محدداً للوحدة بالكيلوجرام لحساب الوصفة', 'error')
    }

    const saveRes = update(prev => ({
      ...prev,
      productionOrders: prev.productionOrders.map(o => o.id === editingDraftOrder.id ? {
        ...o,
        productId: prd.id,
        productName: prd.name,
        quantity: qty,
        unit: prd.baseUnit || 'كجم',
        weightPerUnitKg: prd.weightPerUnitKg || null,
        productionDate: editingDraftOrder.productionDate,
        notes: (editingDraftOrder.notes || '').trim(),
        productShelfDays: Number(prd.shelfDays),
        productStorageType: prd.storageType,
        recipeSnapshot: (prd.recipe || []).map(row => ({
          ...row,
          materialName: db.materials.find(m => m.id === row.materialId)?.name || 'خامة',
          unit: row.unit || db.materials.find(m => m.id === row.materialId)?.baseUnit || 'كجم'
        }))
      } : o)
    }))
    if (!saveRes?.success) return

    setEditingDraftOrder(null)
    notify('تم تحديث مسودة أمر التصنيع بنجاح')
  }

  // --- Draft Delete Handlers ---
  function openDeleteDraft(order) {
    setDeleteDraftTarget(order)
  }

  function handleConfirmDeleteDraft() {
    if (!deleteDraftTarget) return
    const opRes = deleteDraftOrder(db, deleteDraftTarget.id)
    if (!opRes.success) return notify(opRes.error, 'error')
    setIsProcessing(true)
    try {
      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return
      notify('تم حذف مسودة أمر التصنيع [' + deleteDraftTarget.code + '] نهائياً')
      setDeleteDraftTarget(null)
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Cancel Order Handlers ---
  function openCancelOrder(order) {
    if (order.status === 'cancelled') return notify('هذا الأمر ملغي بالفعل', 'warning')
    setCancelTargetOrder(order)
  }

  function handleConfirmCancelOrder() {
    if (!cancelTargetOrder) return
    if (cancelTargetOrder.status === 'cancelled') {
      setCancelTargetOrder(null)
      return
    }

    const opRes = cancelProductionOrder(db, cancelTargetOrder.id)
    if (!opRes.success) return notify(opRes.error, 'error')

    setIsProcessing(true)
    try {
      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      const wasActive = cancelTargetOrder.status === 'active'
      setCancelTargetOrder(null)
      notify(wasActive ? 'تم إلغاء الأمر وتحرير حجز الخامات، مع الحفاظ على سجل مراحل التشغيل المنفذة' : 'تم إلغاء مسودة أمر التصنيع')
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Completed Order Notes Edit ---
  function openEditNotes(order) {
    setEditingNotesOrder({ id: order.id, code: order.code, notes: order.notes || '' })
  }

  function handleSaveNotes(e) {
    e.preventDefault()
    if (!editingNotesOrder) return
    const saveRes = update(prev => ({
      ...prev,
      productionOrders: prev.productionOrders.map(o => o.id === editingNotesOrder.id ? {
        ...o,
        notes: (editingNotesOrder.notes || '').trim()
      } : o)
    }))
    if (!saveRes?.success) return
    setEditingNotesOrder(null)
    notify('تم تحديث ملاحظات أمر التصنيع بنجاح')
  }

  return (
    <div className="page-stack">
      <WorkflowBar
        currentStep="production"
        onNavigate={onNavigate}
        nextStep="finished"
        nextLabel="مخزن المنتج النهائي"
      />

      <PageHeading
        eyebrow="التشغيل وتوثيق المراحل"
        title="أوامر التصنيع وتوثيق مراحل التشغيل"
        description="أنشئ مسودة بأمر التصنيع، ثم فعّل الأمر لحجز الخامات حسب الأقرب انتهاءً FEFO، وتابع توثيق مراحل التشغيل والقياسات قبل إكمال التصنيع."
      />

      {lastCompletedOrder && (
        <ActionBanner
          variant="success"
          title={`تم إتمام تصنيع الأمر [${lastCompletedOrder.code}] بنجاح!`}
          description={`تم خصم الخامات المحجوزة وتوثيق تشغيلة المنتج النهائي (${lastCompletedOrder.batchNumber}) بمخزن المنتج النهائي.`}
          actionLabel="الانتقال لمخزن المنتج النهائي لمراجعة التشغيلة ➔"
          onAction={() => onNavigate?.('finished')}
        />
      )}

      {!db.products.some(item => item.active !== false && item.recipe?.length) && (
        <Panel className="notice-panel">
          <span className="notice-symbol">!</span>
          <div>
            <strong>لا توجد وصفات جاهزة للتصنيع</strong>
            <p>أضف الخامات والموردين، ثم عرّف منتجًا ووصفة ومراحل التشغيل قبل بدء التصنيع.</p>
          </div>
        </Panel>
      )}

      <Panel>
        <form onSubmit={createDraft}>
          <div className="form-heading">
            <div>
              <h2>إنشاء أمر تصنيع جديد</h2>
              <p>يتم تجميد نسخة ثابتة من مراحل التشغيل ووصفة المنتج داخل الأمر فور إنشائه.</p>
            </div>
            <span className="step-chip">06 <i>تصنيع</i></span>
          </div>

          <div className="production-form">
            <Field label="المنتج" required>
              <Select value={draft.productId} onChange={event => setDraft({ ...draft, productId: event.target.value })}>
                <option value="">اختر المنتج</option>
                {db.products.filter(item => item.active !== false && item.recipe?.length).map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name} · وحدة [{item.baseUnit || 'كجم'}] · صلاحية {item.shelfDays} يوم
                  </option>
                ))}
              </Select>
            </Field>

            <Field label={'كمية المنتج النهائي (' + (product?.baseUnit || 'كجم') + ')'} required>
              <Input
                type="number"
                min={isDiscrete ? "1" : "0.01"}
                step={isDiscrete ? "1" : "0.01"}
                value={draft.quantity}
                onChange={event => setDraft({ ...draft, quantity: event.target.value })}
                placeholder="0.00"
              />
            </Field>

            <Field label="تاريخ الإنتاج المخطط" required>
              <Input type="date" max={todayISO()} value={draft.productionDate} onChange={event => setDraft({ ...draft, productionDate: event.target.value })} />
            </Field>
          </div>

          {isDiscrete && product?.weightPerUnitKg && (
            <div style={{ padding: '8px 12px', background: '#f0fdf4', borderRadius: 6, border: '1px solid #bbf7d0', fontSize: '12px', color: '#166534', marginBottom: '12px' }}>
              ⚖️ <b>حساب الوصفة بالوزن المكافئ:</b> المنتج بوحدة [{product.baseUnit}] بوزن {product.weightPerUnitKg} كجم/وحدة.
              إجمالي وزن التشغيلة: <b>{Number(draft.quantity || 0) * Number(product.weightPerUnitKg)} كجم</b>.
            </div>
          )}

          <Field label="ملاحظات أمر التصنيع">
            <TextArea rows="2" value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} placeholder="الخط، الوردية، مواصفات خاصة..." />
          </Field>

          {product && (
            <div className="requirements-box">
              <SectionTitle title="احتياج الخامات المقدر عند التفعيل" subtitle="المتاح محسوب بعد خصم حجوزات أوامر التصنيع النشطة ومطابقة وحدة الخامة." />
              {requirements.map(row => (
                <div className="requirement-row" key={row.materialId}>
                  <span className="requirement-mark">{row.enough ? '✓' : '!'}</span>
                  <span className="requirement-name">{row.materialName}</span>
                  <span>مطلوب <b>{number(row.required)} {row.unit}</b></span>
                  <span>متاح <b className={row.enough ? 'text-green' : 'text-red'}>{number(row.available)} {row.unit}</b></span>
                  <Badge status={row.enough ? 'available' : 'rejected'}>
                    {row.enough ? 'يكفي للتفعيل' : 'عجز ' + number(Math.max(0, row.required - row.available)) + ' ' + row.unit}
                  </Badge>
                </div>
              ))}

              <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px dashed #cbd5e1', fontSize: '13px', color: '#475569' }}>
                <b>مراحل التصنيع التي ستُنسخ للأمر:</b>{' '}
                {(product.stages || []).length > 0
                  ? product.stages.map((s, idx) => s.name + (s.isMandatory !== false ? ' (إلزامية)' : ' (اختيارية)')).join(' ← ')
                  : 'لا توجد مراحل محددة للمنتج (سيتم إنشاء الأمر بدون مراحل تشغيل تفصيلية).'}
              </div>
            </div>
          )}

          <div className="form-footer">
            <span className="helper-line">لا تظهر تشغيلة المنتج النهائي في المخزون إلا بعد إتمام كافة المراحل الإلزامية وإكمال الأمر.</span>
            <Button type="submit" disabled={!canCreateDraft}>حفظ كمسودة</Button>
          </div>
        </form>
      </Panel>

      <Panel>
        <div className="inventory-toolbar">
          <SectionTitle
            title="سجل أوامر التصنيع ومراحلها"
            subtitle={number(orders.length, 0) + ' أمر معروض · ' + number(activeCount, 0) + ' قيد التنفيذ'}
          />
          <div className="toolbar-controls">
            <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث بالمنتج أو رقم الأمر" />
          </div>
        </div>

        <QuickFilterPills
          pills={[
            { key: 'all', label: 'كل الأوامر', count: statusCounts.all },
            { key: 'active', label: 'قيد التنفيذ', count: statusCounts.active },
            { key: 'draft', label: 'مسودات', count: statusCounts.draft },
            { key: 'completed', label: 'مكتمل', count: statusCounts.completed },
            { key: 'cancelled', label: 'ملغي', count: statusCounts.cancelled }
          ]}
          activeKey={statusFilter}
          onChange={setStatusFilter}
        />

        {orders.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>رقم الأمر</th>
                  <th>المنتج</th>
                  <th>الكمية</th>
                  <th>تاريخ الإنتاج</th>
                  <th>مراحل التشغيل</th>
                  <th>الحالة</th>
                  <th>الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(order => {
                  const plan = order.status === 'draft' ? allocationPlan(order, db, reserved) : null
                  const issues = order.status === 'active' ? reservationIssues(order, db) : []
                  const stages = Array.isArray(order.stages) ? order.stages : []
                  const stagesCount = stages.length
                  const completedStages = stages.filter(s => s.status === 'completed' || s.status === 'skipped').length
                  const hasPendingMandatory = stages.some(s => s.isMandatory !== false && s.status !== 'completed')

                  return (
                    <tr key={order.id}>
                      <td className="mono strong-cell">{order.code}</td>
                      <td>{order.productName}</td>
                      <td><b>{number(order.quantity)}</b> {order.unit || 'كجم'}</td>
                      <td>{formatDate(order.productionDate)}</td>
                      <td>
                        {stagesCount > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 'bold' }}>
                              {completedStages} من {stagesCount} مراحل مكتملة
                            </span>
                            <div style={{ width: '100px', height: '6px', background: '#e2e8f0', borderRadius: '3px', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: ((completedStages / stagesCount) * 100) + '%',
                                  height: '100%',
                                  background: hasPendingMandatory ? '#0284c7' : '#16a34a'
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '12px' }}>سجل قديم غير مفصل</span>
                        )}
                      </td>
                      <td><Badge status={order.status}>{statusLabel(order.status)}</Badge></td>
                      <td>
                        <div className="order-actions">
                          <button
                            type="button"
                            className="mini-btn edit-btn"
                            onClick={() => setStagesModalOrder(order)}
                            title="عرض تفاصيل الأمر ومراحل التشغيل والقياسات"
                          >
                            مراحل التشغيل والتفاصيل 🔍
                          </button>

                          {order.status === 'draft' && (
                            <>
                              <Button variant="outline" disabled={!plan?.canActivate} onClick={() => activateOrder(order)}>تفعيل الأمر</Button>
                              <button type="button" className="mini-btn edit-btn" onClick={() => openEditDraft(order)} title="تعديل المسودة">تعديل</button>
                              <button type="button" className="mini-btn danger" onClick={() => openDeleteDraft(order)} title="حذف المسودة">حذف</button>
                              <button type="button" className="mini-btn" onClick={() => openCancelOrder(order)} title="إلغاء المسودة">إلغاء</button>
                            </>
                          )}

                          {order.status === 'active' && (
                            <>
                              <Button
                                disabled={issues.length > 0 || hasPendingMandatory}
                                onClick={() => completeOrder(order)}
                                title={hasPendingMandatory ? 'يجب إتمام جميع المراحل الإلزامية أولاً' : 'إكمال التصنيع'}
                              >
                                إكمال التصنيع
                              </Button>
                              <button type="button" className="mini-btn danger" onClick={() => openCancelOrder(order)} title="إلغاء الأمر وتحرير الخامات">إلغاء وتحرير</button>
                            </>
                          )}

                          {order.status === 'completed' && (
                            <>
                              <button type="button" className="mini-btn success" onClick={() => onNavigate?.('finished')} title="الانتقال لمخزن المنتج النهائي لمراجعة التشغيلة">المخزن ➔</button>
                              <button type="button" className="mini-btn" onClick={() => onNavigate?.('traceability')} title="شجرة تتبع هذا الأمر">تتبع ➔</button>
                              <button type="button" className="mini-btn" onClick={() => openEditNotes(order)} title="تعديل الملاحظات">ملاحظات</button>
                            </>
                          )}
                        </div>

                        {order.status === 'draft' && !plan?.canActivate && (
                          <small className="order-action-note" style={{ display: 'block', marginTop: '4px' }}>
                            {plan?.shortages.map(item => 'عجز ' + item.materialName + ' ' + number(item.quantity) + ' ' + item.unit).join(' · ') || 'لا توجد خامات كافية للتفعيل'}
                          </small>
                        )}
                        {order.status === 'active' && issues.length > 0 && (
                          <small className="order-action-note order-error-note" style={{ display: 'block', marginTop: '4px' }}>{issues[0]}</small>
                        )}
                        {order.status === 'active' && hasPendingMandatory && (
                          <small className="order-action-note" style={{ color: '#d97706', display: 'block', marginTop: '4px' }}>
                            بانتظار إتمام المراحل الإلزامية قبل الإكمال
                          </small>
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
            <div className="empty-mark">⚙</div>
            <strong>لا توجد أوامر تصنيع</strong>
            <span>أكمل إعداد المنتجات والوصفات، ثم أنشئ أول أمر كمسودة.</span>
          </div>
        )}
      </Panel>

      {/* -------------------- STAGES EXECUTION & DETAILS MODAL -------------------- */}
      {currentModalOrder && (
        <Modal
          isOpen={true}
          onClose={() => setStagesModalOrder(null)}
          title={'مراحل تشغيل وتفاصيل أمر التصنيع: ' + currentModalOrder.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setStagesModalOrder(null)}>إغلاق</Button>
              {currentModalOrder.status === 'active' && (
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => {
                    completeOrder(currentModalOrder)
                  }}
                  disabled={checkOrderStagesCompletion(currentModalOrder).canComplete === false}
                >
                  إكمال التصنيع الآن
                </Button>
              )}
            </>
          }
        >
          <div className="stages-modal-container">
            {/* Header info */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', background: '#f8fafc', padding: '12px', borderRadius: 8, marginBottom: '16px', border: '1px solid #e2e8f0', fontSize: '13px' }}>
              <div><small style={{ color: '#64748b' }}>المنتج:</small> <b>{currentModalOrder.productName}</b></div>
              <div><small style={{ color: '#64748b' }}>الكمية:</small> <b>{number(currentModalOrder.quantity)} {currentModalOrder.unit || 'كجم'}</b></div>
              <div><small style={{ color: '#64748b' }}>تاريخ الإنتاج:</small> <b>{formatDate(currentModalOrder.productionDate)}</b></div>
              <div><small style={{ color: '#64748b' }}>الحالة العامة:</small> <Badge status={currentModalOrder.status}>{statusLabel(currentModalOrder.status)}</Badge></div>
            </div>

            {/* Stages Section */}
            <h3 style={{ fontSize: '15px', fontWeight: 'bold', marginBottom: '10px', color: '#1e293b' }}>
              مراحل التصنيع وتوثيق القياسات والتنفيذ:
            </h3>

            {(!currentModalOrder.stages || currentModalOrder.stages.length === 0) ? (
              <div style={{ padding: '20px', background: '#f8fafc', borderRadius: 8, textAlign: 'center', color: '#64748b' }}>
                <div style={{ fontSize: '24px', marginBottom: '6px' }}>📋</div>
                <b>سجل قديم غير مفصل</b>
                <p style={{ margin: '4px 0 0 0', fontSize: '13px' }}>
                  تم إنشاء هذا الأمر قبل تفعيل توثيق مراحل التصنيع التفصيلية. يظل السجل قابلاً للتتبع والاستعراض دون تغيير تاريخه.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {currentModalOrder.stages.map((stage, sIdx) => {
                  const isMandatory = stage.isMandatory !== false
                  const isCurrentOrderActive = currentModalOrder.status === 'active'
                  const canActOnStage = sIdx === 0 || currentModalOrder.stages.slice(0, sIdx).every(p => p.status === 'completed' || p.status === 'skipped')

                  return (
                    <div
                      key={stage.id || sIdx}
                      style={{
                        border: '1px solid #cbd5e1',
                        borderRadius: 8,
                        padding: '12px',
                        background: stage.status === 'completed' ? '#f0fdf4' : stage.status === 'in_progress' ? '#f0f9ff' : stage.status === 'skipped' ? '#fffbeb' : '#ffffff'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontWeight: 'bold', fontSize: '14px', color: '#0f172a' }}>
                            {sIdx + 1}. {stage.name}
                          </span>
                          <span
                            style={{
                              fontSize: '11px',
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: isMandatory ? '#fee2e2' : '#e2e8f0',
                              color: isMandatory ? '#991b1b' : '#334155',
                              fontWeight: 'bold'
                            }}
                          >
                            {isMandatory ? 'إلزامية' : 'اختيارية'}
                          </span>
                          <Badge status={stage.status === 'completed' ? 'available' : stage.status === 'in_progress' ? 'active' : stage.status === 'skipped' ? 'expired' : 'blocked'}>
                            {stageStatusLabel(stage.status)}
                          </Badge>
                        </div>

                        {/* Stage Action Buttons for active order */}
                        {isCurrentOrderActive && (
                          <div style={{ display: 'flex', gap: '6px' }}>
                            {stage.status === 'pending' && (
                              <button
                                type="button"
                                className="mini-btn edit-btn"
                                onClick={() => handleStartStage(currentModalOrder.id, stage.id)}
                                disabled={!canActOnStage}
                                title={!canActOnStage ? 'لا يمكن بدء هذه المرحلة قبل إتمام أو تجاوز المراحل السابقة' : 'بدء تنفيذ المرحلة'}
                                style={!canActOnStage ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                              >
                                ▶ بدء المرحلة
                              </button>
                            )}

                            {stage.status === 'in_progress' && (
                              <button
                                type="button"
                                className="mini-btn"
                                style={{ background: '#16a34a', color: '#fff' }}
                                onClick={() => handleCompleteStage(currentModalOrder.id, stage.id)}
                              >
                                ✓ إنهاء المرحلة
                              </button>
                            )}

                            {stage.status !== 'completed' && stage.status !== 'skipped' && !isMandatory && (
                              <button
                                type="button"
                                className="mini-btn"
                                style={{ background: '#f59e0b', color: '#fff' }}
                                onClick={() => openSkipModal(currentModalOrder, stage)}
                              >
                                ↷ تجاوز المرحلة
                              </button>
                            )}

                            <button
                              type="button"
                              className="mini-btn"
                              onClick={() => setMeasInput({ stageId: stage.id, name: '', value: '', unit: '' })}
                              title="تسجيل قراءة أو قياس"
                            >
                              ＋ قياس
                            </button>
                          </div>
                        )}
                      </div>

                      {stage.description && (
                        <div style={{ fontSize: '12px', color: '#475569', marginBottom: '6px' }}>
                          <b>إرشادات:</b> {stage.description}
                        </div>
                      )}

                      {/* Timing & notes */}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '12px', color: '#475569', marginTop: '6px' }}>
                        <div>وقت البدء: <b>{stage.startTime ? new Date(stage.startTime).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}</b></div>
                        <div>وقت الانتهاء: <b>{stage.endTime ? new Date(stage.endTime).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}</b></div>
                        {stage.notes && <div>ملاحظات: <b>{stage.notes}</b></div>}
                        {stage.skipReason && <div style={{ color: '#b45309' }}>سبب التجاوز: <b>{stage.skipReason}</b></div>}
                      </div>

                      {/* Recorded measurements */}
                      {Array.isArray(stage.measurements) && stage.measurements.length > 0 && (
                        <div style={{ marginTop: '8px', padding: '6px 10px', background: '#f1f5f9', borderRadius: 6 }}>
                          <span style={{ fontSize: '11px', fontWeight: 'bold', color: '#334155' }}>القياسات المسجلة: </span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                            {stage.measurements.map((m, mIdx) => (
                              <span
                                key={m.id || mIdx}
                                style={{ padding: '2px 8px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: '12px' }}
                              >
                                <b>{m.name}:</b> {m.value} {m.unit || ''}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Inline Add Measurement Form */}
                      {measInput.stageId === stage.id && (
                        <div style={{ marginTop: '10px', padding: '10px', background: '#ffffff', borderRadius: 6, border: '1px dashed #0284c7' }}>
                          <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#0369a1', marginBottom: '6px' }}>
                            إضافة قياس لمرحلة [{stage.name}]:
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto auto', gap: '8px', alignItems: 'center' }}>
                            <Input
                              value={measInput.name}
                              onChange={e => setMeasInput({ ...measInput, name: e.target.value })}
                              placeholder="اسم القياس (مثال: حرارة الفرم، لزوجة)"
                            />
                            <Input
                              value={measInput.value}
                              onChange={e => setMeasInput({ ...measInput, value: e.target.value })}
                              placeholder="القيمة"
                            />
                            <Input
                              value={measInput.unit}
                              onChange={e => setMeasInput({ ...measInput, unit: e.target.value })}
                              placeholder="الوحدة (مثال: °C)"
                            />
                            <Button type="button" variant="primary" onClick={() => handleAddMeasurement(currentModalOrder.id, stage.id)}>حفظ</Button>
                            <Button type="button" variant="text" onClick={() => setMeasInput({ stageId: null, name: '', value: '', unit: '' })}>إلغاء</Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* -------------------- SKIP OPTIONAL STAGE MODAL -------------------- */}
      {stageSkipModal && (
        <Modal
          isOpen={true}
          onClose={() => setStageSkipModal(null)}
          title={'تجاوز المرحلة الاختيارية: ' + stageSkipModal.stage.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setStageSkipModal(null)}>إلغاء</Button>
              <Button variant="primary" type="button" onClick={confirmSkipStage}>تأكيد التجاوز</Button>
            </>
          }
        >
          <div className="confirm-dialog-content">
            <p>
              أنت على وشك تجاوز المرحلة الاختيارية <b>[{stageSkipModal.stage.name}]</b>.
              يجب تسجيل سبب التجاوز للأغراض الرقابية والتتبع.
            </p>
            <Field label="سبب التجاوز" required>
              <TextArea
                rows="3"
                value={skipReasonInput}
                onChange={e => setSkipReasonInput(e.target.value)}
                placeholder="اكتب سبب تجاوز المرحلة (مثال: طلب العميل منتج غير مدخن، تخطي مرحلة التعتيق...)"
              />
            </Field>
          </div>
        </Modal>
      )}

      {/* -------------------- EDIT DRAFT ORDER MODAL -------------------- */}
      {editingDraftOrder && (
        <Modal
          isOpen={true}
          onClose={() => setEditingDraftOrder(null)}
          title={'تعديل مسودة أمر التصنيع: ' + editingDraftOrder.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingDraftOrder(null)}>إلغاء</Button>
              <Button type="submit" form="edit-draft-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-draft-form" onSubmit={handleSaveEditDraft}>
            <Field label="المنتج" required>
              <Select
                value={editingDraftOrder.productId}
                onChange={e => setEditingDraftOrder({ ...editingDraftOrder, productId: e.target.value })}
                required
              >
                <option value="">اختر المنتج</option>
                {db.products.filter(p => p.active !== false && p.recipe?.length).map(p => (
                  <option key={p.id} value={p.id}>{p.name} · وحدة [{p.baseUnit || 'كجم'}]</option>
                ))}
              </Select>
            </Field>
            <div className="two-fields">
              <Field label="كمية المنتج النهائي" required>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={editingDraftOrder.quantity}
                  onChange={e => setEditingDraftOrder({ ...editingDraftOrder, quantity: e.target.value })}
                  required
                />
              </Field>
              <Field label="تاريخ الإنتاج المخطط" required>
                <Input
                  type="date"
                  max={todayISO()}
                  value={editingDraftOrder.productionDate}
                  onChange={e => setEditingDraftOrder({ ...editingDraftOrder, productionDate: e.target.value })}
                  required
                />
              </Field>
            </div>
            <Field label="ملاحظات">
              <TextArea
                rows="2"
                value={editingDraftOrder.notes}
                onChange={e => setEditingDraftOrder({ ...editingDraftOrder, notes: e.target.value })}
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* -------------------- CANCEL ORDER CONFIRM MODAL -------------------- */}
      {cancelTargetOrder && (
        <Modal
          isOpen={true}
          onClose={() => !isProcessing && setCancelTargetOrder(null)}
          title={'تأكيد إلغاء أمر التصنيع: ' + cancelTargetOrder.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setCancelTargetOrder(null)} disabled={isProcessing}>تراجع</Button>
              <Button variant="danger" type="button" onClick={handleConfirmCancelOrder} disabled={isProcessing}>
                {isProcessing ? 'جاري الإلغاء...' : 'تأكيد إلغاء الأمر'}
              </Button>
            </>
          }
        >
          <div className="confirm-dialog-content">
            <p>
              هل أنت متأكد من إلغاء أمر التصنيع <b>[{cancelTargetOrder.code}]</b> لمنتج <b>[{cancelTargetOrder.productName}]</b>؟
            </p>
            {cancelTargetOrder.status === 'active' ? (
              <div className="confirm-details-box">
                <div>• سيتم تحرير كافة الخامات المحجوزة للأمر وعودتها للمخزون المتاح فوراً.</div>
                <div>• سيتم الاحتفاظ بسجل وتوقيتات مراحل التشغيل التي تم تنفيذها للأغراض الرقابية والتتبع.</div>
              </div>
            ) : (
              <div className="confirm-details-box">
                <div>• هذا الأمر في حالة مسودة، ولم يتم حجز أو استهلاك خامات له.</div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* -------------------- DELETE DRAFT ORDER MODAL -------------------- */}
      {deleteDraftTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isProcessing && setDeleteDraftTarget(null)}
          title={'تأكيد حذف مسودة أمر التصنيع: ' + deleteDraftTarget.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setDeleteDraftTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button variant="danger" type="button" onClick={handleConfirmDeleteDraft} disabled={isProcessing}>
                {isProcessing ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}
              </Button>
            </>
          }
        >
          <div className="confirm-dialog-content">
            <p>هل أنت متأكد من حذف مسودة أمر التصنيع <b>[{deleteDraftTarget.code}]</b> نهائياً؟ هذا الإجراء لا يمكن التراجع عنه.</p>
          </div>
        </Modal>
      )}

      {/* -------------------- EDIT NOTES MODAL -------------------- */}
      {editingNotesOrder && (
        <Modal
          isOpen={true}
          onClose={() => setEditingNotesOrder(null)}
          title={'تعديل ملاحظات أمر التصنيع: ' + editingNotesOrder.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingNotesOrder(null)}>إلغاء</Button>
              <Button type="submit" form="edit-notes-form">حفظ الملاحظات</Button>
            </>
          }
        >
          <form id="edit-notes-form" onSubmit={handleSaveNotes}>
            <Field label="الملاحظات">
              <TextArea
                rows="4"
                value={editingNotesOrder.notes}
                onChange={e => setEditingNotesOrder({ ...editingNotesOrder, notes: e.target.value })}
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* -------------------- COMPLETE ORDER MODAL -------------------- */}
      {completeTargetOrder && (
        <Modal
          isOpen={true}
          onClose={() => setCompleteTargetOrder(null)}
          title={'إكمال أمر التصنيع وتخزين المنتج: ' + completeTargetOrder.code}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setCompleteTargetOrder(null)}>إلغاء</Button>
              <Button variant="primary" type="button" onClick={handleConfirmCompleteOrder}>تأكيد إكمال التصنيع</Button>
            </>
          }
        >
          <div className="stack-form">
            <div style={{ padding: '10px 14px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', marginBottom: '12px' }}>
              <div><b>المنتج:</b> {completeTargetOrder.productName}</div>
              <div><b>الكمية التامة:</b> {number(completeTargetOrder.quantity)} {completeTargetOrder.unit || 'كجم'}</div>
            </div>

            <Field label="مخزن الاستلام النهائي">
              <Select value={completionData.warehouseId} onChange={e => setCompletionData({ ...completionData, warehouseId: e.target.value, locationId: '' })}>
                <option value="">اختر المخزن (اختياري)</option>
                {(db.warehouses || []).filter(w => w.active !== false).map(w => (
                  <option key={w.id} value={w.id}>{w.name} [{w.category || 'عام'}]</option>
                ))}
              </Select>
            </Field>

            <Field label="موقع التخزين بالمخزن">
              <Select value={completionData.locationId} onChange={e => {
                const loc = (db.storageLocations || []).find(l => l.id === e.target.value)
                setCompletionData({ ...completionData, locationId: e.target.value, warehouseId: loc ? loc.warehouseId : completionData.warehouseId })
              }}>
                <option value="">اختر موقع التخزين (اختياري)</option>
                {(db.storageLocations || [])
                  .filter(l => l.active !== false && (!completionData.warehouseId || l.warehouseId === completionData.warehouseId))
                  .map(l => (
                    <option key={l.id} value={l.id}>{l.name} ({l.storageType})</option>
                  ))}
              </Select>
            </Field>

            <Field label="وصف الموقع الإضافي">
              <Input
                value={completionData.location}
                onChange={e => setCompletionData({ ...completionData, location: e.target.value })}
                placeholder="مثال: ثلاجة 2 - طبلية 15"
              />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  )
}

import React, { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Field, FieldGrid, Input, Modal, PageHeading, Panel, SearchBox, SectionTitle, Select, TextArea, WorkflowBar, QuickFilterPills } from '../components.jsx'
import { addDays, availableRawQuantity, daysUntil, formatDate, getEffectiveExpiryDate, number, rawStatus, reservedRawQuantities, todayISO, formatGroupedQuantities, formatQuantityWithUnit, isCountUnit } from '../lib.js'
import { adjustRawLotInventory, deleteRawLot, editRawLot, executeRawLotEditSave, getRawLotLockInfo, disposeRawScrap, returnRejectedRawToSupplier, disposeRejectedRaw } from '../operations.js'

export default function RawInventory({ db, update, notify, onNavigate, navParams, clearNavParams }) {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [warehouseFilter, setWarehouseFilter] = useState('all')
  const [sortBy, setSortBy] = useState('expiry') // 'expiry' | 'newest' | 'remaining' | 'material'

  useEffect(() => {
    if (['all', 'available', 'blocked', 'pending_qc', 'expired', 'rejected', 'consumed'].includes(navParams?.rawStatusFilter)) {
      setStatusFilter(navParams.rawStatusFilter)
      clearNavParams?.()
    }
  }, [navParams, clearNavParams])

  // Edit, Delete, Adjustment & Scrap States
  const [editingLot, setEditingLot] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [adjustTarget, setAdjustTarget] = useState(null)
  const [adjustData, setAdjustData] = useState({ newRemaining: '', notes: '', performer: '' })
  const [scrapTarget, setScrapTarget] = useState(null)
  const [scrapData, setScrapData] = useState({ quantity: '', reason: '', performer: '', approver: '', notes: '' })
  const [isProcessing, setIsProcessing] = useState(false)

  const reserved = useMemo(() => reservedRawQuantities(db.productionOrders), [db.productionOrders])

  const rows = useMemo(() => {
    const list = (db.rawLots || []).filter(lot => {
      const status = rawStatus(lot)
      const matchesQuery = !query || [lot.materialName, lot.supplierName, lot.batchNumber, lot.receiptNumber].join(' ').toLowerCase().includes(query.toLowerCase())
      const matchesFilter = statusFilter === 'all' ? true : status === statusFilter
      const matchesWh = warehouseFilter === 'all' ? true : lot.warehouseId === warehouseFilter
      return matchesQuery && matchesFilter && matchesWh
    })

    return list.sort((a, b) => {
      if (sortBy === 'expiry') {
        const expA = getEffectiveExpiryDate(a) || a.expiryDate || ''
        const expB = getEffectiveExpiryDate(b) || b.expiryDate || ''
        return expA.localeCompare(expB)
      }
      if (sortBy === 'newest') {
        return (b.prodDate || '').localeCompare(a.prodDate || '')
      }
      if (sortBy === 'remaining') {
        return Number(b.remaining || 0) - Number(a.remaining || 0)
      }
      if (sortBy === 'material') {
        return (a.materialName || '').localeCompare(b.materialName || '')
      }
      return 0
    })
  }, [db.rawLots, query, statusFilter, warehouseFilter, sortBy])

  const buckets = [
    { key: 'available', title: 'متاح للتشغيل' },
    { key: 'reserved', title: 'محجوز لأوامر نشطة' },
    { key: 'pending_qc', title: 'تحت الفحص' },
    { key: 'expired', title: 'منتهي الصلاحية' },
    { key: 'rejected', title: 'مرفوض' },
    { key: 'consumed', title: 'مستهلك بالكامل' }
  ]

  function label(status) {
    return ({ available: 'متاح', pending_qc: 'تحت الفحص', blocked: 'محجوز', expired: 'منتهي الصلاحية', rejected: 'مرفوض', consumed: 'مستهلك' })[status] || status
  }

  // --- Edit Handlers ---
  function openEdit(lot) {
    const lockInfo = getRawLotLockInfo(db, lot.id)
    setEditingLot({
      ...lot,
      supplierId: lot.supplierId,
      materialId: lot.materialId,
      weight: String(lot.weight),
      batchNumber: lot.batchNumber,
      prodDate: lot.prodDate,
      shelfDays: lot.shelfDays,
      receivedDate: lot.receivedDate || todayISO(),
      certificateNumber: lot.certificateNumber || '',
      storageType: lot.storageType || '',
      warehouseId: lot.warehouseId || '',
      locationId: lot.locationId || '',
      location: lot.location || '',
      unit: lot.unit || 'كجم',
      notes: lot.notes || '',
      isLocked: lockInfo.isLocked,
      lockReason: lockInfo.reason
    })
  }

  function handleSaveEdit(e) {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault()
    }
    if (!editingLot) return

    setIsProcessing(true)
    try {
      const saveRes = executeRawLotEditSave({
        currentStore: db,
        lotId: editingLot.id,
        editingData: editingLot,
        updateFn: update,
        notifyFn: notify
      })
      if (saveRes.success) {
        setEditingLot(null)
      }
      return saveRes
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Delete Handlers ---
  function openDelete(lot) {
    const lockInfo = getRawLotLockInfo(db, lot.id)
    setDeleteTarget({
      lot,
      isLocked: lockInfo.isLocked,
      reason: lockInfo.reason
    })
  }

  function handleConfirmDelete() {
    if (!deleteTarget) return

    const res = deleteRawLot(db, deleteTarget.lot.id)
    if (!res.success) {
      notify(res.error, 'error')
      setDeleteTarget(null)
      return
    }

    setIsProcessing(true)
    try {
      const saveRes = update(prev => deleteRawLot(prev, deleteTarget.lot.id).store)
      if (!saveRes?.success) return
      setDeleteTarget(null)
      notify('تم حذف تشغيلة الخام [' + deleteTarget.lot.batchNumber + '] وإلغاء استلامها بنجاح')
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Adjustment Handlers ---
  function openAdjust(lot) {
    setAdjustTarget(lot)
    setAdjustData({ newRemaining: String(lot.remaining), notes: '', performer: '' })
  }

  function handleSaveAdjust(e) {
    e.preventDefault()
    if (!adjustTarget) return
    if (!adjustData.notes?.trim()) return notify('سبب تسوية المخزون إلزامي', 'error')
    if (!adjustData.performer?.trim()) return notify('اسم مسؤول أو منفذ التسوية إلزامي', 'error')

    const res = adjustRawLotInventory(db, adjustTarget.id, adjustData.newRemaining, adjustData.notes, {
      performer: adjustData.performer,
      reason: adjustData.notes
    })
    if (!res.success) {
      return notify(res.error, 'error')
    }

    setIsProcessing(true)
    try {
      const saveRes = update(() => res.store)
      if (!saveRes?.success) return
      setAdjustTarget(null)
      notify('تم تسجيل حركة تسوية المخزون وتحديث رصيد التشغيلة بنجاح')
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Scrap Disposal Handlers ---
  function openScrap(lot) {
    const reservedQty = Number(reserved.get(lot.id) || 0)
    const disposableQty = Math.max(0, Number(lot.remaining || 0) - reservedQty)
    setScrapTarget(lot)
    setScrapData({
      quantity: String(disposableQty),
      reason: '',
      performer: '',
      approver: '',
      notes: ''
    })
  }

  function handleSaveScrap(e) {
    e.preventDefault()
    if (!scrapTarget) return
    if (!scrapData.reason?.trim()) return notify('سبب إعدام الهالك إلزامي', 'error')
    if (!scrapData.performer?.trim()) return notify('اسم منفذ الإعدام إلزامي', 'error')
    const numQty = Number(scrapData.quantity)
    if (!Number.isFinite(numQty) || numQty <= 0) return notify('أدخل كمية إعدام صحيحة موجبة', 'error')

    const res = disposeRawScrap(db, scrapTarget.id, {
      quantity: numQty,
      reason: scrapData.reason,
      performer: scrapData.performer,
      approver: scrapData.approver,
      notes: scrapData.notes
    })
    if (!res.success) {
      return notify(res.error, 'error')
    }

    setIsProcessing(true)
    try {
      const saveRes = update(() => res.store)
      if (!saveRes?.success) return
      setScrapTarget(null)
      notify('تم توثيق إعدام الهالك وتحديث رصيد التشغيلة بنجاح')
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="إدارة المخزون"
        title="مخزن الخامات والأرصدة"
        description="متابعة الأرصدة المتاحة للتشغيل والمحجوزة لأوامر الإنتاج وتواريخ الانتهاء وفق قاعدة FEFO."
        actions={
          onNavigate && (
            <Button onClick={() => onNavigate('receiving')}>
              ＋ استلام خامات جديدة
            </Button>
          )
        }
      />

      <WorkflowBar
        currentStep="rawInventory"
        onNavigate={onNavigate}
        nextStep="production"
        nextLabel="إنشاء أمر تصنيع"
      />

      <div className="inventory-summary">{buckets.map(({ key, title }) => {
        const lots = (db.rawLots || []).filter(lot => key === 'reserved'
          ? Number(reserved.get(lot.id) || 0) > 0
          : rawStatus(lot) === key)
        const count = key === 'available'
          ? lots.filter(lot => availableRawQuantity(lot, reserved) > 0).length
          : lots.length
        const bucketLots = key === 'available' ? lots.filter(lot => availableRawQuantity(lot, reserved) > 0) : lots;
        const groupStr = formatGroupedQuantities(bucketLots, lot => key === 'available' ? availableRawQuantity(lot, reserved) : key === 'reserved' ? Number(reserved.get(lot.id) || 0) : Number(lot.remaining || 0), lot => lot.unit || 'كجم')
        return (
          <div className="inventory-chip" key={key} onClick={() => setStatusFilter(key)} style={{ cursor: 'pointer' }}>
            <span className={'inventory-dot dot-' + key} />
            <b>{title}</b>
            <span>{number(count, 0)} تشغيلة</span>
            <strong>{groupStr}</strong>
          </div>
        )
      })}</div>

      <Panel>
        <div style={{ marginBottom: '14px' }}>
          <QuickFilterPills
            options={[
              { value: 'all', label: 'الكل', count: db.rawLots.length },
              { value: 'available', label: 'متاح للتشغيل' },
              { value: 'blocked', label: 'محجوز للتصنيع' },
              { value: 'pending_qc', label: 'تحت الفحص' },
              { value: 'expired', label: 'منتهي الصلاحية' },
              { value: 'rejected', label: 'مرفوض' },
              { value: 'consumed', label: 'مستهلك' }
            ]}
            value={statusFilter}
            onChange={setStatusFilter}
          />
        </div>

        <div className="inventory-toolbar">
          <SectionTitle title="تشغيلات الخامات بالمخزن" subtitle={rows.length + ' تشغيلة مطابقة'} />
          <div className="toolbar-controls" style={{ flexWrap: 'wrap' }}>
            <SearchBox value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالخامة أو المورد أو رقم التشغيلة..." />
            <Select value={warehouseFilter} onChange={e => setWarehouseFilter(e.target.value)} style={{ width: '150px' }}>
              <option value="all">كل المستودعات</option>
              {(db.warehouses || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
            <Select value={sortBy} onChange={e => setSortBy(e.target.value)} style={{ width: '150px' }}>
              <option value="expiry">ترتيب: الأقرب انتهاءً (FEFO)</option>
              <option value="newest">ترتيب: الأحدث وروداً</option>
              <option value="remaining">ترتيب: الرصيد الأكبر</option>
              <option value="material">ترتيب: اسم الخامة</option>
            </Select>
          </div>
        </div>

        {rows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الخامة</th>
                  <th>المورد</th>
                  <th>رقم التشغيلة</th>
                  <th>المتبقي / المستلم</th>
                  <th>محجوز للتصنيع</th>
                  <th>متاح للتشغيل</th>
                  <th>الإنتاج</th>
                  <th>الانتهاء</th>
                  <th>المخزن والموقع</th>
                  <th>الشهادة</th>
                  <th>الحالة</th>
                  <th>الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(lot => {
                  const status = rawStatus(lot)
                  const effExp = getEffectiveExpiryDate(lot)
                  const days = effExp ? daysUntil(effExp) : -1
                  const reservedQty = Number(reserved.get(lot.id) || 0)
                  const freeQty = availableRawQuantity(lot, reserved)
                  const disposableQty = Math.max(0, Number(lot.remaining || 0) - reservedQty)
                  return (
                    <tr key={lot.id}>
                      <td className="strong-cell">{lot.materialName}</td>
                      <td>{lot.supplierName}</td>
                      <td className="mono">{lot.batchNumber}</td>
                      <td><b>{number(lot.remaining)}</b> / {number(lot.weight)} {lot.unit || 'كجم'}</td>
                      <td>{number(reservedQty)} {lot.unit || 'كجم'}</td>
                      <td><b style={{ color: freeQty > 0 ? '#15803d' : '#64748b' }}>{number(freeQty)}</b> {lot.unit || 'كجم'}</td>
                      <td>{formatDate(lot.prodDate)}</td>
                      <td>
                        <span className={days <= Number(db.settings.expiryAlertDays || 7) ? 'expiry-text' : ''}>
                          {formatDate(effExp || lot.expiryDate)}
                        </span>
                        {days >= 0 && days <= Number(db.settings.expiryAlertDays || 7) && (
                          <small className="table-subline">متبقي {number(days, 0)} يوم</small>
                        )}
                      </td>
                      <td>
                        <div>
                          <b>{lot.warehouseName || (db.warehouses || []).find(w => w.id === lot.warehouseId)?.name || ''}</b>
                          <div><small style={{ color: '#64748b' }}>{lot.locationName || (db.storageLocations || []).find(l => l.id === lot.locationId)?.name || lot.location || '—'}</small></div>
                        </div>
                      </td>
                      <td>{lot.certificateNumber || '—'}</td>
                      <td><Badge status={status}>{label(status)}</Badge></td>
                      <td>
                        <div className="table-actions">
                          {status === 'available' && freeQty > 0 && onNavigate && (
                            <button
                              type="button"
                              className="mini-btn"
                              style={{ color: '#5b21b6', borderColor: '#ddd6fe', background: '#f5f3ff' }}
                              onClick={() => onNavigate('production')}
                              title="بدء أمر تصنيع بالخامات المتاحة"
                            >
                              بدء تصنيع ➔
                            </button>
                          )}
                          <button type="button" className="mini-btn edit-btn" onClick={() => openEdit(lot)} title="تعديل بيانات التشغيلة">تعديل</button>
                          <button type="button" className="mini-btn" onClick={() => openAdjust(lot)} title="تسوية رصيد التشغيلة">تسوية</button>
                          {disposableQty > 0 && lot.status !== 'rejected' && (
                            <button type="button" className="mini-btn danger" onClick={() => openScrap(lot)} title="إعدام هالك خامات">إعدام</button>
                          )}
                          <button type="button" className="mini-btn danger" onClick={() => openDelete(lot)} title="حذف التشغيلة">حذف</button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-mark">▤</div>
            <strong>{query ? 'لا توجد تشغيلات تطابق شروط البحث والترشيح' : 'مخزن الخامات خالي'}</strong>
            <span>{query ? 'جرب تغيير كلمة البحث أو مرشح الحالة.' : 'سجّل أول عملية استلام خامات لإضافة رصيد للمخزن.'}</span>
          </div>
        )}
      </Panel>
      <div className="footnote">المتاح للتصنيع يستبعد حجوزات أوامر التصنيع النشطة. التشغيلات المنتهية أو غير المعتمدة لا تدخل ضمن الرصيد المتاح للتشغيل.</div>

      {/* -------------------- EDIT RAW LOT MODAL -------------------- */}
      {editingLot && (
        <Modal
          isOpen={true}
          onClose={() => setEditingLot(null)}
          title={'تعديل تشغيلة الخام: ' + editingLot.batchNumber}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingLot(null)} disabled={isProcessing}>إلغاء</Button>
              <Button type="submit" form="edit-raw-lot-form" disabled={isProcessing}>
                {isProcessing ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </Button>
            </>
          }
        >
          <form id="edit-raw-lot-form" onSubmit={handleSaveEdit}>
            {editingLot.isLocked && (
              <div className="backup-alert backup-alert-warning" style={{ marginBottom: '16px' }}>
                <span className="backup-alert-symbol">🔒</span>
                <div>
                  <b>الوزن المستلم وحقول الهوية مقفولة:</b>
                  <div>{editingLot.lockReason} يمكن تعديل الملاحظات ورقم الشهادة وظروف التخزين ومدة الصلاحية فقط.</div>
                </div>
              </div>
            )}
            <FieldGrid columns={2}>
              <Field label="المورد" required>
                <Select
                  value={editingLot.supplierId || ''}
                  onChange={e => setEditingLot({ ...editingLot, supplierId: e.target.value })}
                  disabled={editingLot.isLocked}
                >
                  {db.suppliers.map(s => (
                    <option key={s.id} value={s.id}>{s.name}{s.active === false ? ' (معطل)' : ''}</option>
                  ))}
                </Select>
              </Field>
              <Field label="الخامة" required>
                <Select
                  value={editingLot.materialId || ''}
                  onChange={e => {
                    const chosenMat = db.materials.find(m => m.id === e.target.value)
                    setEditingLot({
                      ...editingLot,
                      materialId: e.target.value,
                      storageType: chosenMat?.defaultStorage || editingLot.storageType,
                      shelfDays: chosenMat?.defaultShelfDays || editingLot.shelfDays
                    })
                  }}
                  disabled={editingLot.isLocked}
                >
                  {db.materials.map(m => (
                    <option key={m.id} value={m.id}>{m.name}{m.active === false ? ' (معطل)' : ''}</option>
                  ))}
                </Select>
              </Field>
              <Field label="رقم التشغيلة Batch Number" required>
                <Input
                  value={editingLot.batchNumber}
                  onChange={e => setEditingLot({ ...editingLot, batchNumber: e.target.value })}
                  disabled={editingLot.isLocked}
                  required
                />
              </Field>
              {editingLot.receivedUnit && editingLot.receivedUnit !== (editingLot.unit || 'كجم') && (
                <div style={{ gridColumn: '1 / -1', background: '#f8fafc', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', color: '#475569' }}>
                  <b>بيانات الاستلام الأصلية:</b> تم استلام التشغيلة بوحدة <b>[{editingLot.receivedUnit}]</b> بمعامل تحويل <b>[{editingLot.conversionFactor} {editingLot.unit || 'كجم'}/{editingLot.receivedUnit}]</b>.
                  {isCountUnit(editingLot.receivedUnit, db.settings?.units) && (
                    <span style={{ display: 'block', marginTop: '4px', color: '#991b1b', fontSize: '12px' }}>
                      ⚠️ تنبيه: وحدة الاستلام عدّية ولا تقبل الكسور؛ يجب أن يكون الوزن من مضاعفات معامل التحويل ({editingLot.conversionFactor} {editingLot.unit || 'كجم'}).
                    </span>
                  )}
                </div>
              )}
              <Field label={'الكمية المستلمة (' + (editingLot.unit || 'كجم') + ')'} required>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={editingLot.weight}
                  onChange={e => setEditingLot({ ...editingLot, weight: e.target.value })}
                  disabled={editingLot.isLocked}
                  required
                />
                {editingLot.receivedUnit && editingLot.receivedUnit !== (editingLot.unit || 'كجم') && editingLot.conversionFactor > 0 && (
                  <small style={{ display: 'block', marginTop: '4px', color: '#64748b' }}>
                    يعادل بالاستلام: {number(Number(editingLot.weight || 0) / editingLot.conversionFactor)} {editingLot.receivedUnit}
                  </small>
                )}
              </Field>
              <Field label="تاريخ الإنتاج" required>
                <Input
                  type="date"
                  max={todayISO()}
                  value={editingLot.prodDate || ''}
                  onChange={e => setEditingLot({ ...editingLot, prodDate: e.target.value })}
                  disabled={editingLot.isLocked}
                  required
                />
              </Field>
              <Field label="مدة الصلاحية (يوم)" required>
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={editingLot.shelfDays}
                  onChange={e => setEditingLot({ ...editingLot, shelfDays: Number(e.target.value) })}
                  required
                />
              </Field>
              <Field label="تاريخ الاستلام" required>
                <Input
                  type="date"
                  value={editingLot.receivedDate || ''}
                  onChange={e => setEditingLot({ ...editingLot, receivedDate: e.target.value })}
                  disabled={editingLot.isLocked}
                  required
                />
              </Field>
              <Field label="تاريخ الانتهاء المحسوب">
                <Input
                  value={editingLot.prodDate && Number.isInteger(Number(editingLot.shelfDays)) && Number(editingLot.shelfDays) > 0 ? formatDate(addDays(editingLot.prodDate, Number(editingLot.shelfDays))) : '—'}
                  readOnly
                  className="readonly-control"
                />
              </Field>
              <Field label="المخزن">
                <Select
                  value={editingLot.warehouseId || ''}
                  onChange={e => setEditingLot({ ...editingLot, warehouseId: e.target.value, locationId: '' })}
                >
                  <option value="">اختر المخزن</option>
                  {(db.warehouses || []).filter(w => w.active !== false || w.id === editingLot.warehouseId).map(w => (
                    <option key={w.id} value={w.id}>{w.name} [{w.category || 'عام'}]</option>
                  ))}
                </Select>
              </Field>
              <Field label="موقع التخزين">
                <Select
                  value={editingLot.locationId || ''}
                  onChange={e => {
                    const loc = (db.storageLocations || []).find(l => l.id === e.target.value)
                    setEditingLot({ ...editingLot, locationId: e.target.value, warehouseId: loc ? loc.warehouseId : editingLot.warehouseId })
                  }}
                >
                  <option value="">اختر موقع التخزين</option>
                  {(db.storageLocations || [])
                    .filter(l => (l.active !== false || l.id === editingLot.locationId) && (!editingLot.warehouseId || l.warehouseId === editingLot.warehouseId))
                    .map(l => (
                      <option key={l.id} value={l.id}>{l.name} ({l.storageType})</option>
                    ))}
                </Select>
              </Field>
              <Field label="نوع التخزين">
                <Select
                  value={editingLot.storageType || ''}
                  onChange={e => setEditingLot({ ...editingLot, storageType: e.target.value })}
                >
                  <option>تجميد -18</option>
                  <option>تبريد 0-4</option>
                  <option>جاف</option>
                  <option>حسب تعليمات المورد</option>
                </Select>
              </Field>
              <Field label="وصف الموقع الإضافي">
                <Input
                  value={editingLot.location || ''}
                  onChange={e => setEditingLot({ ...editingLot, location: e.target.value })}
                  placeholder="مثال: عنبر 2 - رف B1"
                />
              </Field>
              <Field label="رقم الشهادة">
                <Input
                  value={editingLot.certificateNumber || ''}
                  onChange={e => setEditingLot({ ...editingLot, certificateNumber: e.target.value })}
                />
              </Field>
            </FieldGrid>
            <Field label="الملاحظات">
              <TextArea
                rows="2"
                value={editingLot.notes || ''}
                onChange={e => setEditingLot({ ...editingLot, notes: e.target.value })}
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* -------------------- INVENTORY ADJUSTMENT MODAL -------------------- */}
      {adjustTarget && (
        <Modal
          isOpen={true}
          onClose={() => setAdjustTarget(null)}
          title={'تسوية رصيد مخزني: ' + adjustTarget.materialName + ' (' + adjustTarget.batchNumber + ')'}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setAdjustTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button type="submit" form="adjust-raw-lot-form" disabled={isProcessing}>
                {isProcessing ? 'جاري التسوية...' : 'تسجيل حركة التسوية'}
              </Button>
            </>
          }
        >
          <form id="adjust-raw-lot-form" onSubmit={handleSaveAdjust}>
            <div className="confirm-details-box" style={{ marginBottom: '16px' }}>
              <div><b>الكمية المستلمة الأصلية:</b> {number(adjustTarget.weight)} {adjustTarget.unit || 'كجم'}</div>
              <div><b>الرصيد الفعلي الحالي:</b> {number(adjustTarget.remaining)} {adjustTarget.unit || 'كجم'}</div>
              <div><b>الكمية المحجوزة للتصنيع:</b> {number(reserved.get(adjustTarget.id) || 0)} {adjustTarget.unit || 'كجم'}</div>
            </div>
            <Field label={'الرصيد الفعلي الجديد بعد الجرد (' + (adjustTarget.unit || 'كجم') + ')'} required>
              <Input
                type="number"
                step={isCountUnit(adjustTarget.unit, db.settings?.units) ? "1" : "0.001"}
                min="0"
                max={adjustTarget.weight}
                value={adjustData.newRemaining}
                onChange={e => setAdjustData({ ...adjustData, newRemaining: e.target.value })}
                required
                autoFocus
              />
            </Field>
            <Field label="اسم مسؤول أو منفذ التسوية" required>
              <Input
                value={adjustData.performer}
                onChange={e => setAdjustData({ ...adjustData, performer: e.target.value })}
                placeholder="اسم أمين المخزن أو المسؤول"
                required
              />
            </Field>
            <Field label="سبب التسوية (إلزامي)" required>
              <TextArea
                rows="2"
                value={adjustData.notes}
                onChange={e => setAdjustData({ ...adjustData, notes: e.target.value })}
                placeholder="بيان سبب التسوية وعجز/فائض الجرد الفعلي..."
                required
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* -------------------- SCRAP DISPOSAL MODAL -------------------- */}
      {scrapTarget && (
        <Modal
          isOpen={true}
          onClose={() => setScrapTarget(null)}
          title={'إعدام هالك خامات: ' + scrapTarget.materialName + ' (' + scrapTarget.batchNumber + ')'}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setScrapTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button variant="danger" type="submit" form="scrap-raw-lot-form" disabled={isProcessing}>
                {isProcessing ? 'جاري الإعدام...' : 'تأكيد إعدام الهالك'}
              </Button>
            </>
          }
        >
          <form id="scrap-raw-lot-form" onSubmit={handleSaveScrap}>
            {(() => {
              const scrapReserved = Number(reserved.get(scrapTarget.id) || 0)
              const maxDisposable = Math.max(0, Number(scrapTarget.remaining || 0) - scrapReserved)
              return (
                <>
                  <div className="confirm-details-box" style={{ marginBottom: '16px', background: '#fef2f2', borderColor: '#fca5a5' }}>
                    <div>• الخامة: <b>{scrapTarget.materialName}</b> (تشغيلة: <b>{scrapTarget.batchNumber}</b>)</div>
                    <div>• الرصيد المتبقي الإجمالي: <b>{number(scrapTarget.remaining)} {scrapTarget.unit || 'كجم'}</b></div>
                    <div>• الكمية المحجوزة للتصنيع: <b>{number(scrapReserved)} {scrapTarget.unit || 'كجم'}</b></div>
                    <div>• الكمية القابلة للإعدام (غير المحجوزة): <b style={{ color: '#b91c1c' }}>{number(maxDisposable)} {scrapTarget.unit || 'كجم'}</b></div>
                    <div>• يشمل مسار الإعدام التشغيلات المنتهية بشرط عدم تجاوز الحجوزات النشطة.</div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <Field label={'كمية الإعدام (' + (scrapTarget.unit || 'كجم') + ')'} required>
                      <Input
                        type="number"
                        step={isCountUnit(scrapTarget.unit, db.settings?.units) ? "1" : "0.001"}
                        min={isCountUnit(scrapTarget.unit, db.settings?.units) ? "1" : "0.001"}
                        max={maxDisposable}
                        value={scrapData.quantity}
                        onChange={e => setScrapData({ ...scrapData, quantity: e.target.value })}
                        required
                        autoFocus
                      />
                    </Field>
                    <Field label="اسم منفذ الإعدام" required>
                      <Input
                        value={scrapData.performer}
                        onChange={e => setScrapData({ ...scrapData, performer: e.target.value })}
                        placeholder="اسم المنفذ"
                        required
                      />
                    </Field>
                  </div>
                </>
              )
            })()}
            <Field label="سبب الإعدام" required>
              <Input
                value={scrapData.reason}
                onChange={e => setScrapData({ ...scrapData, reason: e.target.value })}
                placeholder="سبب الإعدام (تلف أثناء التخزين، كسر عبوة، انتهاء صلاحية...)"
                required
              />
            </Field>
            <Field label="اسم مسؤول الاعتماد الإضافي (اختياري)">
              <Input
                value={scrapData.approver}
                onChange={e => setScrapData({ ...scrapData, approver: e.target.value })}
                placeholder="مدير الجودة / مدير المصنع"
              />
            </Field>
            <Field label="ملاحظات إضافية">
              <TextArea
                rows="2"
                value={scrapData.notes}
                onChange={e => setScrapData({ ...scrapData, notes: e.target.value })}
                placeholder="ملاحظات أو رقم محضر الإتلاف..."
              />
            </Field>
          </form>
        </Modal>
      )}

      {/* -------------------- DELETE CONFIRMATION DIALOG -------------------- */}
      {deleteTarget && (
        <Modal
          isOpen={true}
          onClose={() => setDeleteTarget(null)}
          title="تأكيد حذف تشغيلة خام"
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setDeleteTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button variant="danger" type="button" onClick={handleConfirmDelete} disabled={isProcessing || deleteTarget.isLocked}>
                {isProcessing ? 'جاري الحذف...' : 'تأكيد الحذف وإلغاء الاستلام'}
              </Button>
            </>
          }
        >
          {deleteTarget.isLocked ? (
            <div className="backup-alert backup-alert-danger">
              <span className="backup-alert-symbol">⛔</span>
              <div>
                <b>لا يمكن حذف هذه التشغيلة نهائياً:</b>
                <div>{deleteTarget.reason}</div>
              </div>
            </div>
          ) : (
            <div className="confirm-dialog-content">
              <p>هل أنت متأكد من حذف تشغيلة الخام التالية وإلغاء استلامها من المخزون؟</p>
              <div className="confirm-details-box">
                <div><b>الخامة:</b> {deleteTarget.lot.materialName}</div>
                <div><b>المورد:</b> {deleteTarget.lot.supplierName}</div>
                <div><b>رقم التشغيلة:</b> {deleteTarget.lot.batchNumber}</div>
                <div><b>الكمية المستلمة:</b> {number(deleteTarget.lot.weight)} {deleteTarget.lot.unit || 'كجم'}</div>
              </div>
              <p className="confirm-impact-warning" style={{ color: '#d97706', fontSize: '13px' }}>
                ⚠️ سيتم حذف التشغيلة نهائياً وتسجيل حركة إلغاء استلام مخزنية (receipt_cancellation) لتوثيق إلغاء العملية في سجل الحركات.
              </p>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

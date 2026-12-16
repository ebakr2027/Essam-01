import React, { useEffect, useMemo, useState } from 'react'
import {
  Badge,
  Button,
  Field,
  Input,
  Modal,
  PageHeading,
  Panel,
  QuickFilterPills,
  SearchBox,
  SectionTitle,
  Select,
  TextArea,
  WorkflowBar
} from '../components.jsx'
import { daysUntil, formatDate, finishedStatus, number, formatGroupedQuantities, isCountUnit } from '../lib.js'
import { adjustFinishedLotInventory, disposeFinishedScrap, editFinishedLot } from '../operations.js'

export default function FinishedInventory({ db, update, notify, onNavigate, navParams, clearNavParams }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [warehouseFilter, setWarehouseFilter] = useState('all')
  const [sortBy, setSortBy] = useState('fefo')

  const [editingLot, setEditingLot] = useState(null)
  const [detailsTarget, setDetailsTarget] = useState(null)

  // Adjustment & Scrap States
  const [adjustTarget, setAdjustTarget] = useState(null)
  const [adjustData, setAdjustData] = useState({ newRemaining: '', notes: '', performer: '' })
  const [scrapTarget, setScrapTarget] = useState(null)
  const [scrapData, setScrapData] = useState({ quantity: '', reason: '', performer: '', approver: '', notes: '' })
  const [isProcessing, setIsProcessing] = useState(false)

  useEffect(() => {
    if (['all', 'available', 'expiring', 'expired', 'depleted', 'blocked'].includes(navParams?.finishedFilter)) {
      setFilter(navParams.finishedFilter)
      clearNavParams?.()
    }
  }, [navParams, clearNavParams])

  const alertDays = Number(db.settings?.expiryAlertDays || 7)

  const statusCounts = useMemo(() => {
    const counts = { all: db.finishedLots.length, available: 0, expiring: 0, expired: 0, depleted: 0, blocked: 0 }
    for (const lot of db.finishedLots) {
      const st = finishedStatus(lot)
      if (st === 'available') {
        counts.available++
        const days = daysUntil(lot.expiryDate)
        if (days >= 0 && days <= alertDays) counts.expiring++
      } else if (st === 'expired') {
        counts.expired++
      } else if (st === 'depleted') {
        counts.depleted++
      } else if (st === 'blocked') {
        counts.blocked++
      }
    }
    return counts
  }, [db.finishedLots, alertDays])

  const rows = useMemo(() => {
    return db.finishedLots.filter(lot => {
      const status = finishedStatus(lot)
      const haystack = [lot.productName, lot.batchNumber, lot.storageType, lot.warehouseName].join(' ').toLowerCase()
      const matchesSearch = !query || haystack.includes(query.toLowerCase())

      let matchesFilter = true
      if (filter === 'all') matchesFilter = true
      else if (filter === 'expiring') {
        const days = daysUntil(lot.expiryDate)
        matchesFilter = status === 'available' && days >= 0 && days <= alertDays
      } else {
        matchesFilter = status === filter
      }

      const matchesWarehouse = warehouseFilter === 'all' || lot.warehouseId === warehouseFilter
      return matchesSearch && matchesFilter && matchesWarehouse
    }).sort((a, b) => {
      if (sortBy === 'fefo') return String(a.expiryDate || '').localeCompare(String(b.expiryDate || ''))
      if (sortBy === 'prodDate_desc') return String(b.prodDate || '').localeCompare(String(a.prodDate || ''))
      if (sortBy === 'remaining_desc') return Number(b.remaining || 0) - Number(a.remaining || 0)
      if (sortBy === 'name_asc') return String(a.productName || '').localeCompare(String(b.productName || ''))
      return 0
    })
  }, [db.finishedLots, query, filter, warehouseFilter, sortBy, alertDays])

  const readyQty = db.finishedLots.filter(lot => finishedStatus(lot) === 'available').reduce((sum, lot) => sum + Number(lot.remaining || 0), 0)

  function openEdit(lot) {
    setEditingLot({
      id: lot.id,
      batchNumber: lot.batchNumber,
      productName: lot.productName,
      storageType: lot.storageType || 'تجميد -18',
      warehouseId: lot.warehouseId || '',
      locationId: lot.locationId || '',
      location: lot.location || '',
      unit: lot.unit || 'كجم',
      notes: lot.notes || ''
    })
  }

  function handleSaveEdit(e) {
    e.preventDefault()
    if (!editingLot) return
    const opRes = editFinishedLot(db, editingLot.id, editingLot)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingLot(null)
    notify('تم تحديث بيانات تشغيلة المنتج النهائي بنجاح')
  }

  function openDetails(lot) {
    const linkedOrder = db.productionOrders.find(o => o.finishedLotId === lot.id)
    const linkedDispatches = db.dispatches.filter(d => (d.items || []).some(i => i.finishedLotId === lot.id))
    setDetailsTarget({
      lot,
      linkedOrder,
      linkedDispatches
    })
  }

  // --- Adjustment Handlers ---
  function openAdjust(lot) {
    setAdjustTarget(lot)
    setAdjustData({
      newRemaining: String(lot.remaining),
      notes: '',
      performer: ''
    })
  }

  function handleSaveAdjust(e) {
    e.preventDefault()
    if (!adjustTarget) return
    if (!adjustData.notes?.trim()) return notify('سبب تسوية المخزون إلزامي', 'error')
    if (!adjustData.performer?.trim()) return notify('اسم مسؤول أو منفذ التسوية إلزامي', 'error')

    const res = adjustFinishedLotInventory(db, adjustTarget.id, adjustData.newRemaining, adjustData.notes, {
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
      notify('تم تسجيل تسوية رصيد المنتج النهائي وتحديث المخزون بنجاح')
    } finally {
      setIsProcessing(false)
    }
  }

  // --- Scrap Disposal Handlers ---
  function openScrap(lot) {
    setScrapTarget(lot)
    setScrapData({
      quantity: String(lot.remaining),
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

    const res = disposeFinishedScrap(db, scrapTarget.id, {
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
      notify('تم توثيق إعدام الهالك وتحديث رصيد تشغيلة المنتج النهائي بنجاح')
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <div className="page-stack">
      <WorkflowBar
        currentStep="finished"
        onNavigate={onNavigate}
        nextStep="dispatch"
        nextLabel="أذونات الصرف والتوزيع"
      />

      <PageHeading eyebrow="المخزون النهائي" title="مخزن المنتج النهائي" description="تابع أرصدة كل تشغيلة وتواريخها والتخزين المحدد للمنتج، مع إمكانية التسوية وإعدام الهالك." />
      <div className="inventory-hero">
        <div>
          <span className="inventory-hero-label">إجمالي المنتج المتاح</span>
          <strong>{formatGroupedQuantities(db.finishedLots.filter(lot => finishedStatus(lot) === 'available'), l => l.remaining, l => l.unit || 'كجم')}</strong>
          <span>عبر {number(db.finishedLots.filter(lot => finishedStatus(lot) === 'available').length, 0)} تشغيلات جاهزة</span>
        </div>
        <div className="inventory-hero-art">▣</div>
      </div>
      <Panel>
        <div className="inventory-toolbar">
          <SectionTitle title="تشغيلات المنتج النهائي" subtitle={number(rows.length, 0) + ' تشغيلة معروضة'} />
          <div className="toolbar-controls">
            <SearchBox value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالمنتج أو رقم التشغيلة..." />
            <Select value={warehouseFilter} onChange={e => setWarehouseFilter(e.target.value)} title="تصفية حسب المخزن">
              <option value="all">كل المخازن ({db.warehouses?.length || 0})</option>
              {(db.warehouses || []).map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </Select>
            <Select value={sortBy} onChange={e => setSortBy(e.target.value)} title="ترتيب السجلات">
              <option value="fefo">ترتيب FEFO (الأقرب انتهاءً أولاً)</option>
              <option value="prodDate_desc">الأحدث إنتاجاً</option>
              <option value="remaining_desc">الأعلى رصيداً متبقياً</option>
              <option value="name_asc">اسم المنتج (أ - ي)</option>
            </Select>
          </div>
        </div>

        <QuickFilterPills
          pills={[
            { key: 'all', label: 'كل التشغيلات', count: statusCounts.all },
            { key: 'available', label: 'متاح للصرف', count: statusCounts.available },
            { key: 'expiring', label: 'قريبة الانتهاء', count: statusCounts.expiring },
            { key: 'expired', label: 'منتهي الصلاحية', count: statusCounts.expired },
            { key: 'depleted', label: 'مصروف بالكامل', count: statusCounts.depleted },
            { key: 'blocked', label: 'محجور / غير مكتمل', count: statusCounts.blocked }
          ]}
          activeKey={filter}
          onChange={setFilter}
        />

        {rows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>Batch Number</th>
                  <th>المتبقي / المنتج</th>
                  <th>تاريخ الإنتاج</th>
                  <th>تاريخ الانتهاء</th>
                  <th>التخزين</th>
                  <th>المخزن والموقع</th>
                  <th>الحالة</th>
                  <th>الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(lot => {
                  const status = finishedStatus(lot)
                  const days = daysUntil(lot.expiryDate)
                  const isAvail = status === 'available' && Number(lot.remaining) > 0

                  return (
                    <tr key={lot.id}>
                      <td className="strong-cell">{lot.productName}</td>
                      <td className="mono">{lot.batchNumber}</td>
                      <td>
                        <b>{number(lot.remaining)}</b> / {number(lot.quantity)} {lot.unit || 'كجم'}
                        {lot.weightPerUnitKg ? <small style={{ display: 'block', color: '#64748b' }}>({lot.weightPerUnitKg} كجم/وحدة)</small> : null}
                      </td>
                      <td>{formatDate(lot.prodDate)}</td>
                      <td>
                        <span className={days <= Number(db.settings.expiryAlertDays || 7) ? 'expiry-text' : ''}>
                          {formatDate(lot.expiryDate)}
                        </span>
                        {days >= 0 && days <= Number(db.settings.expiryAlertDays || 7) && (
                          <small className="table-subline">متبقي {number(days, 0)} يوم</small>
                        )}
                      </td>
                      <td>{lot.storageType}</td>
                      <td>
                        <div>
                          <b>{lot.warehouseName || (db.warehouses || []).find(w => w.id === lot.warehouseId)?.name || ''}</b>
                          <div><small style={{ color: '#64748b' }}>{lot.locationName || (db.storageLocations || []).find(l => l.id === lot.locationId)?.name || lot.location || '—'}</small></div>
                        </div>
                      </td>
                      <td><Badge status={status} /></td>
                      <td>
                        <div className="table-actions">
                          {isAvail && (
                            <button
                              type="button"
                              className="mini-btn success"
                              onClick={() => onNavigate?.('dispatch', { finishedLotId: lot.id })}
                              title="صرف وتوزيع من هذا المنتج"
                            >
                              صرف ➔
                            </button>
                          )}
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => onNavigate?.('traceability')}
                            title="شجرة تتبع هذه التشغيلة"
                          >
                            تتبع ➔
                          </button>
                          <button type="button" className="mini-btn edit-btn" onClick={() => openEdit(lot)} title="تعديل الملاحظات والموقع">تعديل</button>
                          <button type="button" className="mini-btn" onClick={() => openAdjust(lot)} title="تسوية رصيد التشغيلة">تسوية</button>
                          {Number(lot.remaining) > 0 && (
                            <button type="button" className="mini-btn danger" onClick={() => openScrap(lot)} title="إعدام هالك منتج نهائي">إعدام هالك</button>
                          )}
                          <button type="button" className="mini-btn" onClick={() => openDetails(lot)} title="حالة القفل وسجل الأوامر">حالة القفل</button>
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
            <div className="empty-mark">▣</div>
            <strong>لا توجد تشغيلات منتج نهائي تطابق المعايير</strong>
            <span>يمكنك تغيير الفلاتر أو البحث، أو البدء بأمر تصنيع جديد لتوليد تشغيلات جاهزة.</span>
            {onNavigate && (
              <div style={{ marginTop: '14px' }}>
                <Button onClick={() => onNavigate('production')}>بدء أمر تصنيع جديد ➔</Button>
              </div>
            )}
          </div>
        )}
      </Panel>
      <div className="footnote">التشغيلات المنتهية تظل محفوظة للتتبع الكامل، ولكن يُمنع صرفها آلياً في أذون التوزيع.</div>

      {/* -------------------- EDIT FINISHED LOT MODAL -------------------- */}
      {editingLot && (
        <Modal
          isOpen={true}
          onClose={() => setEditingLot(null)}
          title={'تعديل تشغيلة المنتج: ' + editingLot.batchNumber}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingLot(null)}>إلغاء</Button>
              <Button type="submit" form="edit-fin-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-fin-form" onSubmit={handleSaveEdit}>
            <div className="backup-alert backup-alert-info">
              <span className="backup-alert-symbol">🔒</span>
              <div>
                <b>حقول الهوية مقفولة للنزاهة الرقابية:</b>
                <div>اسم المنتج، الكمية المنتجة، وتاريخ الإنتاج وتاريخ الانتهاء مشتقة من أمر التصنيع ولا يمكن تعديلها يدويًا.</div>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '14px' }}>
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
              <Field label="نوع وظروف التخزين">
                <Select value={editingLot.storageType} onChange={e => setEditingLot({ ...editingLot, storageType: e.target.value })}>
                  <option value="تجميد -18">تجميد -18°م</option>
                  <option value="تبريد 4">تبريد +4°م</option>
                  <option value="جاف معتدل">جاف معتدل 25°م</option>
                </Select>
              </Field>
              <Field label="وصف الموقع الإضافي">
                <Input value={editingLot.location} onChange={e => setEditingLot({ ...editingLot, location: e.target.value })} placeholder="مثال: ثلاجة 2 - رصيف ب" />
              </Field>
            </div>
            <Field label="ملاحظات التشغيلة">
              <TextArea rows="3" value={editingLot.notes} onChange={e => setEditingLot({ ...editingLot, notes: e.target.value })} placeholder="ملاحظات إضافية حول التخزين أو التغليف..." />
            </Field>
          </form>
        </Modal>
      )}

      {/* -------------------- INVENTORY ADJUSTMENT MODAL -------------------- */}
      {adjustTarget && (
        <Modal
          isOpen={true}
          onClose={() => setAdjustTarget(null)}
          title={'تسوية رصيد منتج نهائي: ' + adjustTarget.productName + ' (' + adjustTarget.batchNumber + ')'}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setAdjustTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button type="submit" form="adjust-fin-lot-form" disabled={isProcessing}>
                {isProcessing ? 'جاري التسوية...' : 'تسجيل حركة التسوية'}
              </Button>
            </>
          }
        >
          <form id="adjust-fin-lot-form" onSubmit={handleSaveAdjust}>
            <div className="confirm-details-box" style={{ marginBottom: '16px' }}>
              <div>• المنتج: <b>{adjustTarget.productName}</b> (تشغيلة: <b>{adjustTarget.batchNumber}</b>)</div>
              <div>• الكمية المنتجة الأصلية: <b>{number(adjustTarget.quantity)} {adjustTarget.unit || 'كجم'}</b></div>
              <div>• الرصيد الفعلي الحالي بالمخزن: <b>{number(adjustTarget.remaining)} {adjustTarget.unit || 'كجم'}</b></div>
            </div>
            <Field label={'الرصيد الفعلي الجديد بعد الجرد (' + (adjustTarget.unit || 'كجم') + ')'} required>
              <Input
                type="number"
                step={isCountUnit(adjustTarget.unit, db.settings?.units) ? "1" : "0.001"}
                min="0"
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
          title={'إعدام هالك منتج نهائي: ' + scrapTarget.productName + ' (' + scrapTarget.batchNumber + ')'}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setScrapTarget(null)} disabled={isProcessing}>إلغاء</Button>
              <Button variant="danger" type="submit" form="scrap-fin-lot-form" disabled={isProcessing}>
                {isProcessing ? 'جاري الإعدام...' : 'تأكيد إعدام الهالك'}
              </Button>
            </>
          }
        >
          <form id="scrap-fin-lot-form" onSubmit={handleSaveScrap}>
            <div className="confirm-details-box" style={{ marginBottom: '16px', background: '#fef2f2', borderColor: '#fca5a5' }}>
              <div>• المنتج: <b>{scrapTarget.productName}</b> (تشغيلة: <b>{scrapTarget.batchNumber}</b>)</div>
              <div>• الرصيد المتبقي المتاح للإعدام: <b style={{ color: '#b91c1c' }}>{number(scrapTarget.remaining)} {scrapTarget.unit || 'كجم'}</b></div>
              <div>• هذا الإجراء يخصم الهالك نهائياً من رصيد المنتج ويوثق حركة إعدام مستقلة للأغراض الرقابية.</div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <Field label={'كمية الإعدام (' + (scrapTarget.unit || 'كجم') + ')'} required>
                <Input
                  type="number"
                  step={isCountUnit(scrapTarget.unit, db.settings?.units) ? "1" : "0.001"}
                  min={isCountUnit(scrapTarget.unit, db.settings?.units) ? "1" : "0.001"}
                  max={scrapTarget.remaining}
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
            <Field label="سبب الإعدام" required>
              <Input
                value={scrapData.reason}
                onChange={e => setScrapData({ ...scrapData, reason: e.target.value })}
                placeholder="سبب الإعدام (تلف تبريد، كسر عبوات، انتهاء صلاحية...)"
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

      {/* -------------------- DETAILS & LOCK STATUS MODAL -------------------- */}
      {detailsTarget && (
        <Modal
          isOpen={true}
          onClose={() => setDetailsTarget(null)}
          title={'حالة القفل والتتبع: ' + detailsTarget.lot.productName + ' (' + detailsTarget.lot.batchNumber + ')'}
          footer={<Button variant="primary" type="button" onClick={() => setDetailsTarget(null)}>إغلاق</Button>}
        >
          <div className="lot-details-view">
            <div className="dialog-info-card">
              <div>• المنتج: <b>{detailsTarget.lot.productName}</b></div>
              <div>• رقم التشغيلة: <b>{detailsTarget.lot.batchNumber}</b></div>
              <div>• تاريخ الإنتاج: <b>{formatDate(detailsTarget.lot.prodDate)}</b></div>
              <div>• تاريخ الانتهاء: <b>{formatDate(detailsTarget.lot.expiryDate)}</b> ({daysUntil(detailsTarget.lot.expiryDate) < 0 ? 'منتهي' : ('متبقي ' + daysUntil(detailsTarget.lot.expiryDate) + ' يوم')})</div>
              <div>• الكمية المنتجة: <b>{number(detailsTarget.lot.quantity)} {detailsTarget.lot.unit || 'كجم'}</b></div>
              <div>• الرصيد المتبقي: <b>{number(detailsTarget.lot.remaining)} {detailsTarget.lot.unit || 'كجم'}</b></div>
            </div>

            <h4 style={{ marginTop: '16px', marginBottom: '8px' }}>أمر التصنيع المرتبط:</h4>
            {detailsTarget.linkedOrder ? (
              <div style={{ background: '#f8fafc', padding: '10px 14px', borderRadius: 6, border: '1px solid #e2e8f0', fontSize: '13px' }}>
                <div>• كود الأمر: <b>{detailsTarget.linkedOrder.code}</b></div>
                <div>• تاريخ التصنيع: <b>{formatDate(detailsTarget.linkedOrder.productionDate)}</b></div>
                <div>• حالة الأمر: <b>{detailsTarget.linkedOrder.status === 'completed' ? 'مكتمل' : detailsTarget.linkedOrder.status}</b></div>
                <div>• عدد الخامات المستهلكة: <b>{(detailsTarget.linkedOrder.reservations || []).length} خامة</b></div>
              </div>
            ) : (
              <div style={{ color: '#64748b', fontSize: '13px' }}>لا يوجد أمر تصنيع مرتبط (تشغيلة أولية أو رصيد افتتاحي).</div>
            )}

            <h4 style={{ marginTop: '16px', marginBottom: '8px' }}>حركات الصرف والتوزيع ({detailsTarget.linkedDispatches.length}):</h4>
            {detailsTarget.linkedDispatches.length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {detailsTarget.linkedDispatches.map(dsp => {
                  const line = (dsp.items || []).find(i => i.finishedLotId === detailsTarget.lot.id)
                  return (
                    <div key={dsp.id} style={{ background: '#f8fafc', padding: '8px 12px', borderRadius: 6, border: '1px solid #e2e8f0', fontSize: '12px', display: 'flex', justifyContent: 'space-between' }}>
                      <div>
                        <b>{dsp.code}</b> · {dsp.recipientName} ({formatDate(dsp.date)})
                        {line?.fefoOverrideReason && (
                          <span style={{ display: 'block', color: '#b45309', marginTop: '2px' }}>
                            ⚠️ استثناء FEFO: {line.fefoOverrideReason}
                          </span>
                        )}
                      </div>
                      <div><b>{number(line?.quantity || 0)} {line?.unit || 'كجم'}</b> ({dsp.status === 'cancelled' ? 'ملغي' : 'معتمد'})</div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div style={{ color: '#64748b', fontSize: '13px' }}>لم يتم صرف أي كميات من هذه التشغيلة بعد.</div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

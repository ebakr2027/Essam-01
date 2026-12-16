import React, { useMemo, useState } from 'react'
import { ActionBanner, Button, Field, FieldGrid, Input, PageHeading, Panel, Select, TextArea, WorkflowBar } from '../components.jsx'
import { addDays, formatDate, makeCode, makeId, movementRow, number, todayISO, getAllUnits, convertQuantity, validateUnitQuantity, isCountUnit, isValidCalendarDate } from '../lib.js'
import { receiveRawMaterial } from '../operations.js'

export default function RawReceiving({ db, update, notify, commitStore, onNavigate }) {
  const [draft, setDraft] = useState({
    supplierId: '',
    materialId: '',
    quantity: '',
    unit: 'كجم',
    prodDate: todayISO(),
    shelfDays: '',
    batchNumber: '',
    certificateNumber: '',
    storageType: '',
    warehouseId: '',
    locationId: '',
    location: '',
    notes: ''
  })
  const [lastReceivedLot, setLastReceivedLot] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const suppliers = db.suppliers.filter(item => item.active !== false)
  const materials = db.materials.filter(item => item.active !== false)
  const warehouses = (db.warehouses || []).filter(item => item.active !== false)
  const availableLocations = (db.storageLocations || []).filter(item => item.active !== false && (!draft.warehouseId || item.warehouseId === draft.warehouseId))
  const material = db.materials.find(item => item.id === draft.materialId)
  const allUnits = getAllUnits(db.settings?.units)
  const pendingLots = (db.rawLots || []).filter(lot => lot.status === 'pending_qc')

  const materialBaseUnit = material?.baseUnit || material?.unit || 'كجم'
  const expiryDate = draft.prodDate && Number(draft.shelfDays) > 0 ? addDays(draft.prodDate, draft.shelfDays) : ''

  // Conversion calculation preview
  const conversionPreview = useMemo(() => {
    if (!material || !draft.quantity || Number(draft.quantity) <= 0) return null
    const res = convertQuantity({
      quantity: Number(draft.quantity),
      fromUnit: draft.unit || materialBaseUnit,
      toUnit: materialBaseUnit,
      itemConversions: material.conversions || [],
      density: material.density,
      customUnits: db.settings?.units
    })
    return res
  }, [material, draft.quantity, draft.unit, materialBaseUnit, db.settings?.units])

  function chooseMaterial(id) {
    const chosen = db.materials.find(item => item.id === id)
    const baseU = chosen?.baseUnit || chosen?.unit || 'كجم'
    setDraft(prev => ({
      ...prev,
      materialId: id,
      unit: baseU,
      shelfDays: chosen?.defaultShelfDays || '',
      storageType: chosen?.defaultStorage || '',
      warehouseId: chosen?.defaultWarehouseId || prev.warehouseId || '',
      locationId: chosen?.defaultStorageLocationId || prev.locationId || ''
    }))
  }

  function submit(event) {
    event.preventDefault()
    setIsSubmitting(true)
    try {
      const res = receiveRawMaterial(db, {
        ...draft,
        quantity: Number(draft.quantity),
        shelfDays: draft.shelfDays
      })
      if (!res.success) {
        return notify(res.error, 'error')
      }
      const saveRes = commitStore ? commitStore(res.store) : update(() => res.store)
      if (!saveRes?.success) return

      setLastReceivedLot(res.lot)
      setDraft({
        supplierId: '',
        materialId: '',
        quantity: '',
        unit: 'كجم',
        prodDate: todayISO(),
        shelfDays: '',
        batchNumber: '',
        certificateNumber: '',
        storageType: '',
        warehouseId: '',
        locationId: '',
        location: '',
        notes: ''
      })
      notify('تم تسجيل الاستلام بنجاح، والتشغيلة الآن بقائمة فحص الجودة (إذن استلام: ' + res.lot.receiptNumber + ')')
    } finally {
      setIsSubmitting(false)
    }
  }

  const recent = useMemo(() => [...db.rawLots].slice(0, 5), [db.rawLots])

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="دورة الخامات"
        title="استلام الخامات وتوثيق الوارد"
        description="سجّل بيانات المورد والتشغيلة والكمية بالوحدة المناسبة، مع تحديد موقع التخزين المؤقت. تظل التشغيلة تحت الفحص حتى اعتماد الجودة."
      />

      <WorkflowBar
        currentStep="receiving"
        onNavigate={onNavigate}
        nextStep="quality"
        nextLabel="الانتقال لفحص الجودة"
      />

      {/* Success banner with Next Step CTA */}
      {lastReceivedLot && (
        <ActionBanner
          tone="success"
          icon="✓"
          title={'تم بنجاح تسجيل الاستلام: ' + lastReceivedLot.materialName + ' (إذن: ' + lastReceivedLot.receiptNumber + ')'}
          description="تم إدراج التشغيلة في قائمة فحص الجودة. اضغط على الزر التالي لاعتمادها فوراً وإتاحتها لأوامر التصنيع."
          action={
            <Button onClick={() => onNavigate && onNavigate('quality')}>
              الانتقال لاعتماد الجودة الآن ➔
            </Button>
          }
        />
      )}

      {/* Pending QC Reminder */}
      {pendingLots.length > 0 && !lastReceivedLot && (
        <ActionBanner
          tone="warning"
          icon="ℹ"
          title={'توجد ' + pendingLots.length + ' تشغيلة خامات بانتظار فحص الجودة'}
          description="لا يمكن استخدام أي خامة في أوامر التصنيع قبل صدور قرار اعتماد الجودة الصريح."
          action={
            <Button variant="light" onClick={() => onNavigate && onNavigate('quality')}>
              مراجعة تشغيلات الفحص ➔
            </Button>
          }
        />
      )}
      {!suppliers.length || !materials.length ? (
        <Panel className="notice-panel">
          <span className="notice-symbol">!</span>
          <div>
            <strong>أكمل البيانات الأساسية أولًا</strong>
            <p>أضف موردًا واحدًا وخامة واحدة على الأقل من صفحة الإعدادات قبل تسجيل الاستلام.</p>
          </div>
        </Panel>
      ) : (
        <Panel>
          <form onSubmit={submit}>
            <div className="form-heading">
              <div>
                <h2>بيانات التشغيلة الواردة</h2>
                <p>الحقول ذات العلامة * مطلوبة. يتم تخزين الأرصدة تلقائياً بوحدة المخزون الأساسية للصنف.</p>
              </div>
              <span className="step-chip">01 <i>استلام</i></span>
            </div>

            <FieldGrid columns={3}>
              <Field label="المورد" required>
                <Select value={draft.supplierId} onChange={event => setDraft({ ...draft, supplierId: event.target.value })}>
                  <option value="">اختر المورد</option>
                  {suppliers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </Select>
              </Field>

              <Field label="الخامة" required>
                <Select value={draft.materialId} onChange={event => chooseMaterial(event.target.value)}>
                  <option value="">اختر الخامة</option>
                  {materials.map(item => (
                    <option key={item.id} value={item.id}>{item.name} [{item.baseUnit || item.unit || 'كجم'}]</option>
                  ))}
                </Select>
              </Field>

              <Field label="رقم التشغيلة Batch Number" required>
                <Input value={draft.batchNumber} onChange={event => setDraft({ ...draft, batchNumber: event.target.value })} placeholder="كما هو مدون على العبوة" />
              </Field>
            </FieldGrid>

            {/* Quantity and Unit Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: '16px', alignItems: 'end', marginBottom: '16px' }}>
              <Field label="الكمية المستلمة" required>
                <Input
                  type="number"
                  min={isCountUnit(draft.unit, db.settings?.units) ? "1" : "0.001"}
                  step={isCountUnit(draft.unit, db.settings?.units) ? "1" : "0.001"}
                  value={draft.quantity}
                  onChange={event => setDraft({ ...draft, quantity: event.target.value })}
                  placeholder="0.00"
                />
              </Field>

              <Field label="وحدة الإدخال" required>
                <Select value={draft.unit} onChange={event => setDraft({ ...draft, unit: event.target.value })}>
                  {allUnits.map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}
                </Select>
              </Field>

              {/* Conversion Display Box */}
              <div>
                {conversionPreview && (
                  <div style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: conversionPreview.success ? '#f0fdf4' : '#fef2f2',
                    border: '1px solid ' + (conversionPreview.success ? '#bbf7d0' : '#fecaca'),
                    fontSize: '13px'
                  }}>
                    {conversionPreview.success ? (
                      <div>
                        <span>⚡ <b>الكمية الناتجة في المخزون:</b> </span>
                        <b style={{ color: '#15803d' }}>{number(conversionPreview.quantity)} {materialBaseUnit}</b>
                        {draft.unit !== materialBaseUnit && (
                          <small style={{ display: 'block', color: '#475569' }}>
                            (معامل التحويل: 1 {draft.unit} = {conversionPreview.factor} {materialBaseUnit})
                          </small>
                        )}
                      </div>
                    ) : (
                      <span style={{ color: '#b91c1c' }}>⚠️ {conversionPreview.error}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <FieldGrid columns={4}>
              <Field label="المخزن">
                <Select value={draft.warehouseId} onChange={event => setDraft({ ...draft, warehouseId: event.target.value, locationId: '' })}>
                  <option value="">اختر المخزن (اختياري)</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name} [{w.category || 'عام'}]</option>)}
                </Select>
              </Field>

              <Field label="موقع التخزين">
                <Select value={draft.locationId} onChange={event => {
                  const loc = availableLocations.find(l => l.id === event.target.value)
                  setDraft({ ...draft, locationId: event.target.value, warehouseId: loc ? loc.warehouseId : draft.warehouseId })
                }}>
                  <option value="">اختر الموقع (اختياري)</option>
                  {availableLocations.map(l => <option key={l.id} value={l.id}>{l.name} ({l.storageType})</option>)}
                </Select>
              </Field>

              <Field label="نوع التخزين">
                <Select value={draft.storageType} onChange={event => setDraft({ ...draft, storageType: event.target.value })}>
                  <option value="">حسب بطاقة الخامة</option>
                  <option>تجميد -18</option>
                  <option>تبريد 0-4</option>
                  <option>جاف</option>
                  <option>حسب تعليمات المورد</option>
                </Select>
              </Field>

              <Field label="وصف الموقع الإضافي">
                <Input value={draft.location} onChange={event => setDraft({ ...draft, location: event.target.value })} placeholder="مثال: عنبر 1 - رف B2" />
              </Field>
            </FieldGrid>

            <FieldGrid columns={3}>
              <Field label="رقم / مرجع الشهادة">
                <Input value={draft.certificateNumber} onChange={event => setDraft({ ...draft, certificateNumber: event.target.value })} placeholder="رقم الشهادة الصحية أو الفاتورة" />
              </Field>

              <Field label="تاريخ الإنتاج" required>
                <Input type="date" max={todayISO()} value={draft.prodDate} onChange={event => setDraft({ ...draft, prodDate: event.target.value })} />
              </Field>

              <Field label="مدة الصلاحية (يوم)" required>
                <Input type="number" min="1" step="1" value={draft.shelfDays} onChange={event => setDraft({ ...draft, shelfDays: event.target.value })} placeholder={material?.defaultShelfDays || 'أدخل المدة'} />
              </Field>
            </FieldGrid>

            <FieldGrid columns={2}>
              <Field label="تاريخ الانتهاء المحسوب">
                <Input value={expiryDate ? formatDate(expiryDate) : 'أدخل تاريخ الإنتاج والمدة'} readOnly className="readonly-control" />
              </Field>

              <Field label="ملاحظات الاستلام">
                <Input value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} placeholder="حالة الشحنة، درجة الحرارة عند الوصول..." />
              </Field>
            </FieldGrid>

            <div className="form-footer">
              <span className="helper-line">لن تدخل الخامة في خطوط الإنتاج قبل اعتماد قرار الجودة.</span>
              <Button type="submit">تسجيل الاستلام <span>←</span></Button>
            </div>
          </form>
        </Panel>
      )}

      <Panel>
        <div className="section-title">
          <div>
            <h2>آخر التشغيلات المستلمة</h2>
            <p>أحدث خمس تسجيلات واردة</p>
          </div>
        </div>
        {recent.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>رقم الاستلام</th>
                  <th>الخامة</th>
                  <th>المورد</th>
                  <th>التشغيلة</th>
                  <th>الكمية بالمخزن</th>
                  <th>المخزن والموقع</th>
                  <th>الانتهاء</th>
                  <th>الحالة</th>
                  <th>الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {recent.map(lot => (
                  <tr key={lot.id}>
                    <td className="mono">{lot.receiptNumber}</td>
                    <td className="strong-cell">{lot.materialName}</td>
                    <td>{lot.supplierName}</td>
                    <td className="mono">{lot.batchNumber}</td>
                    <td>
                      <b>{number(lot.weight)}</b> {lot.unit || 'كجم'}
                      {lot.receivedUnit && lot.receivedUnit !== lot.unit && (
                        <small style={{ display: 'block', color: '#64748b' }}>({lot.receivedQty} {lot.receivedUnit})</small>
                      )}
                    </td>
                    <td>
                      <div>
                        <b>{lot.warehouseName || (db.warehouses || []).find(w => w.id === lot.warehouseId)?.name || ''}</b>
                        <div><small style={{ color: '#64748b' }}>{lot.locationName || (db.storageLocations || []).find(l => l.id === lot.locationId)?.name || lot.location || '—'}</small></div>
                      </div>
                    </td>
                    <td>{formatDate(lot.expiryDate)}</td>
                    <td><span className="badge badge-warning">تحت الفحص</span></td>
                    <td>
                      <button
                        type="button"
                        className="mini-btn"
                        style={{ color: '#a26b1a', borderColor: '#f2dfbc', background: '#fdf8ef' }}
                        onClick={() => onNavigate && onNavigate('quality')}
                      >
                        فحص الجودة ➔
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-mark">↓</div>
            <strong>لا توجد استلامات بعد</strong>
            <span>ستظهر سجلات الاستلام هنا بعد إدخال أول تشغيلة.</span>
          </div>
        )}
      </Panel>
    </div>
  )
}

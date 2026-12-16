import React, { useMemo, useState } from 'react'
import { Badge, Button, Field, FieldGrid, Input, PageHeading, Panel, SearchBox, SectionTitle, Select, TextArea, Modal, ConversionEditor, WorkflowBar } from '../components.jsx'
import { makeId, number, getAllUnits, convertQuantity, validateUnitQuantity, isCountUnit } from '../lib.js'
import { saveProductEntity, toggleProductActive, checkMasterEntityDeletion, deleteMasterEntity, copyProductStages, canModifyItemUnitOrConversions } from '../operations.js'

const blankDraft = () => ({
  id: '',
  name: '',
  shelfDays: 90,
  baseUnit: 'كجم',
  weightPerUnitKg: '',
  storageType: 'تجميد -18',
  description: '',
  stages: [],
  recipe: [{ materialId: '', qtyPer100: '', inputQty: '', inputUnit: 'كجم' }]
})

export default function Products({ db, update, notify, onNavigate }) {
  const [draft, setDraft] = useState(blankDraft())
  const [copySourceId, setCopySourceId] = useState('')
  const [newStage, setNewStage] = useState({ name: '', isMandatory: true, description: '' })
  const [editingStageIndex, setEditingStageIndex] = useState(null)
  const [search, setSearch] = useState('')

  const materials = db.materials.filter(item => item.active !== false)
  const allUnits = getAllUnits(db.settings?.units)
  const isDiscrete = isCountUnit(draft.baseUnit, db.settings?.units)

  const isProductUsedInOrders = Boolean(draft.id && (db.productionOrders || []).some(o => o.productId === draft.id))

  const recipeTotalsByUnit = useMemo(() => {
    const map = new Map()
    for (const row of draft.recipe) {
      const selectedMat = materials.find(m => m.id === row.materialId)
      const u = selectedMat?.baseUnit || selectedMat?.unit || 'كجم'
      const q = Number(row.qtyPer100 || 0)
      map.set(u, (map.get(u) || 0) + q)
    }
    return [...map.entries()].map(([unit, total]) => ({ unit, total: Number(total.toFixed(3)) }))
  }, [draft.recipe, materials])

  const isHomogeneousKg = recipeTotalsByUnit.length === 1 && recipeTotalsByUnit[0].unit === 'كجم'
  const recipeTotalKg = isHomogeneousKg ? recipeTotalsByUnit[0].total : 0

  function setIngredient(index, key, value) {
    setDraft(prev => {
      const nextRecipe = prev.recipe.map((item, row) => {
        if (row !== index) return item
        const updated = { ...item, [key]: value }

        // Automatically convert inputQty to material's base unit for qtyPer100
        if (key === 'inputQty' || key === 'inputUnit' || key === 'materialId') {
          const mat = materials.find(m => m.id === (key === 'materialId' ? value : updated.materialId))
          const matBase = mat?.baseUnit || mat?.unit || 'كجم'
          const inputU = updated.inputUnit || matBase
          const inputQ = updated.inputQty !== '' ? Number(updated.inputQty) : ''

          if (inputQ !== '' && Number.isFinite(inputQ) && inputQ > 0) {
            const conv = convertQuantity({
              quantity: inputQ,
              fromUnit: inputU,
              toUnit: matBase,
              itemConversions: mat?.conversions || [],
              density: mat?.density,
              customUnits: db.settings?.units
            })
            if (conv.success) {
              updated.qtyPer100 = Number(conv.quantity.toFixed(3))
            } else {
              updated.qtyPer100 = inputQ
            }
          } else if (key === 'qtyPer100') {
            updated.qtyPer100 = value
          }
        }
        return updated
      })
      return { ...prev, recipe: nextRecipe }
    })
  }

  function addIngredient() {
    setDraft(prev => ({
      ...prev,
      recipe: [...prev.recipe, { materialId: '', qtyPer100: '', inputQty: '', inputUnit: 'كجم' }]
    }))
  }

  function removeIngredient(index) {
    setDraft(prev => ({ ...prev, recipe: prev.recipe.filter((_, row) => row !== index) }))
  }

  // --- Manufacturing Stages Handlers ---
  function handleAddOrUpdateStage() {
    const stageName = newStage.name.trim()
    if (!stageName) return notify('اكتب اسم مرحلة التصنيع', 'error')

    if (editingStageIndex !== null) {
      setDraft(prev => ({
        ...prev,
        stages: prev.stages.map((stg, idx) => idx === editingStageIndex ? {
          ...stg,
          name: stageName,
          isMandatory: newStage.isMandatory,
          description: newStage.description.trim()
        } : stg)
      }))
      setEditingStageIndex(null)
      notify('تم تحديث بيانات المرحلة')
    } else {
      const stage = {
        id: makeId('stg'),
        name: stageName,
        order: (draft.stages || []).length + 1,
        isMandatory: newStage.isMandatory !== false,
        description: newStage.description.trim()
      }
      setDraft(prev => ({
        ...prev,
        stages: [...(prev.stages || []), stage]
      }))
      notify('تمت إضافة مرحلة التصنيع')
    }

    setNewStage({ name: '', isMandatory: true, description: '' })
  }

  function startEditStage(index) {
    const stg = draft.stages[index]
    setEditingStageIndex(index)
    setNewStage({
      name: stg.name,
      isMandatory: stg.isMandatory !== false,
      description: stg.description || ''
    })
  }

  function cancelEditStage() {
    setEditingStageIndex(null)
    setNewStage({ name: '', isMandatory: true, description: '' })
  }

  function removeStage(index) {
    if (isProductUsedInOrders) {
      return notify('لا يمكن حذف مرحلة لمنتج مرتبط بأوامر تصنيع سابقة؛ الحذف محمي للحفاظ على سجلات التتبع.', 'error')
    }
    setDraft(prev => ({
      ...prev,
      stages: prev.stages.filter((_, idx) => idx !== index).map((stg, idx) => ({ ...stg, order: idx + 1 }))
    }))
    if (editingStageIndex === index) {
      cancelEditStage()
    }
  }

  function moveStage(index, direction) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= draft.stages.length) return
    const updated = [...draft.stages]
    const temp = updated[index]
    updated[index] = updated[targetIndex]
    updated[targetIndex] = temp
    setDraft(prev => ({
      ...prev,
      stages: updated.map((stg, idx) => ({ ...stg, order: idx + 1 }))
    }))
  }

  function handleCopyStages() {
    if (!copySourceId) return notify('اختر المنتج المراد نسخ المراحل منه', 'error')
    const res = copyProductStages(db, copySourceId)
    if (!res.success) return notify(res.error, 'error')
    setDraft(prev => ({
      ...prev,
      stages: res.stages
    }))
    notify('تم نسخ ' + res.stages.length + ' مرحلة من المنتج المحدد بنجاح')
  }

  function saveProduct(event) {
    event.preventDefault()
    if (isDiscrete && (!draft.weightPerUnitKg || Number(draft.weightPerUnitKg) <= 0)) {
      return notify('المنتج بالعبوة أو القطعة يتطلب تحديد وزن العبوة بالكيلوجرام بدقة', 'error')
    }

    const opRes = saveProductEntity(db, draft)
    if (!opRes.success) return notify(opRes.error, 'error')

    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return

    setDraft(blankDraft())
    setEditingStageIndex(null)
    setNewStage({ name: '', isMandatory: true, description: '' })
    notify(draft.id ? 'تم تحديث المنتج والوصفة والمراحل' : 'تم حفظ المنتج والوصفة والمراحل')
  }

  function editProduct(product) {
    setDraft({
      ...product,
      baseUnit: product.baseUnit || 'كجم',
      weightPerUnitKg: product.weightPerUnitKg || '',
      conversions: Array.isArray(product.conversions) ? product.conversions.map(c => ({ id: c.id || makeId('cnv'), fromUnit: c.fromUnit || c.unit || '', factor: Number(c.factor !== undefined ? c.factor : c.factorToBase || 1), toUnit: c.toUnit || c.baseUnit || (product.baseUnit || 'كجم') })) : [],
      stages: Array.isArray(product.stages) ? product.stages.map(s => ({ ...s })) : [],
      recipe: product.recipe?.length ? product.recipe.map(row => ({
        ...row,
        inputQty: row.inputQty !== undefined ? row.inputQty : row.qtyPer100,
        inputUnit: row.unit || 'كجم'
      })) : [{ materialId: '', qtyPer100: '', inputQty: '', inputUnit: 'كجم' }]
    })
    setEditingStageIndex(null)
    setNewStage({ name: '', isMandatory: true, description: '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function toggleProduct(product, explicitActive = null) {
    const opRes = toggleProductActive(db, product.id, explicitActive)
    if (!opRes.success) return notify(opRes.error, 'error')

    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return

    const isNowActive = opRes.nowActive
    notify(isNowActive ? ('تم تفعيل المنتج [' + product.name + '] بنجاح') : ('تم تعطيل المنتج [' + product.name + '] بنجاح'))
  }

  const [deleteTarget, setDeleteTarget] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)

  function requestDeleteProduct(product) {
    const check = checkMasterEntityDeletion(db, 'products', product.id)
    setDeleteTarget({
      product,
      isLinked: check.isLinked,
      reason: check.reason
    })
  }

  function executeDeleteProduct() {
    if (!deleteTarget) return
    if (deleteTarget.isLinked) {
      const targetActive = deleteTarget.product.active === false ? true : false
      const opRes = toggleProductActive(db, deleteTarget.product.id, targetActive)
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      setDeleteTarget(null)
      notify(targetActive ? ('تم إعادة تفعيل المنتج [' + deleteTarget.product.name + '] بنجاح') : ('تم تعطيل المنتج [' + deleteTarget.product.name + '] بنجاح لحماية سلامة السجلات التاريخية والتتبع.'))
      return
    }

    setIsDeleting(true)
    try {
      const opRes = deleteMasterEntity(db, 'products', deleteTarget.product.id)
      if (!opRes.success) return notify(opRes.error, 'error')

      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return

      notify('تم حذف المنتج والوصفة [' + deleteTarget.product.name + '] نهائياً')
      if (draft.id === deleteTarget.product.id) {
        setDraft(blankDraft())
      }
      setDeleteTarget(null)
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="تعريفات التصنيع" title="المنتجات والوصفات ومراحل التشغيل" description="عرّف مواصفات المنتج ووحدة المخزون، ووصفة المكونات لكل 100 كجم، وتسلسل مراحل التصنيع القياسية." />
      <WorkflowBar
        currentStep="production"
        onNavigate={onNavigate}
        nextStep="production"
        nextLabel="أوامر التصنيع"
      />
      <Panel>
        <form onSubmit={saveProduct}>
          <div className="form-heading">
            <div>
              <h2>{draft.id ? 'تعديل المنتج والوصفة والمراحل' : 'إضافة منتج جديد'}</h2>
              <p>أوامر التصنيع الجديدة تستخدم الوصفة والمراحل المحفوظة بشكل مجمد ومستقل.</p>
            </div>
            {draft.id && <Button variant="text" type="button" onClick={() => setDraft(blankDraft())}>إلغاء التعديل</Button>}
          </div>

          <FieldGrid columns={4}>
            <Field label="اسم المنتج" required>
              <Input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="مثال: برجر بقري سوبر" />
            </Field>
            <Field label="وحدة المنتج الأساسية" required>
              <Select
                value={draft.baseUnit}
                onChange={event => setDraft({ ...draft, baseUnit: event.target.value })}
                disabled={Boolean(draft.id && !canModifyItemUnitOrConversions(db, 'products', draft.id, '___PROBE___').allowed)}
              >
                {allUnits.map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}
              </Select>
              {Boolean(draft.id && !canModifyItemUnitOrConversions(db, 'products', draft.id, '___PROBE___').allowed) && (
                <small style={{ color: '#b91c1c', display: 'block', marginTop: '2px', fontSize: '11px' }}>
                  🔒 وحدة المنتج مؤمّنة لوجود تشغيلات أو أوامر سابقة.
                </small>
              )}
            </Field>
            {isDiscrete ? (
              <Field label="وزن العبوة/القطعة (كجم)" required>
                <Input
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={draft.weightPerUnitKg}
                  onChange={event => setDraft({ ...draft, weightPerUnitKg: event.target.value })}
                  placeholder="مثال: 0.400 لوزن 400 جم"
                />
              </Field>
            ) : (
              <Field label="مدة صلاحية المنتج (يوم)" required>
                <Input type="number" min="1" value={draft.shelfDays} onChange={event => setDraft({ ...draft, shelfDays: Number(event.target.value) })} />
              </Field>
            )}
            <Field label="التخزين">
              <Select value={draft.storageType} onChange={event => setDraft({ ...draft, storageType: event.target.value })}>
                <option>تجميد -18</option>
                <option>تبريد 0-4</option>
                <option>جاف</option>
              </Select>
            </Field>
          </FieldGrid>

          {isDiscrete && (
            <FieldGrid columns={2}>
              <Field label="مدة صلاحية المنتج (يوم)" required>
                <Input type="number" min="1" value={draft.shelfDays} onChange={event => setDraft({ ...draft, shelfDays: Number(event.target.value) })} />
              </Field>
              <div className="helper-box" style={{ alignSelf: 'center', padding: '10px 14px', background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: '13px', color: '#475569' }}>
                ℹ️ <b>تنبيه وزن الوحدة:</b> بما أن المنتج يُدار بـ [{draft.baseUnit}]، يُستخدم وزن الوحدة ({draft.weightPerUnitKg || '—'} كجم) لتحويل كمية أمر التصنيع بدقة لحساب خامات الوصفة المحسوبة على أساس 100 كجم.
              </div>
            </FieldGrid>
          )}

          <Field label="وصف مختصر">
            <TextArea rows="2" value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} placeholder="ملاحظات تعريف المنتج ومواصفاته" />
          </Field>

          <ConversionEditor
            conversions={draft.conversions || []}
            onChange={newConvs => setDraft({ ...draft, conversions: newConvs })}
            allUnits={allUnits}
            baseUnit={draft.baseUnit || 'كجم'}
            lockedConversions={Boolean(draft.id && !canModifyItemUnitOrConversions(db, 'products', draft.id, '___PROBE___').allowed) ? (db.products.find(p => p.id === draft.id)?.conversions || []) : []}
          />

          {/* -------------------- MANUFACTURING STAGES SECTION -------------------- */}
          <div className="recipe-editor" style={{ marginBottom: '24px' }}>
            <div className="recipe-header">
              <div>
                <b>مراحل التصنيع القياسية للمنتج</b>
                <small>حدد مراحل التصنيع وترتيبها وهل هي إلزامية أم اختيارية. لا تفرض المنظومة مراحل ثابتة.</small>
              </div>
              <span className="recipe-total">{(draft.stages || []).length} مراحل محددة</span>
            </div>

            {/* Copy stages bar */}
            {db.products.filter(p => p.id !== draft.id && p.stages?.length).length > 0 && (
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', padding: '10px 14px', background: '#f1f5f9', borderRadius: 8, marginBottom: '14px' }}>
                <span style={{ fontSize: '13px', color: '#334155' }}>📋 <b>نسخ المراحل من منتج آخر:</b></span>
                <select
                  style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                  value={copySourceId}
                  onChange={e => setCopySourceId(e.target.value)}
                >
                  <option value="">اختر المنتج المصدر...</option>
                  {db.products.filter(p => p.id !== draft.id && p.stages?.length).map(p => (
                    <option key={p.id} value={p.id}>{p.name} ({p.stages.length} مرحلة)</option>
                  ))}
                </select>
                <Button type="button" variant="outline" onClick={handleCopyStages}>نسخ المراحل</Button>
              </div>
            )}

            {isProductUsedInOrders && (
              <div style={{ padding: '8px 12px', background: '#fef3c7', borderRadius: 6, color: '#92400e', fontSize: '12px', marginBottom: '12px' }}>
                ⚠️ <b>حماية التتبع:</b> هذا المنتج مستخدم بالفعل في أوامر تصنيع. يمكنك إضافة مراحل جديدة أو تعديل التسميات، ولكن حذف المراحل القائمة محمي لضمان اتساق تاريخ التشغيل.
              </div>
            )}

            {/* Stages Table / List */}
            {(draft.stages || []).length > 0 ? (
              <div className="table-wrap" style={{ marginBottom: '14px' }}>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '40px' }}>#</th>
                      <th>اسم المرحلة</th>
                      <th style={{ width: '130px' }}>طبيعة المرحلة</th>
                      <th>ملاحظات / إرشادات</th>
                      <th style={{ width: '190px' }}>الإجراءات والترتيب</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.stages.map((stg, index) => (
                      <tr key={stg.id || index} style={{ background: editingStageIndex === index ? '#f0f9ff' : 'transparent' }}>
                        <td className="mono" style={{ textAlign: 'center' }}>{index + 1}</td>
                        <td className="strong-cell">{stg.name}</td>
                        <td>
                          <Badge status={stg.isMandatory !== false ? 'blocked' : 'available'}>
                            {stg.isMandatory !== false ? 'إلزامية' : 'اختيارية'}
                          </Badge>
                        </td>
                        <td style={{ color: '#64748b', fontSize: '13px' }}>{stg.description || '—'}</td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                            <button type="button" className="mini-btn" onClick={() => moveStage(index, -1)} disabled={index === 0} title="تحريك لأعلى">▲</button>
                            <button type="button" className="mini-btn" onClick={() => moveStage(index, 1)} disabled={index === draft.stages.length - 1} title="تحريك لأسفل">▼</button>
                            <button type="button" className="mini-btn edit-btn" onClick={() => startEditStage(index)}>تعديل</button>
                            <button
                              type="button"
                              className="mini-btn danger"
                              onClick={() => removeStage(index)}
                              disabled={isProductUsedInOrders}
                              title={isProductUsedInOrders ? 'لا يمكن حذف مرحلة لمنتج مستخدم بأوامر تشغيل' : 'حذف المرحلة'}
                            >
                              حذف
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '16px', color: '#64748b', fontSize: '13px' }}>
                لم تُضف مراحل تصنيع لهذا المنتج بعد. استخدم النموذج أدناه لإضافة مراحل التشغيل.
              </div>
            )}

            {/* Add / Edit Stage Sub-form */}
            <div style={{ padding: '12px', background: '#f8fafc', borderRadius: 8, border: '1px dashed #cbd5e1' }}>
              <div style={{ fontSize: '13px', fontWeight: 'bold', marginBottom: '8px', color: '#1e293b' }}>
                {editingStageIndex !== null ? 'تعديل المرحلة الحالية' : 'إضافة مرحلة تصنيع جديدة'}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 2fr auto', gap: '10px', alignItems: 'center' }}>
                <Input
                  value={newStage.name}
                  onChange={e => setNewStage({ ...newStage, name: e.target.value })}
                  placeholder="اسم المرحلة (مثال: الفرم، الخلط، التعبئة، المعاملة الحرارية)"
                />
                <Select
                  value={newStage.isMandatory ? 'mandatory' : 'optional'}
                  onChange={e => setNewStage({ ...newStage, isMandatory: e.target.value === 'mandatory' })}
                >
                  <option value="mandatory">مرحلة إلزامية</option>
                  <option value="optional">مرحلة اختيارية</option>
                </Select>
                <Input
                  value={newStage.description}
                  onChange={e => setNewStage({ ...newStage, description: e.target.value })}
                  placeholder="ملاحظات أو مواصفات فنية اختيارية"
                />
                <div style={{ display: 'flex', gap: '6px' }}>
                  <Button type="button" variant="primary" onClick={handleAddOrUpdateStage}>
                    {editingStageIndex !== null ? 'حفظ المرحلة' : '＋ إضافة المرحلة'}
                  </Button>
                  {editingStageIndex !== null && (
                    <Button type="button" variant="text" onClick={cancelEditStage}>إلغاء</Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* -------------------- RECIPE EDITOR SECTION -------------------- */}
          <div className="recipe-editor">
            <div className="recipe-header">
              <div>
                <b>مكونات الوصفة</b>
                <small>الكمية المطلوبة لإنتاج 100 كجم من المنتج النهائي. تُخزن وتُحسب بوحدة الخامة الأساسية.</small>
              </div>
              {isHomogeneousKg ? (
                <span className={'recipe-total ' + (recipeTotalKg > 100 ? 'total-warning' : '')}>
                  المجموع {number(recipeTotalKg)} كجم
                </span>
              ) : (
                <span className="recipe-total">
                  المجموع: {recipeTotalsByUnit.length > 0 ? recipeTotalsByUnit.map(r => number(r.total) + ' ' + r.unit).join(' + ') : '0'}
                </span>
              )}
            </div>

            {draft.recipe.map((row, index) => {
              const selectedMat = materials.find(m => m.id === row.materialId)
              const matBase = selectedMat?.baseUnit || selectedMat?.unit || 'كجم'
              return (
                <div className="recipe-row" key={index} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: '10px' }}>
                  <Select
                    value={row.materialId}
                    onChange={event => setIngredient(index, 'materialId', event.target.value)}
                  >
                    <option value="">اختر الخامة</option>
                    {materials.map(item => (
                      <option key={item.id} value={item.id}>{item.name} ({item.baseUnit || item.unit || 'كجم'})</option>
                    ))}
                  </Select>

                  <Input
                    type="number"
                    min="0.001"
                    step="0.001"
                    value={row.inputQty !== undefined ? row.inputQty : row.qtyPer100}
                    onChange={event => setIngredient(index, 'inputQty', event.target.value)}
                    placeholder="الكمية المدخلة"
                  />

                  <Select
                    value={row.inputUnit || matBase}
                    onChange={event => setIngredient(index, 'inputUnit', event.target.value)}
                  >
                    {allUnits.map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}
                  </Select>

                  <div style={{ display: 'flex', alignItems: 'center', fontSize: '13px', color: '#475569', background: '#f8fafc', padding: '0 8px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                    <b>{number(row.qtyPer100)}</b>&nbsp;{matBase}/100كجم
                  </div>

                  <button className="icon-button danger-icon" type="button" onClick={() => removeIngredient(index)} aria-label="حذف المكون">×</button>
                </div>
              )
            })}

            <div className="recipe-bottom">
              <Button type="button" variant="outline" onClick={addIngredient}>＋ إضافة خامة للوصفة</Button>
              <span className="footnote">يمكن إدخال الخامة بالجرام أو الكيلوجرام أو اللتر ويتم تحويلها وحفظها بوحدة الخامة الأساسية بدقة.</span>
            </div>
          </div>

          <div className="form-footer">
            <span className="helper-line">لا تشمل الوصفة أي أسعار أو تكاليف.</span>
            <Button type="submit">{draft.id ? 'حفظ تعديلات المنتج' : 'حفظ المنتج والوصفة'}</Button>
          </div>
        </form>
      </Panel>

      <Panel>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>المنتجات والوصفات المعرفة</h2>
            <p style={{ margin: '3px 0 0', color: '#888', fontSize: '12px' }}>
              إجمالي {db.products.length} منتج مسجل بالمنظومة
            </p>
          </div>
          <SearchBox
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="ابحث باسم المنتج..."
          />
        </div>

        {db.products.length ? (
          <div className="product-grid">
            {(db.products || [])
              .filter(p => !search || p.name.toLowerCase().includes(search.toLowerCase()))
              .map(product => {
                const stagesCount = (product.stages || []).length
                const mandatoryStages = (product.stages || []).filter(s => s.isMandatory !== false).length
                return (
                  <article className={'product-card ' + (product.active === false ? 'product-inactive' : '')} key={product.id}>
                    <div className="product-card-top">
                      <span className="product-mark">P</span>
                      <Badge status={product.active === false ? 'blocked' : 'available'}>
                        {product.active === false ? 'معطل' : 'نشط'}
                      </Badge>
                    </div>
                    <h3>{product.name}</h3>
                    <p>{product.description || 'بدون وصف'}</p>
                    <div className="product-meta">
                      <span>صلاحية <b>{number(product.shelfDays, 0)} يوم</b></span>
                      <span>الوحدة: <b>{product.baseUnit || 'كجم'}</b></span>
                      {product.weightPerUnitKg && <span>وزن: <b>{product.weightPerUnitKg} كجم</b></span>}
                      <span>{product.storageType}</span>
                    </div>

                    {stagesCount > 0 ? (
                      <div style={{ margin: '8px 0', padding: '8px 10px', background: '#f8fafc', borderRadius: 6, border: '1px solid #e2e8f0', fontSize: '12px' }}>
                        <div style={{ fontWeight: 'bold', color: '#334155', marginBottom: '4px' }}>
                          مراحل التصنيع ({stagesCount} مراحل - {mandatoryStages} إلزامية):
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                          {product.stages.map((s, idx) => (
                            <span
                              key={s.id || idx}
                              style={{
                                padding: '2px 6px',
                                background: s.isMandatory !== false ? '#e0f2fe' : '#f1f5f9',
                                color: s.isMandatory !== false ? '#0369a1' : '#475569',
                                borderRadius: 4,
                                fontSize: '11px'
                              }}
                            >
                              {idx + 1}. {s.name} {s.isMandatory !== false ? '★' : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: '11px', color: '#94a3b8', margin: '4px 0' }}>لا توجد مراحل محددة</div>
                    )}

                    <div className="product-recipe-list">
                      {(product.recipe || []).map((row, index) => {
                        const raw = db.materials.find(item => item.id === row.materialId)
                        const unit = row.unit || raw?.baseUnit || raw?.unit || 'كجم'
                        return (
                          <div key={index}>
                            <span>{raw?.name || 'خامة غير معرفة'}</span>
                            <b>{number(row.qtyPer100)} {unit}</b>
                          </div>
                        )
                      })}
                    </div>

                    <div className="product-actions" style={{ flexWrap: 'wrap' }}>
                      {product.active !== false && onNavigate && (
                        <Button
                          variant="light"
                          onClick={() => onNavigate('production', { productId: product.id })}
                          title="بدء أمر تصنيع لهذا المنتج"
                          style={{ color: '#641c2b', borderColor: '#ebd7da' }}
                        >
                          بدء تصنيع ➔
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => editProduct(product)}>تعديل المواصفات</Button>
                      <button type="button" className="mini-btn danger" onClick={() => requestDeleteProduct(product)}>حذف</button>
                      <button className="link-button" onClick={() => toggleProduct(product)}>
                        {product.active === false ? 'تفعيل' : 'تعطيل'}
                      </button>
                    </div>
                  </article>
                )
              })}
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-mark">▦</div>
            <strong>لم تتم إضافة منتجات</strong>
            <span>عرّف المنتج ووصفته ومراحل تشغيله لبدء إنشاء أوامر التصنيع.</span>
          </div>
        )}
      </Panel>

      {/* -------------------- DELETE / LOCK MODAL -------------------- */}
      {deleteTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isDeleting && setDeleteTarget(null)}
          title={deleteTarget.isLinked ? 'تعذر حذف المنتج' : 'تأكيد حذف المنتج والوصفة'}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>إلغاء</Button>
              {deleteTarget.isLinked ? (
                <Button variant="primary" type="button" onClick={executeDeleteProduct} disabled={isDeleting}>
                  {deleteTarget.product.active === false ? 'إعادة التفعيل' : 'تعطيل المنتج بدلاً من حذفه'}
                </Button>
              ) : (
                <Button variant="danger" type="button" onClick={executeDeleteProduct} disabled={isDeleting}>
                  {isDeleting ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}
                </Button>
              )}
            </>
          }
        >
          {deleteTarget.isLinked ? (
            <div className="confirm-dialog-content">
              <div className="backup-alert backup-alert-warning">
                <span className="backup-alert-symbol">⚠️</span>
                <div>
                  <b>لا يمكن حذف المنتج [{deleteTarget.product.name}] نهائياً:</b>
                  <div>{deleteTarget.reason}</div>
                </div>
              </div>
              <p>
                حذف المنتج المسجل به أوامر تصنيع أو تشغيلات سيتسبب في كسر شجرة تتبع الإنتاج وأذونات الصرف.
                يمكنك <b>تعطيل المنتج</b> لمنع إنشاء أوامر تشغيل جديدة له مع الحفاظ على البيانات والتقارير السابقة.
              </p>
            </div>
          ) : (
            <div className="confirm-dialog-content">
              <p>
                هل أنت متأكد من رغبتك في حذف المنتج <b>[{deleteTarget.product.name}]</b> ووصفته نهائياً؟
              </p>
              <div className="confirm-details-box">
                <div>• هذا المنتج لم يُستخدم في أي أوامر تصنيع أو تشغيلات بعد.</div>
                <div>• سيتم حذف الوصفة والمراحل بالكامل، والإجراء نهائي.</div>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

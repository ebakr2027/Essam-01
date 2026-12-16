import React, { useMemo, useState } from 'react'
import { Badge, Button, EmptyState, Field, Input, Panel, SearchBox, SectionTitle, Select, TextArea } from '../components.jsx'
import { makeId, todayISO } from '../lib.js'
import { prepareTqfQualityImport } from '../qualityLegacyImport.js'
import QualityReportTemplates from '../components/QualityReportTemplates.jsx'
import { QUALITY_REPORT_TEMPLATES } from '../qualityReportCatalog.js'

const resultChoices = [
  { value: 'pass', label: 'مطابق' },
  { value: 'fail', label: 'غير مطابق' }
]

const FORM_DEFS = [
  {
    id: 'storage-temperature', name: 'متابعة حرارة مواقع التخزين', category: 'المخازن',
    fields: [
      { key: 'storageLocation', label: 'موقع التخزين', type: 'link', collection: 'storageLocations', required: true, getLabel: item => item.name },
      { key: 'temperature', label: 'درجة الحرارة المقاسة (°م)', type: 'number', required: true }
    ]
  },
  {
    id: 'metal-detector', name: 'اختبار جهاز كشف المعادن', category: 'الإنتاج',
    fields: [
      { key: 'product', label: 'المنتج', type: 'link', collection: 'products', required: true, getLabel: item => item.name },
      { key: 'ferrous', label: 'اختبار العينة الحديدية', type: 'select', options: resultChoices, required: true },
      { key: 'nonFerrous', label: 'اختبار العينة غير الحديدية', type: 'select', options: resultChoices, required: true },
      { key: 'stainless', label: 'اختبار عينة الستانلس', type: 'select', options: resultChoices, required: true }
    ]
  },
  {
    id: 'cooking-check', name: 'متابعة الطهي والتسوية', category: 'الإنتاج',
    fields: [
      { key: 'productionOrder', label: 'أمر الإنتاج', type: 'link', collection: 'productionOrders', required: true, getLabel: item => `${item.code || item.id} · ${item.productName || ''}` },
      { key: 'coreTemperature', label: 'درجة الحرارة المقاسة (°م)', type: 'number', required: true },
      { key: 'durationMinutes', label: 'مدة الطهي (دقيقة)', type: 'number', required: true },
      { key: 'appearance', label: 'مظهر المنتج بعد الطهي', type: 'select', options: [{ value: 'pass', label: 'طبيعي' }, { value: 'fail', label: 'يحتاج مراجعة' }], required: true }
    ]
  },
  {
    id: 'sanitation-check', name: 'نظافة الصالة ومناطق العمل', category: 'الجودة والنظافة',
    fields: [
      { key: 'area', label: 'المنطقة', type: 'select', options: ['صالة الإنتاج', 'منطقة الاستلام', 'منطقة التعبئة', 'المعمل', 'منطقة التخزين'].map(value => ({ value, label: value })), required: true },
      { key: 'surfaces', label: 'الأسطح ومناطق التلامس', type: 'select', options: resultChoices, required: true },
      { key: 'equipment', label: 'المعدات والأدوات', type: 'select', options: resultChoices, required: true },
      { key: 'floor', label: 'الأرضيات والمصارف', type: 'select', options: resultChoices, required: true }
    ]
  },
  {
    id: 'vehicle-check', name: 'فحص مركبة نقل المنتجات', category: 'التوزيع',
    fields: [
      { key: 'vehicle', label: 'المركبة', type: 'link', collection: 'vehicles', required: true, getLabel: item => `${item.plateNumber || item.name || item.id}` },
      { key: 'temperature', label: 'درجة حرارة صندوق النقل (°م)', type: 'number' },
      { key: 'cleanliness', label: 'نظافة صندوق النقل', type: 'select', options: resultChoices, required: true },
      { key: 'condition', label: 'سلامة الصندوق والأبواب', type: 'select', options: resultChoices, required: true }
    ]
  },
  {
    id: 'loading-check', name: 'فحص تحميل المنتج النهائي', category: 'التوزيع',
    fields: [
      { key: 'finishedLot', label: 'تشغيلة المنتج النهائي', type: 'link', collection: 'finishedLots', required: true, getLabel: item => `${item.productName || 'منتج'} · ${item.batchNumber || item.id}` },
      { key: 'vehicle', label: 'مركبة النقل', type: 'link', collection: 'vehicles', required: true, getLabel: item => item.plateNumber || item.name || item.id },
      { key: 'packaging', label: 'سلامة العبوات', type: 'select', options: resultChoices, required: true },
      { key: 'label', label: 'مطابقة بيانات الملصق', type: 'select', options: resultChoices, required: true },
      { key: 'seal', label: 'سلامة الختم أو الإغلاق', type: 'select', options: resultChoices, required: true }
    ]
  },
  {
    id: 'lab-sample', name: 'تسجيل نتيجة عينة معملية', category: 'المعمل',
    fields: [
      { key: 'sampleType', label: 'نوع العينة', type: 'select', options: ['منتج نهائي', 'خامة', 'مياه', 'مسحة سطح', 'أخرى'].map(value => ({ value, label: value })), required: true },
      { key: 'sampleCode', label: 'رقم أو وصف العينة', type: 'text', required: true },
      { key: 'method', label: 'طريقة أو مرجع الفحص', type: 'text' },
      { key: 'resultText', label: 'النتيجة المسجلة', type: 'textarea', required: true },
      { key: 'decision', label: 'قرار مسؤول المعمل', type: 'select', options: [{ value: 'pass', label: 'مقبولة' }, { value: 'hold', label: 'معلقة لحين المراجعة' }, { value: 'fail', label: 'غير مقبولة' }], required: true }
    ]
  },
  {
    id: 'frozen-packing', name: 'فحص تعبئة وتغليف المجمدات', category: 'الإنتاج',
    fields: [
      { key: 'productName', label: 'اسم المنتج', type: 'text', required: true },
      { key: 'batchNumber', label: 'رقم التشغيلة', type: 'text', required: true },
      { key: 'productionDate', label: 'تاريخ الإنتاج', type: 'date', required: true },
      { key: 'quantity', label: 'الكمية المفحوصة', type: 'number' },
      { key: 'productTemperature', label: 'درجة حرارة المنتج المسجلة (°م)', type: 'number' },
      { key: 'packaging', label: 'سلامة العبوة', type: 'select', options: resultChoices, required: true },
      { key: 'print', label: 'وضوح الطباعة والبيانات', type: 'select', options: resultChoices, required: true },
      { key: 'seal', label: 'سلامة الإغلاق', type: 'select', options: resultChoices, required: true },
      { key: 'sensory', label: 'الفحص الظاهري والحسي', type: 'select', options: resultChoices, required: true },
      { key: 'wasteWeight', label: 'وزن فاقد العبوات (اختياري)', type: 'number' }
    ]
  },
  {
    id: 'ventilation-hygiene', name: 'فحص النظافة والتهوية', category: 'الجودة والنظافة',
    fields: [
      { key: 'area', label: 'المنطقة أو الصالة', type: 'text', required: true },
      { key: 'temperature', label: 'الحرارة المسجلة (°م)', type: 'number' },
      { key: 'humidity', label: 'الرطوبة المسجلة (%)', type: 'number' },
      { key: 'floor', label: 'الأرضيات والمصارف', type: 'select', options: resultChoices, required: true },
      { key: 'walls', label: 'الجدران والأسقف', type: 'select', options: resultChoices, required: true },
      { key: 'ventilation', label: 'حالة التهوية', type: 'select', options: resultChoices, required: true },
      { key: 'pests', label: 'ملاحظة آثار آفات', type: 'select', options: [{ value: 'pass', label: 'لا توجد ملاحظة' }, { value: 'fail', label: 'توجد ملاحظة وتحتاج متابعة' }], required: true }
    ]
  },
  {
    id: 'monthly-hygiene', name: 'قائمة متابعة النظافة الدورية', category: 'الجودة والنظافة',
    fields: [
      { key: 'area', label: 'المنطقة', type: 'text', required: true },
      { key: 'checkItem', label: 'البند الذي تمت مراجعته', type: 'select', options: ['الأرضيات', 'الجدران والأسقف', 'المصارف', 'الأحواض', 'سلال المخلفات', 'أسطح العمل', 'المعدات', 'الثلاجات ومناطق التبريد'].map(value => ({ value, label: value })), required: true },
      { key: 'condition', label: 'نتيجة المراجعة', type: 'select', options: resultChoices, required: true },
      { key: 'actionTaken', label: 'الإجراء أو الملاحظة', type: 'text' }
    ]
  },
  {
    id: 'luncheon-packing', name: 'فحص تعبئة وتغليف اللانشون', category: 'الإنتاج',
    fields: [
      { key: 'productName', label: 'اسم المنتج', type: 'text', required: true },
      { key: 'batchNumber', label: 'رقم التشغيلة', type: 'text', required: true },
      { key: 'quantity', label: 'الكمية المفحوصة', type: 'number' },
      { key: 'productTemperature', label: 'درجة الحرارة المسجلة (°م)', type: 'number' },
      { key: 'packaging', label: 'سلامة العبوة', type: 'select', options: resultChoices, required: true },
      { key: 'print', label: 'الطباعة والباركود', type: 'select', options: resultChoices, required: true },
      { key: 'seal', label: 'سلامة اللحام أو الإغلاق', type: 'select', options: resultChoices, required: true },
      { key: 'label', label: 'مطابقة بطاقة البيانات', type: 'select', options: resultChoices, required: true }
    ]
  }
]

const ALL_QUALITY_FORMS = [...FORM_DEFS, ...QUALITY_REPORT_TEMPLATES]

function displayReportCell(value, column) {
  if (value === 'pass') return 'مطابق / سليم'
  if (value === 'fail') return 'غير مطابق / يحتاج إجراء'
  if (value === 'na') return 'لا ينطبق'
  if (value === 'yes') return 'نعم'
  if (value === 'no') return 'لا'
  const option = column?.options?.find(item => item.value === value)
  return option?.label || value || '—'
}

const STATUS_LABELS = {
  passed: 'مطابق',
  correction: 'يتطلب إجراءً تصحيحيًا',
  out_of_range: 'خارج الحدود المسجلة',
  no_limits: 'مسجل دون حدود معتمدة',
  on_hold: 'معلق للمراجعة',
  failed: 'غير مقبول',
  legacy_imported: 'مستورد من TQF · يحتاج مراجعة'
}

const ACTION_STATUS_LABELS = { open: 'مفتوح', in_progress: 'قيد التنفيذ', closed: 'مغلق بعد التحقق' }

function csvCell(value) {
  let text = value === undefined || value === null ? '' : String(value)
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replaceAll('"', '""')}"`
}

function linkOptions(db, field) {
  return (db[field.collection] || []).filter(item => item && item.active !== false).map(item => ({
    value: item.id,
    label: field.getLabel(item),
    item
  }))
}

function getOutcome(form, values, selectedLinks, db) {
  if (form.id === 'lab-sample') {
    return values.decision === 'pass' ? 'passed' : values.decision === 'hold' ? 'on_hold' : 'failed'
  }
  if (Object.values(values).some(value => value === 'fail')) return 'correction'
  if (form.id === 'storage-temperature') {
    const location = selectedLinks.storageLocation
    if (!location || location.tempMin === undefined || location.tempMax === undefined || location.tempMin === '' || location.tempMax === '') return 'no_limits'
    const measured = Number(values.temperature)
    return measured < Number(location.tempMin) || measured > Number(location.tempMax) ? 'out_of_range' : 'passed'
  }
  if (form.id === 'vehicle-check') {
    const vehicle = selectedLinks.vehicle
    if (!vehicle || vehicle.tempMin === undefined || vehicle.tempMax === undefined || vehicle.tempMin === '' || vehicle.tempMax === '') return 'no_limits'
    if (values.temperature === undefined || values.temperature === '') return 'no_limits'
    const measured = Number(values.temperature)
    return measured < Number(vehicle.tempMin) || measured > Number(vehicle.tempMax) ? 'out_of_range' : 'passed'
  }
  return 'passed'
}

export default function QualityRecords({ db, update, notify, currentUser }) {
  const [entryMode, setEntryMode] = useState('factory')
  const [formId, setFormId] = useState(FORM_DEFS[0].id)
  const [recordDate, setRecordDate] = useState(todayISO())
  const [shift, setShift] = useState('')
  const [inspector, setInspector] = useState(currentUser || '')
  const [values, setValues] = useState({})
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [filterForm, setFilterForm] = useState('all')
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [importPlan, setImportPlan] = useState(null)
  const [importBusy, setImportBusy] = useState(false)
  const [importedSoFar, setImportedSoFar] = useState(0)
  const [capaOpenId, setCapaOpenId] = useState('')
  const [capaDrafts, setCapaDrafts] = useState({})
  const form = FORM_DEFS.find(item => item.id === formId) || FORM_DEFS[0]
  const records = useMemo(() => {
    const query = search.trim().toLowerCase()
    return [...(db.qualityRecords || [])]
      .filter(record => filterForm === 'all' || record.formId === filterForm)
      .filter(record => !dateFrom || String(record.recordDate || '') >= dateFrom)
      .filter(record => !dateTo || String(record.recordDate || '') <= dateTo)
      .filter(record => !query || [record.formName, record.reportCode, record.reportPeriod, record.recordDate, record.inspector, record.shift, record.notes, record.statusLabel, record.legacySource?.store, record.legacySource?.recordId, JSON.stringify(record.reportSnapshot || ''), ...Object.values(record.valueDisplay || {}), ...Object.values(record.links || {}).map(link => link?.label)].join(' ').toLowerCase().includes(query))
      .sort((left, right) => String(right.recordDate || '').localeCompare(String(left.recordDate || '')) || String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
  }, [db.qualityRecords, filterForm, search, dateFrom, dateTo])

  function clearForm() {
    setValues({})
    setNotes('')
    setRecordDate(todayISO())
    setShift('')
    setInspector(currentUser || '')
  }

  function setFieldValue(key, value) {
    setValues(previous => ({ ...previous, [key]: value }))
  }

  async function readImportFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > 50 * 1024 * 1024) return notify('حجم الملف أكبر من الحد المسموح به (50 ميجابايت).', 'error')
    try {
      const payload = JSON.parse(await file.text())
      const prepared = prepareTqfQualityImport(payload, file.name, (db.qualityRecords || []).map(record => record.id))
      if (!prepared.valid) return notify(prepared.error, 'error')
      if (!prepared.totalNew) return notify(`لم أجد سجلات جديدة؛ تم تجاوز ${prepared.totalDuplicate} سجل مكرر.`)
      setImportedSoFar(0)
      setImportPlan(prepared)
      notify(`تمت قراءة ${prepared.totalAvailable} سجل. الجديد ${prepared.totalNew}، والمكرر ${prepared.totalDuplicate}. راجع الملخص ثم ابدأ الاستيراد.`)
    } catch (error) {
      notify(`تعذر قراءة ملف TQF: ${error.message || 'تأكد أن الملف بصيغة JSON صحيحة.'}`, 'error')
    }
  }

  async function importNextBatch() {
    if (!importPlan?.records?.length || importBusy) return
    const batchSize = 400
    const batch = importPlan.records.slice(0, batchSize)
    setImportBusy(true)
    try {
      const result = await update(previous => ({ ...previous, qualityRecords: [...batch, ...(previous.qualityRecords || [])] }), {
        action: 'quality_tqf_import', entity: 'quality_record_import', entityId: makeId('tqf-import'),
        reason: `استيراد ${batch.length} سجل جودة من TQF`
      })
      if (!result?.success) return
      const remaining = importPlan.records.slice(batch.length)
      const nextImported = importedSoFar + batch.length
      setImportedSoFar(nextImported)
      setImportPlan(remaining.length ? { ...importPlan, records: remaining, totalNew: remaining.length } : null)
      notify(remaining.length
        ? `تم استيراد ${nextImported} سجل. اضغط «استيراد الدفعة التالية» لإكمال ${remaining.length} سجل.`
        : `اكتمل الاستيراد. إجمالي السجلات الجديدة: ${nextImported}.`)
    } finally {
      setImportBusy(false)
    }
  }

  function openCorrectiveAction(record) {
    const action = record.correctiveAction || {}
    setCapaDrafts(previous => ({
      ...previous,
      [record.id]: {
        description: action.description || record.notes || '',
        owner: action.owner || '',
        dueDate: action.dueDate || '',
        status: action.status || 'open',
        verifiedBy: action.verifiedBy || '',
        verificationNotes: action.verificationNotes || ''
      }
    }))
    setCapaOpenId(current => current === record.id ? '' : record.id)
  }

  async function saveCorrectiveAction(record) {
    const draft = capaDrafts[record.id] || {}
    if (!draft.description?.trim()) return notify('اكتب وصف الإجراء التصحيحي أو الاحتواء المنفذ.', 'error')
    if (draft.status === 'closed' && (!draft.verifiedBy?.trim() || !draft.verificationNotes?.trim())) {
      return notify('لإغلاق الإجراء، أدخل اسم المتحقق وملاحظة توضح نتيجة التحقق.', 'error')
    }
    const previousAction = record.correctiveAction || {}
    const savedAt = new Date().toISOString()
    const history = [...(previousAction.history || []), {
      status: draft.status,
      changedAt: savedAt,
      changedBy: String(currentUser || inspector || 'مستخدم النظام'),
      note: draft.status === 'closed' ? draft.verificationNotes.trim() : draft.description.trim()
    }]
    const correctiveAction = {
      ...previousAction,
      description: draft.description.trim(),
      owner: draft.owner.trim(),
      dueDate: draft.dueDate || '',
      status: draft.status,
      verifiedBy: draft.status === 'closed' ? draft.verifiedBy.trim() : '',
      verificationNotes: draft.status === 'closed' ? draft.verificationNotes.trim() : '',
      updatedAt: savedAt,
      updatedBy: String(currentUser || inspector || 'مستخدم النظام'),
      history
    }
    const result = await update(previous => ({
      ...previous,
      qualityRecords: (previous.qualityRecords || []).map(item => item.id === record.id ? { ...item, correctiveAction } : item)
    }), {
      action: 'quality_capa_update', entity: 'quality_corrective_action', entityId: record.id,
      reason: `تحديث الإجراء التصحيحي لسجل الجودة ${record.id}`
    })
    if (result?.success) {
      notify('تم حفظ متابعة الإجراء التصحيحي.')
      setCapaOpenId('')
    }
  }

  function exportCsv() {
    if (!records.length) return notify('لا توجد سجلات لتصديرها.', 'error')
    const dataKeys = [...new Set(records.flatMap(record => Object.keys(record.valueDisplay || {})))]
    const labels = Object.fromEntries(records.flatMap(record => Object.entries(record.fieldLabels || {})))
    const headers = ['النموذج', 'كود التقرير', 'الفترة', 'التاريخ', 'الوردية', 'مسؤول الفحص', 'الحالة', ...dataKeys.map(key => labels[key] || key), 'تفاصيل جدول التقرير', 'الملاحظات', 'مصدر TQF', 'معرف السجل الأصلي', 'بيانات TQF الأصلية', 'حالة الإجراء التصحيحي', 'وصف الإجراء', 'مسؤول التنفيذ', 'تاريخ الاستحقاق', 'المتحقق', 'ملاحظة التحقق']
    const lines = [headers, ...records.map(record => [
      record.formName, record.reportCode || '', record.reportPeriod || '', record.recordDate, record.shift, record.inspector, record.statusLabel || record.status,
      ...dataKeys.map(key => record.valueDisplay?.[key] ?? record.legacyData?.[key] ?? ''), record.reportSnapshot ? JSON.stringify(record.reportSnapshot) : '', record.notes,
      record.legacySource?.store || '', record.legacySource?.recordId || '', record.legacyData ? JSON.stringify(record.legacyData) : '',
      ACTION_STATUS_LABELS[record.correctiveAction?.status] || '', record.correctiveAction?.description || '', record.correctiveAction?.owner || '',
      record.correctiveAction?.dueDate || '', record.correctiveAction?.verifiedBy || '', record.correctiveAction?.verificationNotes || ''
    ])].map(row => row.map(csvCell).join(',')).join('\r\n')
    const blob = new Blob(['\uFEFF', lines], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `quality-records-${todayISO()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  async function saveRecord(event) {
    event.preventDefault()
    if (!recordDate || !inspector.trim()) return notify('أدخل تاريخ الفحص واسم مسؤول الفحص.', 'error')
    for (const field of form.fields) {
      if (field.required && !String(values[field.key] ?? '').trim()) return notify(`أكمل الحقل المطلوب: ${field.label}.`, 'error')
      if (field.type === 'number' && values[field.key] !== undefined && values[field.key] !== '' && !Number.isFinite(Number(values[field.key]))) return notify(`القيمة في حقل ${field.label} غير صالحة.`, 'error')
    }

    const selectedLinks = {}
    const savedValues = {}
    const valueDisplay = {}
    const fieldLabels = {}
    for (const field of form.fields) {
      const raw = values[field.key]
      if (raw === undefined || raw === '') continue
      fieldLabels[field.key] = field.label
      if (field.type === 'link') {
        const item = (db[field.collection] || []).find(candidate => candidate.id === raw)
        if (!item) return notify(`تعذر العثور على ${field.label} المختار. حدّث الشاشة ثم حاول مجددًا.`, 'error')
        const link = { id: item.id, label: field.getLabel(item) }
        selectedLinks[field.key] = item
        savedValues[field.key] = item.id
        valueDisplay[field.key] = link.label
        selectedLinks[`snapshot:${field.key}`] = link
      } else {
        savedValues[field.key] = field.type === 'number' ? Number(raw) : raw
        const option = field.options?.find(item => item.value === raw)
        valueDisplay[field.key] = option?.label || raw
      }
    }

    const outcome = getOutcome(form, savedValues, selectedLinks, db)
    const record = {
      id: makeId('qcr'),
      formId: form.id,
      formName: form.name,
      category: form.category,
      recordDate,
      shift: shift.trim(),
      inspector: inspector.trim(),
      status: outcome,
      statusLabel: STATUS_LABELS[outcome] || outcome,
      values: savedValues,
      valueDisplay,
      fieldLabels,
      links: Object.fromEntries(Object.entries(selectedLinks).filter(([key]) => key.startsWith('snapshot:')).map(([key, link]) => [key.slice('snapshot:'.length), link])),
      notes: notes.trim(),
      createdAt: new Date().toISOString()
    }

    setSaving(true)
    try {
      const result = await update(previous => ({ ...previous, qualityRecords: [record, ...(previous.qualityRecords || [])] }), {
        action: 'quality_record_create', entity: 'quality_record', entityId: record.id,
        reason: `تسجيل نموذج جودة: ${form.name}`
      })
      if (!result?.success) return
      notify(`تم حفظ سجل «${form.name}».`)
      clearForm()
    } finally {
      setSaving(false)
    }
  }

  const activeRecords = db.qualityRecords || []
  const legacyForms = [...new Map(activeRecords.filter(record => String(record.formId || '').startsWith('legacy-tqf-')).map(record => [record.formId, { id: record.formId, name: record.formName }])).values()]
  const todayCount = activeRecords.filter(record => record.recordDate === todayISO()).length
  const attentionCount = activeRecords.filter(record => record.correctiveAction
    ? record.correctiveAction.status !== 'closed'
    : ['correction', 'out_of_range', 'failed', 'on_hold', 'no_limits', 'legacy_imported'].includes(record.status)).length

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="quality-record-metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        <div className="panel" style={{ padding: 14 }}><small>إجمالي السجلات</small><strong style={{ display: 'block', fontSize: 22 }}>{activeRecords.length}</strong></div>
        <div className="panel" style={{ padding: 14 }}><small>سجلات اليوم</small><strong style={{ display: 'block', fontSize: 22 }}>{todayCount}</strong></div>
        <div className="panel" style={{ padding: 14 }}><small>تحتاج متابعة</small><strong style={{ display: 'block', fontSize: 22, color: attentionCount ? '#b45309' : '#15803d' }}>{attentionCount}</strong></div>
      </div>

      <Panel>
        <SectionTitle title={entryMode === 'factory' ? 'تقارير الجودة بالمصنع' : 'تسجيل فحص جودة'} subtitle={entryMode === 'factory' ? 'اختر أحد نماذج المصنع المصورة، وسجّل البيانات في جدول قابل للحفظ والطباعة.' : 'تُحفظ النماذج في سجل الجودة المركزي وتبقى مرتبطة بالبيانات المسجلة في النظام.'} />
        <div className="quality-entry-mode quality-no-print" role="tablist" aria-label="طريقة تسجيل الجودة">
          <button type="button" role="tab" aria-selected={entryMode === 'factory'} className={entryMode === 'factory' ? 'active' : ''} onClick={() => setEntryMode('factory')}>نماذج تقارير المصنع</button>
          <button type="button" role="tab" aria-selected={entryMode === 'quick'} className={entryMode === 'quick' ? 'active' : ''} onClick={() => setEntryMode('quick')}>نماذج الفحص السريع</button>
        </div>
        {entryMode === 'factory' ? <QualityReportTemplates db={db} update={update} notify={notify} currentUser={currentUser} /> : <form onSubmit={saveRecord}>
          <div className="quality-record-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <Field label="نموذج الفحص" required>
              <Select value={formId} onChange={event => { setFormId(event.target.value); setValues({}) }}>
                {FORM_DEFS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="تاريخ الفحص" required><Input type="date" value={recordDate} onChange={event => setRecordDate(event.target.value)} required /></Field>
            <Field label="الوردية"><Select value={shift} onChange={event => setShift(event.target.value)}><option value="">اختر الوردية (اختياري)</option><option>الأولى</option><option>الثانية</option><option>الثالثة</option></Select></Field>
            <Field label="مسؤول الفحص" required><Input value={inspector} onChange={event => setInspector(event.target.value)} required placeholder="اسم الفاحص" /></Field>
            {form.fields.map(field => {
              const value = values[field.key] ?? ''
              if (field.type === 'link') {
                const options = linkOptions(db, field)
                return <Field key={field.key} label={field.label} required={field.required}>
                  <Select value={value} onChange={event => setFieldValue(field.key, event.target.value)} required={field.required}>
                    <option value="">اختر {field.label}</option>
                    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </Select>
                  {!options.length && <span className="field-hint">لا توجد سجلات نشطة لهذا الاختيار. أضفها من البيانات الأساسية أولاً.</span>}
                </Field>
              }
              if (field.type === 'select') return <Field key={field.key} label={field.label} required={field.required}>
                <Select value={value} onChange={event => setFieldValue(field.key, event.target.value)} required={field.required}>
                  <option value="">اختر</option>{field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              </Field>
              if (field.type === 'textarea') return <Field key={field.key} label={field.label} required={field.required}>
                <TextArea rows="2" value={value} onChange={event => setFieldValue(field.key, event.target.value)} required={field.required} />
              </Field>
              return <Field key={field.key} label={field.label} required={field.required}>
                <Input type={['number', 'date'].includes(field.type) ? field.type : 'text'} step={field.type === 'number' ? 'any' : undefined} value={value} onChange={event => setFieldValue(field.key, event.target.value)} required={field.required} />
              </Field>
            })}
          </div>
          <Field label="ملاحظات أو إجراء تصحيحي">
            <TextArea rows="3" value={notes} onChange={event => setNotes(event.target.value)} placeholder="دوّن الملاحظات، الإجراء المتخذ، أو الشخص المسؤول عن المتابعة..." />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-start', gap: 8, marginTop: 12 }}>
            <Button type="submit" disabled={saving}>{saving ? 'جارٍ الحفظ...' : 'حفظ سجل الفحص'}</Button>
            <Button type="button" variant="light" onClick={clearForm} disabled={saving}>مسح الحقول</Button>
          </div>
          {form.id === 'storage-temperature' && <p className="field-hint" style={{ marginTop: 10 }}>تُقارن القراءة بحدود الحرارة الموجودة في إعدادات موقع التخزين. إذا لم تُسجل حدود، سيظهر السجل بوضوح على أنه دون حدود معتمدة.</p>}
        </form>}
      </Panel>

      <Panel className="quality-no-print">
        <SectionTitle title="استيراد أرشيف الجودة من TQF" subtitle="اقرأ نسخة JSON من TQF لمعاينة السجلات وترحيلها إلى الأرشيف. لا تُحوّل النتائج القديمة تلقائيًا إلى مطابق أو غير مطابق." />
        <Field label="ملف تصدير JSON من TQF">
          <Input type="file" accept=".json,application/json" onChange={readImportFile} />
        </Field>
        {importPlan && <div className="panel quality-import-preview" style={{ marginTop: 12, padding: 14 }}>
          <strong>ملخص الاستيراد</strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, margin: '8px 0' }}>
            <span>السجلات الموجودة في الملف: {importPlan.totalAvailable}</span>
            <span>الجديدة المتبقية: {importPlan.records.length}</span>
            <span>تم تجاوز المكرر: {importPlan.totalDuplicate}</span>
            {importedSoFar > 0 && <span>تم استيراده في هذه العملية: {importedSoFar}</span>}
          </div>
          <div style={{ display: 'grid', gap: 4, marginBottom: 12 }}>
            {Object.entries(importPlan.counts).map(([storeName, counts]) => <small key={storeName}>{storeName}: {counts.new} جديد / {counts.duplicate} مكرر</small>)}
          </div>
          <p className="field-hint">ستُحفظ السجلات القديمة بعلامة «يحتاج مراجعة» مع الاحتفاظ ببياناتها الأصلية. إذا تجاوز الملف 400 سجل جديد، استورد الدفعات المتتابعة من هذا الملخص.</p>
          <Button type="button" onClick={importNextBatch} disabled={importBusy}>{importBusy ? 'جارٍ الاستيراد...' : importedSoFar ? 'استيراد الدفعة التالية' : 'بدء الاستيراد'}</Button>
          <Button type="button" variant="light" onClick={() => { setImportPlan(null); setImportedSoFar(0) }} disabled={importBusy} style={{ marginRight: 8 }}>إلغاء المعاينة</Button>
        </div>}
      </Panel>

      <Panel className="quality-record-printable">
        <SectionTitle title="أرشيف نماذج الجودة" subtitle={`${records.length} سجل`} />
        <div className="quality-no-print" style={{ display: 'flex', justifyContent: 'flex-start', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <Button type="button" variant="light" onClick={exportCsv}>تصدير CSV</Button>
          <Button type="button" variant="light" onClick={() => window.print()}>طباعة الأرشيف</Button>
        </div>
        <div className="quality-record-filter quality-no-print" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
          <Select value={filterForm} onChange={event => setFilterForm(event.target.value)}><option value="all">كل النماذج</option>{ALL_QUALITY_FORMS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}{legacyForms.map(item => <option key={item.id} value={item.id}>{item.name} · TQF</option>)}</Select>
          <SearchBox value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث بالنموذج أو التاريخ أو المسؤول أو الملاحظات..." />
          <Field label="من تاريخ"><Input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></Field>
          <Field label="إلى تاريخ"><Input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></Field>
        </div>
        {records.length ? <div style={{ display: 'grid', gap: 10 }}>
          {records.map(record => (
            <article key={record.id} className="panel quality-record-card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div><strong>{record.formName}</strong><div style={{ color: '#64748b', fontSize: 13, marginTop: 4 }}>{record.recordDate}{record.dateEstimated ? ' · التاريخ تقديري' : ''}{record.shift ? ` · الوردية ${record.shift}` : ''} · مسؤول الفحص: {record.inspector}</div></div>
                <Badge status={record.status === 'passed' ? 'available' : ['correction', 'out_of_range', 'failed'].includes(record.status) ? 'rejected' : 'pending_qc'}>{record.statusLabel || STATUS_LABELS[record.status] || 'مسجل'}</Badge>
              </div>
              {Object.keys(record.valueDisplay || {}).length > 0 && <div className="quality-record-values" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8, marginTop: 12 }}>
                {Object.entries(record.valueDisplay).map(([key, value]) => <div key={key} style={{ background: '#f8fafc', borderRadius: 8, padding: '8px 10px' }}><small style={{ display: 'block', color: '#64748b' }}>{record.fieldLabels?.[key] || key}</small><b>{String(value)}</b></div>)}
              </div>}
              {record.notes && <p style={{ margin: '10px 0 0', whiteSpace: 'pre-wrap' }}><b>ملاحظات: </b>{record.notes}</p>}
              {record.legacySource && <p style={{ margin: '8px 0 0', color: '#64748b', fontSize: 12 }}>مصدر السجل: {record.legacySource.store} · المعرف الأصلي: {record.legacySource.recordId}</p>}
              {record.legacyData && <details className="quality-legacy-details" style={{ marginTop: 10 }}><summary>عرض بيانات TQF الأصلية</summary><pre dir="ltr" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 360, overflow: 'auto', padding: 10, background: '#f8fafc', borderRadius: 8 }}>{JSON.stringify(record.legacyData, null, 2)}</pre></details>}
              {record.reportSnapshot && <details className="quality-report-archive-details" style={{ marginTop: 10 }}>
                <summary>عرض جدول التقرير {record.reportCode ? `· ${record.reportCode}` : ''}</summary>
                <div className="quality-report-archive-table-wrap">
                  <table className="quality-report-archive-table">
                    <thead><tr><th>البند</th>{(record.reportSnapshot.columns || []).map(column => <th key={column.key}>{column.label}</th>)}</tr></thead>
                    <tbody>{(record.reportSnapshot.rows || []).map((row, rowIndex) => <tr key={row.id || rowIndex}>
                      <th>{row.label || rowIndex + 1}</th>
                      {(record.reportSnapshot.columns || []).map(column => <td key={column.key}>{String(displayReportCell(row.cells?.[column.key], column))}</td>)}
                    </tr>)}</tbody>
                  </table>
                </div>
                {record.reportSnapshot.period && <small>الفترة: {record.reportSnapshot.period}</small>}
              </details>}
              {(record.status !== 'passed' || record.correctiveAction) && <div className="quality-no-print" style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Button type="button" variant="light" onClick={() => openCorrectiveAction(record)}>{capaOpenId === record.id ? 'إغلاق نموذج المتابعة' : record.correctiveAction ? 'تحديث الإجراء التصحيحي' : 'بدء متابعة الإجراء التصحيحي'}</Button>
                  {record.correctiveAction && <Badge status={record.correctiveAction.status === 'closed' ? 'completed' : 'pending_qc'}>{ACTION_STATUS_LABELS[record.correctiveAction.status] || 'متابعة مفتوحة'}</Badge>}
                </div>
                {record.correctiveAction && <div style={{ marginTop: 8, fontSize: 13 }}>
                  <div><b>الإجراء:</b> {record.correctiveAction.description}{record.correctiveAction.owner ? ` · المسؤول: ${record.correctiveAction.owner}` : ''}{record.correctiveAction.dueDate ? ` · الاستحقاق: ${record.correctiveAction.dueDate}` : ''}</div>
                  {record.correctiveAction.status === 'closed' && <div style={{ marginTop: 4 }}><b>التحقق:</b> {record.correctiveAction.verifiedBy} · {record.correctiveAction.verificationNotes}</div>}
                  {record.correctiveAction.history?.length > 0 && <details style={{ marginTop: 5 }}><summary>سجل المتابعة ({record.correctiveAction.history.length})</summary>{record.correctiveAction.history.map((item, index) => <div key={`${item.changedAt}-${index}`} style={{ marginTop: 4 }}>{item.changedAt} · {item.changedBy} · {ACTION_STATUS_LABELS[item.status] || item.status} · {item.note}</div>)}</details>}
                </div>}
                {capaOpenId === record.id && <div className="quality-capa-form" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 12, padding: 12, background: '#f8fafc', borderRadius: 8 }}>
                  <Field label="وصف الإجراء أو الاحتواء" required><TextArea rows="2" value={capaDrafts[record.id]?.description || ''} onChange={event => setCapaDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], description: event.target.value } }))} /></Field>
                  <Field label="مسؤول التنفيذ"><Input value={capaDrafts[record.id]?.owner || ''} onChange={event => setCapaDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], owner: event.target.value } }))} /></Field>
                  <Field label="تاريخ الاستحقاق"><Input type="date" value={capaDrafts[record.id]?.dueDate || ''} onChange={event => setCapaDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], dueDate: event.target.value } }))} /></Field>
                  <Field label="حالة الإجراء"><Select value={capaDrafts[record.id]?.status || 'open'} onChange={event => setCapaDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], status: event.target.value } }))}><option value="open">مفتوح</option><option value="in_progress">قيد التنفيذ</option><option value="closed">مغلق بعد التحقق</option></Select></Field>
                  {capaDrafts[record.id]?.status === 'closed' && <>
                    <Field label="اسم المتحقق" required><Input value={capaDrafts[record.id]?.verifiedBy || ''} onChange={event => setCapaDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], verifiedBy: event.target.value } }))} /></Field>
                    <Field label="نتيجة التحقق" required><TextArea rows="2" value={capaDrafts[record.id]?.verificationNotes || ''} onChange={event => setCapaDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], verificationNotes: event.target.value } }))} /></Field>
                  </>}
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}><Button type="button" onClick={() => saveCorrectiveAction(record)}>حفظ المتابعة</Button><Button type="button" variant="light" onClick={() => setCapaOpenId('')}>إلغاء</Button></div>
                </div>}
              </div>}
            </article>
          ))}
        </div> : <EmptyState title="لا توجد سجلات مطابقة" description="سجّل فحصًا جديدًا أو غيّر كلمات البحث والتصفية." icon="▤" />}
      </Panel>
    </div>
  )
}

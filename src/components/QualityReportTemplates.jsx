import React, { useMemo, useState } from 'react'
import { Button, Field, Input, SearchBox, Select, TextArea } from '../components.jsx'
import { makeId, todayISO } from '../lib.js'
import { QUALITY_REPORT_CATEGORIES, QUALITY_REPORT_TEMPLATES } from '../qualityReportCatalog.js'

const SHIFT_OPTIONS = [
  { value: '', label: 'اختر الوردية (اختياري)' },
  { value: 'الأولى (A)', label: 'الأولى (A)' },
  { value: 'الثانية (B)', label: 'الثانية (B)' },
  { value: 'الثالثة', label: 'الثالثة' }
]

function defaultFieldValues(template) {
  return Object.fromEntries((template.fields || []).map(field => [field.key, field.defaultValue ?? '']))
}

function createRows(template) {
  const sourceRows = template.table?.rows || []
  if (sourceRows.length) return sourceRows.map(row => ({ ...row, cells: { ...(row.cells || {}) } }))
  const rowCount = template.table?.initialRows || 1
  return Array.from({ length: rowCount }, (_, index) => ({ id: makeId('qrow'), label: String(index + 1), cells: {} }))
}

function monthLength(value) {
  if (!/^\d{4}-\d{2}$/.test(value || '')) return 31
  const [year, month] = value.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}

function periodInitial(template) {
  const today = todayISO()
  if (template.period === 'month') return today.slice(0, 7)
  if (template.period === 'year') return today.slice(0, 4)
  if (template.period === 'week') return today
  return ''
}

function displayCell(value, column) {
  if (value === 'pass') return 'مطابق / سليم'
  if (value === 'fail') return 'غير مطابق / يحتاج إجراء'
  if (value === 'na') return 'لا ينطبق'
  if (value === 'yes') return 'نعم'
  if (value === 'no') return 'لا'
  const option = column?.options?.find(item => item.value === value)
  return option?.label || value || '—'
}

function fieldControl(field, value, onChange) {
  if (field.type === 'select') {
    return <Select value={value ?? ''} onChange={event => onChange(event.target.value)} required={field.required}>
      <option value="">اختر</option>
      {(field.options || []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  }
  if (field.type === 'textarea') return <TextArea rows="2" value={value ?? ''} onChange={event => onChange(event.target.value)} required={field.required} />
  return <Input type={['number', 'date', 'month', 'time'].includes(field.type) ? field.type : 'text'} step={field.type === 'number' ? 'any' : undefined} value={value ?? ''} onChange={event => onChange(event.target.value)} required={field.required} />
}

function cellControl(column, value, onChange) {
  if (column.type === 'select') {
    return <select className="quality-report-cell-control" value={value ?? ''} onChange={event => onChange(event.target.value)} aria-label={column.label}>
      {(column.options || []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  }
  if (column.type === 'checkbox') {
    return <input type="checkbox" checked={value === true || value === 'yes'} onChange={event => onChange(event.target.checked ? 'yes' : '')} aria-label={column.label} />
  }
  const type = ['number', 'date', 'time'].includes(column.type) ? column.type : 'text'
  return <input className="quality-report-cell-control" type={type} step={type === 'number' ? 'any' : undefined} value={value ?? ''} onChange={event => onChange(event.target.value)} aria-label={column.label} />
}

function statusForRows(rows) {
  const containsFailure = (value) => {
    if (value === 'fail' || value === 'غير مطابق' || value === 'مرفوض') return true
    if (Array.isArray(value)) return value.some(containsFailure)
    if (value && typeof value === 'object') return Object.values(value).some(containsFailure)
    return false
  }
  return containsFailure(rows) ? 'correction' : 'passed'
}

export default function QualityReportTemplates({ db, update, notify, currentUser }) {
  const [category, setCategory] = useState(QUALITY_REPORT_CATEGORIES[0]?.id || 'all')
  const [search, setSearch] = useState('')
  const [templateId, setTemplateId] = useState(QUALITY_REPORT_TEMPLATES[0]?.id || '')
  const [recordDate, setRecordDate] = useState(todayISO())
  const [periodValue, setPeriodValue] = useState(() => periodInitial(QUALITY_REPORT_TEMPLATES[0] || {}))
  const [shift, setShift] = useState('')
  const [inspector, setInspector] = useState(currentUser || '')
  const [headerValues, setHeaderValues] = useState(() => defaultFieldValues(QUALITY_REPORT_TEMPLATES[0] || {}))
  const [rows, setRows] = useState(() => createRows(QUALITY_REPORT_TEMPLATES[0] || {}))
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  const template = QUALITY_REPORT_TEMPLATES.find(item => item.id === templateId) || QUALITY_REPORT_TEMPLATES[0]
  const visibleTemplates = useMemo(() => {
    const query = search.trim().toLowerCase()
    return QUALITY_REPORT_TEMPLATES.filter(item => (category === 'all' || item.category === category) &&
      (!query || `${item.code} ${item.name} ${item.category}`.toLowerCase().includes(query)))
  }, [category, search])

  function selectTemplate(nextId) {
    const next = QUALITY_REPORT_TEMPLATES.find(item => item.id === nextId)
    if (!next) return
    setTemplateId(next.id)
    setHeaderValues(defaultFieldValues(next))
    setPeriodValue(periodInitial(next))
    setRows(createRows(next))
    setNotes('')
  }

  function changeCategory(nextCategory) {
    setCategory(nextCategory)
    setSearch('')
    const next = QUALITY_REPORT_TEMPLATES.find(item => nextCategory === 'all' || item.category === nextCategory)
    if (next && next.id !== templateId) selectTemplate(next.id)
  }

  function clearForm() {
    setRecordDate(todayISO())
    setPeriodValue(periodInitial(template))
    setShift('')
    setInspector(currentUser || '')
    setHeaderValues(defaultFieldValues(template))
    setRows(createRows(template))
    setNotes('')
  }

  function setCellValue(rowId, key, value) {
    setRows(previous => previous.map(row => row.id === rowId ? { ...row, cells: { ...row.cells, [key]: value } } : row))
  }

  function addRow() {
    setRows(previous => [...previous, { id: makeId('qrow'), label: String(previous.length + 1), cells: {} }])
  }

  const periodRowsLimit = template?.table?.dynamicMonthRows && template.period === 'month' ? monthLength(periodValue) : undefined
  const periodColumnsLimit = template?.table?.dynamicMonthColumns && template.period === 'month' ? monthLength(periodValue) : undefined
  const visibleRows = periodRowsLimit ? rows.slice(0, periodRowsLimit) : rows
  const visibleColumns = periodColumnsLimit ? template.table.columns.slice(0, periodColumnsLimit) : template?.table?.columns || []
  const customFields = (template?.fields || []).filter(field => !['qualityEngineer', 'qualityManager'].includes(field.key))

  async function saveReport(event) {
    event.preventDefault()
    if (!template) return
    if (!recordDate || !inspector.trim()) return notify('أدخل تاريخ التسجيل واسم مسؤول الفحص.', 'error')
    if (template.period && !periodValue) return notify('حدد فترة التقرير أولاً.', 'error')
    for (const field of template.fields || []) {
      const value = headerValues[field.key]
      if (field.required && !String(value ?? '').trim()) return notify(`أكمل الحقل المطلوب: ${field.label}.`, 'error')
      if (field.type === 'number' && value !== undefined && value !== '' && !Number.isFinite(Number(value))) return notify(`القيمة في حقل ${field.label} غير صالحة.`, 'error')
    }

    const currentRows = visibleRows.map((row, index) => ({ ...row, label: row.label || String(index + 1), cells: { ...(row.cells || {}) } }))
    if (!currentRows.length || !currentRows.some(row => Object.values(row.cells || {}).some(value => value !== '' && value !== undefined && value !== null))) {
      return notify('أدخل قراءة أو نتيجة واحدة على الأقل في جدول التقرير.', 'error')
    }

    const fieldLabels = Object.fromEntries((template.fields || []).map(field => [field.key, field.label]))
    const valueDisplay = Object.fromEntries((template.fields || []).filter(field => headerValues[field.key] !== undefined && headerValues[field.key] !== '').map(field => {
      const value = headerValues[field.key]
      const option = field.options?.find(item => item.value === value)
      return [field.key, option?.label || value]
    }))
    const snapshot = {
      code: template.code,
      caption: template.table.caption,
      period: periodValue,
      periodType: template.period || 'date',
      shift,
      inspector: inspector.trim(),
      headerValues: { ...headerValues },
      columns: visibleColumns.map(column => ({ key: column.key, label: column.label, type: column.type, options: column.options })),
      rows: currentRows,
      notes: notes.trim(),
      qualityEngineer: headerValues.qualityEngineer || '',
      qualityManager: headerValues.qualityManager || ''
    }
    const values = {
      ...headerValues,
      reportPeriod: periodValue,
      rows: currentRows
    }
    const outcome = statusForRows(currentRows)
    const record = {
      id: makeId('qcr'),
      formId: template.id,
      formName: template.name,
      category: template.category,
      reportCode: template.code,
      reportPeriod: periodValue,
      reportSnapshot: snapshot,
      recordDate,
      shift,
      inspector: inspector.trim(),
      status: outcome,
      statusLabel: outcome === 'passed' ? 'مسجل' : 'يتطلب إجراءً تصحيحيًا',
      values,
      valueDisplay: { ...valueDisplay, reportRows: `${currentRows.length} بند`, reportCode: template.code },
      fieldLabels,
      notes: notes.trim(),
      createdAt: new Date().toISOString()
    }

    setSaving(true)
    try {
      const result = await update(previous => ({ ...previous, qualityRecords: [record, ...(previous.qualityRecords || [])] }), {
        action: 'quality_record_create', entity: 'quality_record', entityId: record.id,
        reason: `تسجيل تقرير جودة ${template.code}: ${template.name}`
      })
      if (!result?.success) return
      notify(`تم حفظ تقرير «${template.name}».`)
      clearForm()
    } finally {
      setSaving(false)
    }
  }

  const periodLabel = template.period === 'month' ? 'شهر التقرير' : template.period === 'week' ? 'بداية الأسبوع' : template.period === 'year' ? 'سنة التقرير' : ''
  const periodInputType = template.period === 'month' ? 'month' : template.period === 'year' ? 'number' : 'date'

  return (
    <div className="quality-report-workspace">
      <section className="quality-report-library quality-no-print">
        <div className="quality-report-library-heading">
          <div><strong>قوالب تقارير الجودة بالمصنع</strong><small>{QUALITY_REPORT_TEMPLATES.length} نموذجًا من صور سجلات المصنع</small></div>
          <SearchBox value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث باسم التقرير أو كوده..." />
        </div>
        <div className="quality-report-category-list" aria-label="مجموعات التقارير">
          <button type="button" className={category === 'all' ? 'active' : ''} onClick={() => changeCategory('all')}>الكل</button>
          {QUALITY_REPORT_CATEGORIES.map(item => <button type="button" key={item.id} className={category === item.id ? 'active' : ''} onClick={() => changeCategory(item.id)}>{item.label}</button>)}
        </div>
        <div className="quality-report-template-grid">
          {visibleTemplates.map(item => <button type="button" key={item.id} className={`quality-report-template-option ${item.id === templateId ? 'selected' : ''}`} onClick={() => selectTemplate(item.id)}>
            <span>{item.name}</span><small>{item.code}</small>
          </button>)}
          {!visibleTemplates.length && <div className="quality-report-template-empty">لا توجد تقارير تطابق البحث.</div>}
        </div>
      </section>

      <div className="quality-report-form-actions quality-no-print">
        <Button type="button" variant="light" onClick={() => window.print()}>طباعة النموذج</Button>
        <Button type="button" variant="light" onClick={clearForm} disabled={saving}>نموذج جديد</Button>
      </div>

      <form onSubmit={saveReport} className="quality-report-paper">
        <header className="quality-report-paper-header">
          <div className="quality-report-brand">مصنع البكر للصناعات الغذائية <small>إدارة الجودة وسلامة الغذاء</small></div>
          <div className="quality-report-paper-title"><h2>{template.table.caption}</h2><span>{template.code}</span></div>
          <div className="quality-report-top-fields">
            <Field label="تاريخ التسجيل" required><Input type="date" value={recordDate} onChange={event => setRecordDate(event.target.value)} required /></Field>
            <Field label="الوردية"><Select value={shift} onChange={event => setShift(event.target.value)}><option value="">اختر الوردية</option>{SHIFT_OPTIONS.slice(1).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select></Field>
            {template.period && <Field label={periodLabel} required><Input type={periodInputType} value={periodValue} onChange={event => setPeriodValue(event.target.value)} required /></Field>}
            <Field label="مسؤول الفحص" required><Input value={inspector} onChange={event => setInspector(event.target.value)} required placeholder="اسم مسؤول الفحص" /></Field>
          </div>
          {customFields.length > 0 && <div className="quality-report-extra-fields">
            {customFields.map(field => <Field key={field.key} label={field.label} required={field.required}>{fieldControl(field, headerValues[field.key], value => setHeaderValues(previous => ({ ...previous, [field.key]: value })))}</Field>)}
          </div>}
        </header>

        <div className="quality-report-table-heading">
          <strong>{template.table.caption}</strong>
          <span>{template.category}</span>
        </div>
        <div className="quality-report-table-scroll">
          <table className="quality-report-entry-table">
            <thead><tr>
              <th className="quality-report-row-label">{template.table.rowLabel || 'م'}</th>
              {visibleColumns.map(column => <th key={column.key}>{column.label}</th>)}
              {template.table.allowAddRows && <th className="quality-report-row-action quality-no-print">إجراء</th>}
            </tr></thead>
            <tbody>
              {visibleRows.map((row, index) => <tr key={row.id}>
                <th className="quality-report-row-label">{row.label || index + 1}</th>
                {visibleColumns.map(column => <td key={column.key}>{cellControl(column, row.cells?.[column.key], value => setCellValue(row.id, column.key, value))}</td>)}
                {template.table.allowAddRows && <td className="quality-report-row-action quality-no-print"><button type="button" onClick={() => setRows(previous => previous.filter(item => item.id !== row.id))} aria-label="حذف الصف">×</button></td>}
              </tr>)}
            </tbody>
          </table>
        </div>
        {template.table.allowAddRows && <div className="quality-report-row-actions quality-no-print"><Button type="button" variant="light" onClick={addRow}>إضافة بند</Button></div>}

        {template.table.notices?.length > 0 && <div className="quality-report-notices"><b>ملاحظات وتعليمات النموذج</b><ul>{template.table.notices.map((notice, index) => <li key={index}>{notice}</li>)}</ul></div>}
        <Field label={template.table.notesLabel || 'ملاحظات / إجراء تصحيحي'}><TextArea rows="3" value={notes} onChange={event => setNotes(event.target.value)} /></Field>
        <footer className="quality-report-signatures">
          <Field label="مهندس الجودة"><Input value={headerValues.qualityEngineer || ''} onChange={event => setHeaderValues(previous => ({ ...previous, qualityEngineer: event.target.value }))} /></Field>
          <Field label="مدير الجودة"><Input value={headerValues.qualityManager || ''} onChange={event => setHeaderValues(previous => ({ ...previous, qualityManager: event.target.value }))} /></Field>
        </footer>
        <div className="quality-report-paper-actions quality-no-print">
          <Button type="submit" disabled={saving}>{saving ? 'جارٍ الحفظ...' : 'حفظ تقرير الجودة'}</Button>
          <Button type="button" variant="light" onClick={() => window.print()}>طباعة</Button>
        </div>
      </form>
    </div>
  )
}

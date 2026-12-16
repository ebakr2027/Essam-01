import React, { useState } from 'react'

export function Panel({ children, className = '' }) {
  return <section className={'panel ' + className}>{children}</section>
}

export function PageHeading({ eyebrow, title, description, actions }) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  )
}

export function Metric({ label, value, unit, hint, tone = 'default', icon }) {
  return (
    <div className={'metric metric-' + tone}>
      <div className="metric-top">
        <span className="metric-icon">{icon || '•'}</span>
        <span className="metric-label">{label}</span>
      </div>
      <div className="metric-value">{value}<small>{unit}</small></div>
      {hint && <div className="metric-hint">{hint}</div>}
    </div>
  )
}

export function Field({ label, required, hint, children, className = '' }) {
  return (
    <label className={'field ' + className}>
      <span className="field-label">{label}{required && <b className="required-mark"> *</b>}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function Input(props) {
  return <input {...props} className={'control ' + (props.className || '')} />
}

export function Select(props) {
  return <select {...props} className={'control ' + (props.className || '')} />
}

export function TextArea(props) {
  return <textarea {...props} className={'control textarea ' + (props.className || '')} />
}

export function Button({ children, variant = 'primary', className = '', ...props }) {
  return <button {...props} className={'button button-' + variant + ' ' + className}>{children}</button>
}

const badgeNames = {
  available: ['متاح', 'success'],
  pending_qc: ['تحت الفحص', 'warning'],
  rejected: ['مرفوض', 'danger'],
  blocked: ['محجوز', 'muted'],
  expired: ['منتهي الصلاحية', 'danger'],
  consumed: ['مستهلك', 'muted'],
  depleted: ['نفد', 'muted'],
  expiring: ['قريب الانتهاء', 'warning'],
  completed: ['مكتمل', 'success'],
  draft: ['مسودة', 'muted'],
  active: ['قيد التنفيذ', 'warning'],
  cancelled: ['ملغي', 'danger'],
  quarantine: ['مرتجع بالحجر', 'warning'],
  restocked: ['معاد للمخزون', 'success'],
  returned_to_supplier: ['مرتجع للمورد', 'danger'],
  disposed: ['معدم / هالك', 'danger'],
  in_progress: ['قيد التشغيل', 'warning'],
  skipped: ['تم التجاوز', 'muted']
}

export function Badge({ status, children }) {
  const [label, tone] = badgeNames[status] || [children || status || '—', 'muted']
  return <span className={'badge badge-' + tone}>{children || label}</span>
}

export function EmptyState({ title, description, action, icon }) {
  return (
    <div className="empty-state">
      <div className="empty-mark">{icon || '◇'}</div>
      <strong>{title}</strong>
      {description && <span>{description}</span>}
      {action && <div style={{ marginTop: '12px' }}>{action}</div>}
    </div>
  )
}

export function SectionTitle({ title, subtitle, action }) {
  return (
    <div className="section-title">
      <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      {action}
    </div>
  )
}

export function SearchBox({ value, onChange, placeholder = 'ابحث...' }) {
  return (
    <div className="search-box">
      <span>⌕</span>
      <input value={value} onChange={onChange} placeholder={placeholder} />
    </div>
  )
}

export const WORKFLOW_STAGES = [
  { id: 'receiving', label: '1. استلام الخامات', icon: '↓', hint: 'تسجيل التوريد' },
  { id: 'quality', label: '2. فحص الجودة', icon: '✓', hint: 'اعتماد الخامات' },
  { id: 'rawInventory', label: '3. مخزن الخامات', icon: '▤', hint: 'الأرصدة المتاحة' },
  { id: 'production', label: '4. أوامر التصنيع', icon: '⚙', hint: 'تنفيذ المراحل' },
  { id: 'finished', label: '5. المنتج النهائي', icon: '▣', hint: 'جاهز للصرف' },
  { id: 'dispatch', label: '6. الصرف والتوزيع', icon: '↗', hint: 'تسليم العملاء' }
]

export function WorkflowBar({ currentStep, onNavigate, nextStep, nextLabel }) {
  return (
    <div className="workflow-bar-container no-print">
      <div className="workflow-steps">
        {WORKFLOW_STAGES.map((stg, idx) => {
          const isActive = stg.id === currentStep
          return (
            <button
              key={stg.id}
              type="button"
              className={'workflow-step-btn ' + (isActive ? 'active' : '')}
              onClick={() => onNavigate && onNavigate(stg.id)}
              title={stg.hint}
            >
              <span className="wf-step-num">{stg.icon}</span>
              <span className="wf-step-label">{stg.label}</span>
            </button>
          )
        })}
      </div>
      {nextStep && onNavigate && (
        <div className="workflow-next-action">
          <Button
            variant="light"
            onClick={() => onNavigate(nextStep)}
            className="wf-next-btn"
          >
            <span>{nextLabel || 'الخطوة التالية'}</span>
            <span style={{ fontSize: '14px', fontWeight: 'bold' }}>←</span>
          </Button>
        </div>
      )}
    </div>
  )
}

export function TabBar({ tabs = [], activeTab, onChange }) {
  return (
    <div className="tab-bar no-print" role="tablist">
      {tabs.map(tab => {
        const isSelected = tab.id === activeTab
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            className={'tab-btn ' + (isSelected ? 'active' : '')}
            onClick={() => onChange(tab.id)}
          >
            {tab.icon && <span className="tab-icon">{tab.icon}</span>}
            <span className="tab-label">{tab.label}</span>
            {tab.count !== undefined && tab.count > 0 && (
              <span className="tab-badge">{tab.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function QuickFilterPills({ options = [], value, onChange }) {
  return (
    <div className="filter-pills-wrap no-print">
      {options.map(opt => {
        const isSelected = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            className={'filter-pill ' + (isSelected ? 'active' : '')}
            onClick={() => onChange(opt.value)}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <i className="pill-count">({opt.count})</i>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function ActionBanner({ tone = 'info', icon, title, description, action }) {
  return (
    <div className={'action-banner action-banner-' + tone}>
      <div className="action-banner-content">
        <span className="action-banner-icon">{icon || 'ℹ'}</span>
        <div>
          <strong>{title}</strong>
          {description && <p>{description}</p>}
        </div>
      </div>
      {action && <div className="action-banner-act">{action}</div>}
    </div>
  )
}

export function FieldGrid({ children, columns = 2 }) {
  return <div className={'field-grid columns-' + columns}>{children}</div>
}

export function Modal({ isOpen, onClose, title, children, footer, wide = false }) {
  if (!isOpen) return null;
  return (
    <div className="pwa-modal-backdrop no-print" onClick={onClose}>
      <div className={'pwa-modal ' + (wide ? 'backup-modal-wide' : '')} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="pwa-modal-header">
          <h3>{title}</h3>
          <button type="button" className="pwa-modal-close" onClick={onClose} aria-label="إغلاق">×</button>
        </div>
        <div className="pwa-modal-body">
          {children}
        </div>
        {footer && <div className="pwa-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ isOpen, onClose, onConfirm, title, message, confirmText = 'تأكيد الحذف', cancelText = 'إلغاء', variant = 'danger', isProcessing = false }) {
  if (!isOpen) return null;
  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isProcessing && onClose()}
      title={title}
      footer={
        <>
          <Button variant="text" type="button" onClick={onClose} disabled={isProcessing}>
            {cancelText}
          </Button>
          <Button variant={variant} type="button" onClick={onConfirm} disabled={isProcessing}>
            {isProcessing ? 'جاري المعالجة...' : confirmText}
          </Button>
        </>
      }
    >
      <div className="confirm-dialog-content">
        {typeof message === 'string' ? <p>{message}</p> : message}
      </div>
    </Modal>
  );
}

export function ConversionEditor({ conversions = [], onChange, allUnits = [], baseUnit = 'كجم', lockedConversions = [] }) {
  const [newFromUnit, setNewFromUnit] = useState('')
  const [newFactor, setNewFactor] = useState('')
  const [newToUnit, setNewToUnit] = useState(baseUnit || 'كجم')
  const [err, setErr] = useState('')

  function handleAdd() {
    setErr('')
    const fU = (newFromUnit || '').trim()
    const tU = (newToUnit || '').trim()
    const factorNum = Number(newFactor)

    if (!fU || !tU) {
      setErr('يرجى تحديد وحدتي التحويل')
      return
    }
    if (fU === tU) {
      setErr('لا يمكن تعريف تحويل الوحدة إلى نفسها')
      return
    }
    if (!Number.isFinite(factorNum) || factorNum <= 0) {
      setErr('معامل التحويل يجب أن يكون رقماً موجباً أكبر من صفر')
      return
    }
    const exists = conversions.some(c => {
      const cFrom = (c.fromUnit || c.unit || '').trim()
      const cTo = (c.toUnit || c.baseUnit || '').trim()
      return cFrom === fU && cTo === tU
    })
    if (exists) {
      setErr('معامل التحويل بين هاتين الوحدتين مضاف بالفعل')
      return
    }

    onChange([
      ...conversions,
      {
        id: 'cnv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        fromUnit: fU,
        factor: factorNum,
        toUnit: tU
      }
    ])
    setNewFromUnit('')
    setNewFactor('')
  }

  function handleRemove(index) {
    const target = conversions[index]
    const isLocked = lockedConversions.some(l => {
      const lFrom = (l.fromUnit || l.unit || '').trim()
      const lTo = (l.toUnit || l.baseUnit || '').trim()
      const tFrom = (target.fromUnit || target.unit || '').trim()
      const tTo = (target.toUnit || target.baseUnit || '').trim()
      return lFrom === tFrom && lTo === tTo
    })
    if (isLocked) {
      alert('لا يمكن حذف معامل التحويل المعرّف سابقاً لوجود حركات تشغيلية سابقة مرتبطة به.')
      return
    }
    onChange(conversions.filter((_, idx) => idx !== index))
  }

  return (
    <div className="conversion-editor-box" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px', marginTop: '10px', marginBottom: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#334155' }}>معاملات التحويل الخاصة بالصنف:</span>
        <span style={{ fontSize: '11px', color: '#64748b' }}>مثال: 1 كرتونة = 12 عبوة · 1 عبوة = 0.5 كجم · 1 لتر = 0.9 كجم</span>
      </div>

      {conversions.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
          {conversions.map((c, idx) => {
            const fU = c.fromUnit || c.unit || ''
            const tU = c.toUnit || c.baseUnit || baseUnit
            const factor = c.factor !== undefined ? c.factor : c.factorToBase
            const isLocked = lockedConversions.some(l => {
              const lFrom = (l.fromUnit || l.unit || '').trim()
              const lTo = (l.toUnit || l.baseUnit || '').trim()
              return lFrom === fU && lTo === tU
            })

            return (
              <div key={c.id || idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#ffffff', padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: '13px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>1 <b>{fU}</b> = <b>{factor}</b> <b>{tU}</b></span>
                  {isLocked && (
                    <span style={{ fontSize: '11px', background: '#fee2e2', color: '#991b1b', padding: '2px 6px', borderRadius: 4, marginRight: '6px' }}>
                      🔒 مؤمّن تشغيلياً
                    </span>
                  )}
                </div>
                {!isLocked && (
                  <button type="button" onClick={() => handleRemove(idx)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontWeight: 'bold', fontSize: '16px', lineHeight: 1 }} title="حذف معامل التحويل">
                    ×
                  </button>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div style={{ fontSize: '12px', color: '#94a3b8', marginBottom: '10px', fontStyle: 'italic' }}>
          لم يتم تعريف معاملات تحويل إضافية لهذا الصنف بعد.
        </div>
      )}

      {/* Add new conversion row */}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', background: '#ffffff', padding: '8px', borderRadius: 6, border: '1px dashed #cbd5e1' }}>
        <span style={{ fontSize: '12px', color: '#475569' }}>1</span>
        <select value={newFromUnit} onChange={e => setNewFromUnit(e.target.value)} style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid #cbd5e1', fontSize: '12px' }}>
          <option value="">اختر الوحدة</option>
          {allUnits.map(u => <option key={'from-' + u.id} value={u.id}>{u.name} ({u.id})</option>)}
        </select>
        <span style={{ fontSize: '12px', color: '#475569' }}>=</span>
        <input type="number" step="any" min="0.000000001" placeholder="المعامل" value={newFactor} onChange={e => setNewFactor(e.target.value)} style={{ width: '80px', padding: '4px 8px', borderRadius: 4, border: '1px solid #cbd5e1', fontSize: '12px' }} />
        <select value={newToUnit} onChange={e => setNewToUnit(e.target.value)} style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid #cbd5e1', fontSize: '12px' }}>
          <option value="">اختر الوحدة</option>
          {allUnits.map(u => <option key={'to-' + u.id} value={u.id}>{u.name} ({u.id})</option>)}
        </select>
        <button type="button" onClick={handleAdd} className="mini-btn" style={{ background: '#2563eb', color: '#fff', border: 'none', padding: '4px 10px', borderRadius: 4, cursor: 'pointer', fontSize: '12px' }}>
          ＋ إضافة تحويل
        </button>
      </div>
      {err && <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>{err}</div>}
    </div>
  )
}

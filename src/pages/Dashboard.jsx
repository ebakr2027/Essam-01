import React, { useMemo, useState } from 'react'
import { ActionBanner, Badge, Button, Metric, PageHeading, Panel, SectionTitle, WorkflowBar, QuickFilterPills } from '../components.jsx'
import {
  availableRawQuantity,
  daysUntil,
  formatDate,
  number,
  rawStatus,
  finishedStatus,
  reservedRawQuantities,
  todayISO,
  groupQuantitiesByUnit,
  formatQuantityWithUnit
} from '../lib.js'

export default function Dashboard({ db, onNavigate }) {
  const [expiryFilter, setExpiryFilter] = useState('all') // 'all' | 'raw' | 'finished'

  const reserved = useMemo(() => reservedRawQuantities(db.productionOrders), [db.productionOrders])
  const rawUsable = useMemo(() => db.rawLots.filter(lot => availableRawQuantity(lot, reserved) > 0), [db.rawLots, reserved])
  const finishedUsable = useMemo(() => db.finishedLots.filter(lot => finishedStatus(lot) === 'available'), [db.finishedLots])
  const pending = useMemo(() => db.rawLots.filter(lot => lot.status === 'pending_qc'), [db.rawLots])
  const activeOrders = useMemo(() => db.productionOrders.filter(order => order.status === 'active'), [db.productionOrders])
  const quarantinedReturns = useMemo(() => (db.returns || []).filter(r => r.status === 'quarantine'), [db.returns])
  const alertDays = Number(db.settings.expiryAlertDays || 7)

  // Computed raw reserved quantities summary
  const totalReservedWeight = useMemo(() => {
    let sum = 0
    for (const val of reserved.values()) {
      sum += Number(val || 0)
    }
    return sum
  }, [reserved])

  // Expiry alerts across raw and finished lots
  const allExpiryRows = useMemo(() => [
    ...db.rawLots
      .filter(lot => ['available', 'expired'].includes(rawStatus(lot)))
      .map(lot => ({
        ...lot,
        kind: 'خام',
        label: db.materials.find(m => m.id === lot.materialId)?.name || lot.materialName || 'خامة',
        remaining: lot.remaining
      })),
    ...db.finishedLots
      .map(lot => ({
        ...lot,
        kind: 'منتج نهائي',
        label: lot.productName,
        remaining: lot.remaining
      }))
  ].filter(lot => Number(lot.remaining) > 0 && daysUntil(lot.expiryDate) <= alertDays)
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)), [db.rawLots, db.finishedLots, db.materials, alertDays])

  const filteredExpiryRows = useMemo(() => {
    if (expiryFilter === 'raw') return allExpiryRows.filter(r => r.kind === 'خام').slice(0, 8)
    if (expiryFilter === 'finished') return allExpiryRows.filter(r => r.kind === 'منتج نهائي').slice(0, 8)
    return allExpiryRows.slice(0, 8)
  }, [allExpiryRows, expiryFilter])

  const rawGrouped = useMemo(() => {
    return groupQuantitiesByUnit(rawUsable, lot => availableRawQuantity(lot, reserved), lot => lot.unit || 'كجم')
  }, [rawUsable, reserved])

  const finishedGrouped = useMemo(() => {
    return groupQuantitiesByUnit(finishedUsable, lot => Number(lot.remaining || 0), lot => lot.unit || 'كجم')
  }, [finishedUsable])

  const rawVal = rawGrouped.length === 1 ? number(rawGrouped[0].total) : rawGrouped.length > 1 ? rawGrouped.map(g => number(g.total) + ' ' + g.unit).join(' + ') : '0'
  const rawUnit = rawGrouped.length === 1 ? rawGrouped[0].unit : ''

  const finVal = finishedGrouped.length === 1 ? number(finishedGrouped[0].total) : finishedGrouped.length > 1 ? finishedGrouped.map(g => number(g.total) + ' ' + g.unit).join(' + ') : '0'
  const finUnit = finishedGrouped.length === 1 ? finishedGrouped[0].unit : ''
  const recentMovements = (db.movements || []).slice(0, 7)

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="لوحة المتابعة اليومية"
        title="متابعة عمليات المصنع"
        description="نظرة تشغيلية فورية على استلام الخامات، وفحص الجودة، وأوامر التصنيع، والأرصدة المتاحة، والتنبيهات العاجلة."
        actions={<div className="today-pill"><span className="live-dot" />{formatDate(todayISO())}</div>}
      />

      {/* Factory Workflow Pipeline Navigator */}
      <WorkflowBar currentStep="dashboard" onNavigate={onNavigate} />

      {/* Real Actionable Alerts based strictly on operational state */}
      {pending.length > 0 && (
        <ActionBanner
          tone="warning"
          icon="✓"
          title={'تنبيه فحص الجودة: ' + pending.length + ' تشغيلة خام بانتظار الاعتماد'}
          description="الخامات تحت الفحص محظورة من الاستهلاك في التصنيع حتى يتم اعتمادها من مسؤول الجودة."
          action={
            <Button variant="light" onClick={() => onNavigate('quality')}>
              الانتقال لفحص الجودة ➔
            </Button>
          }
        />
      )}

      {quarantinedReturns.length > 0 && (
        <ActionBanner
          tone="warning"
          icon="⚠"
          title={'تنبيه الحجر الصحي: ' + quarantinedReturns.length + ' مرتجع بحاجة لفحص'}
          description="توجد مرتجعات منتج نهائي واردة من الموزعين قيد الحجر، تتطلب فحص الصلاحية والمطابقة قبل اتخاذ قرار الإرجاع أو الإعدام."
          action={
            <Button variant="light" onClick={() => onNavigate('quality')}>
              معاينة المرتجعات بالحجر ➔
            </Button>
          }
        />
      )}

      {/* Operational Metrics Grid */}
      <div className="metric-grid">
        <Metric
          label="خامات متاحة للتشغيل"
          value={rawVal}
          unit={rawUnit}
          hint={number(rawUsable.length, 0) + ' تشغيلة جاهزة'}
          icon="▤"
        />
        <Metric
          label="منتج نهائي متاح للصرف"
          value={finVal}
          unit={finUnit}
          hint={number(finishedUsable.length, 0) + ' تشغيلة بالمخزن'}
          tone="teal"
          icon="▣"
        />
        <Metric
          label="أوامر تصنيع نشطة"
          value={number(activeOrders.length, 0)}
          unit="أمر"
          hint={totalReservedWeight > 0 ? 'حجز: ' + number(totalReservedWeight) + ' كجم خامات' : 'قيد التنفيذ بالمراحل'}
          tone="amber"
          icon="⚙"
        />
        <Metric
          label="بانتظار فحص الجودة"
          value={number(pending.length, 0)}
          unit="تشغيلة"
          hint={quarantinedReturns.length > 0 ? '+ ' + quarantinedReturns.length + ' مرتجع بالحجر' : 'تتطلب قرار فاحص الجودة'}
          tone={pending.length > 0 ? 'amber' : 'default'}
          icon="✓"
        />
        <Metric
          label="تنبيهات الصلاحية"
          value={number(allExpiryRows.length, 0)}
          unit="تشغيلة"
          hint={'خلال ' + alertDays + ' أيام أو منتهية'}
          tone={allExpiryRows.length > 0 ? 'red' : 'default'}
          icon="!"
        />
      </div>

      {/* Main Grid: Expiry Table & Action Shortcuts */}
      <div className="dashboard-grid">
        <Panel>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '15px' }}>تنبيهات الصلاحية العاجلة</h2>
              <p style={{ margin: '3px 0 0', color: '#888', fontSize: '12px' }}>
                مرتبة حسب الأقرب انتهاءً أولاً لتطبيق مبدأ FEFO
              </p>
            </div>
            <QuickFilterPills
              options={[
                { value: 'all', label: 'الكل', count: allExpiryRows.length },
                { value: 'raw', label: 'خامات' },
                { value: 'finished', label: 'منتج نهائي' }
              ]}
              value={expiryFilter}
              onChange={setExpiryFilter}
            />
          </div>

          {filteredExpiryRows.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الصنف</th>
                    <th>النوع</th>
                    <th>التشغيلة</th>
                    <th>الرصيد المتبقي</th>
                    <th>تاريخ الانتهاء</th>
                    <th>الحالة التشغيلية</th>
                    <th>الإجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExpiryRows.map(lot => {
                    const days = daysUntil(lot.expiryDate)
                    const status = days < 0 ? 'expired' : days <= alertDays ? 'expiring' : 'available'
                    return (
                      <tr key={lot.id}>
                        <td className="strong-cell">{lot.label}</td>
                        <td>
                          <span className={'badge ' + (lot.kind === 'خام' ? 'badge-muted' : 'badge-success')}>
                            {lot.kind}
                          </span>
                        </td>
                        <td className="mono">{lot.batchNumber}</td>
                        <td><b>{formatQuantityWithUnit(lot.remaining, lot.unit)}</b></td>
                        <td>{formatDate(lot.expiryDate)}</td>
                        <td>
                          <Badge status={status}>
                            {days < 0
                              ? 'منتهية منذ ' + number(Math.abs(days), 0) + ' يوم'
                              : days === 0
                                ? 'تنتهي اليوم'
                                : 'متبقي ' + number(days, 0) + ' يوم'}
                          </Badge>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => onNavigate(lot.kind === 'خام' ? 'rawInventory' : 'finished')}
                          >
                            عرض بالمخزن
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
              <strong>لا توجد تنبيهات صلاحية حرجة حالياً</strong>
              <small>جميع الخامات والمنتجات التامة في نطاق الصلاحية الآمن (أكثر من {alertDays} أيام).</small>
            </div>
          )}
        </Panel>

        {/* Quick Operations Sidebar */}
        <Panel className="quick-panel">
          <SectionTitle title="المسارات السريعة للعمل" subtitle="انتقال مباشر للخطوة التالية" />
          <div className="quick-actions">
            <button type="button" onClick={() => onNavigate('receiving')}>
              <i className="quick-icon quick-amber">↓</i>
              <span>
                <b>استلام شحنة خامات</b>
                <small>تسجيل وارد جديد وبيانات المورد والشهادة</small>
              </span>
              <em>←</em>
            </button>
            <button type="button" onClick={() => onNavigate('quality')}>
              <i className="quick-icon quick-amber">✓</i>
              <span>
                <b>فحص الجودة والاعتماد</b>
                <small>بت في الخامات المعلقة والمرتجعات بالحجر</small>
              </span>
              <em>←</em>
            </button>
            <button type="button" onClick={() => onNavigate('production')}>
              <i className="quick-icon quick-violet">⚙</i>
              <span>
                <b>أوامر التصنيع والمراحل</b>
                <small>إنشاء أمر جديد وتسجيل قياسات المراحل</small>
              </span>
              <em>←</em>
            </button>
            <button type="button" onClick={() => onNavigate('dispatch')}>
              <i className="quick-icon quick-teal">↗</i>
              <span>
                <b>إذن صرف وتوزيع</b>
                <small>صرف شحنة للموزعين مع تطبيق FEFO</small>
              </span>
              <em>←</em>
            </button>
            <button type="button" onClick={() => onNavigate('traceability')}>
              <i className="quick-icon quick-red">⌕</i>
              <span>
                <b>التتبع والاستدعاء الشامل</b>
                <small>تتبع مسار أي تشغيلة خام أو منتج نهائي</small>
              </span>
              <em>←</em>
            </button>
          </div>
        </Panel>
      </div>

      {/* Recent Movements Log */}
      <Panel>
        <SectionTitle
          title="سجل الحركات التشغيلية الأخيرة"
          subtitle="توثيق زمني فوري: استلام، فحص، استهلاك، إنتاج، صرف، ومرتجعات"
          action={<span className="subtle-count">{number(db.movements.length, 0)} حركة موثقة</span>}
        />
        {recentMovements.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ والوقت</th>
                  <th>نوع الحركة</th>
                  <th>الصنف</th>
                  <th>رقم التشغيلة</th>
                  <th>الكمية المنفذة</th>
                  <th>المرجع التشغيلي</th>
                  <th>الملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {recentMovements.map(move => (
                  <tr key={move.id}>
                    <td>
                      {new Date(move.date).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' })}
                    </td>
                    <td>
                      <span className={'move-pill move-' + move.type}>
                        {move.typeLabel || move.type}
                      </span>
                    </td>
                    <td className="strong-cell">{move.itemName}</td>
                    <td className="mono">{move.batchNumber}</td>
                    <td><b>{number(move.quantity)}</b> {move.unit}</td>
                    <td>{move.reference || '—'}</td>
                    <td>{move.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state compact-empty">
            <div className="empty-mark">↗</div>
            <strong>لا توجد حركات مخزنية مسجلة بعد</strong>
            <span>ابدأ بتسجيل أول عملية استلام خامات لتبدأ دورة الإنتاج والتتبع.</span>
          </div>
        )}
      </Panel>
    </div>
  )
}

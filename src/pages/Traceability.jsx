import React, { useMemo, useState } from 'react'
import { Badge, PageHeading, Panel, SearchBox, SectionTitle } from '../components.jsx'
import { formatDate, number, rawStatus, finishedStatus } from '../lib.js'
import { searchTraceability } from '../operations.js'

function stageStatusLabel(status) {
  return ({
    pending: 'بانتظار البدء',
    in_progress: 'قيد التنفيذ',
    completed: 'مكتملة',
    skipped: 'تم التجاوز'
  })[status] || status || 'مكتملة'
}

function returnStatusBadge(status) {
  const map = {
    quarantine: { text: 'حجر صحي', tone: 'blocked' },
    restocked: { text: 'معاد للمخزون', tone: 'available' },
    rejected: { text: 'مرفوض', tone: 'rejected' },
    disposed: { text: 'معدم', tone: 'expired' },
    cancelled: { text: 'ملغي', tone: 'cancelled' }
  }
  const item = map[status] || { text: status || '—', tone: 'blocked' }
  return <Badge status={item.tone}>{item.text}</Badge>
}

export default function Traceability({ db }) {
  const [query, setQuery] = useState('')
  const hasSearch = Boolean(query.trim())

  const searchResults = useMemo(() => {
    return searchTraceability(db, query)
  }, [db, query])

  const rawMatches = searchResults.rawLots || []
  const finishedMatches = searchResults.finishedLots || []

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="سلامة التتبع"
        title="التتبع والاستدعاء"
        description="تتبّع سلسلة الخام والتصنيع والتوزيع في الاتجاهين، من بيانات الاستلام والشهادات حتى أذون الصرف والمرتجعات."
      />

      <Panel className="trace-search-panel">
        <div className="trace-search-copy">
          <span className="trace-symbol">⌕</span>
          <div>
            <b>بحث شامل في شجرة التتبع</b>
            <small>ابحث برقم تشغيلة الخام، تشغيلة المنتج، رقم الاستلام، رقم الشهادة، إذن الصرف، المورد، الموزع أو اسم الصنف.</small>
          </div>
        </div>
        <SearchBox
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="رقم تشغيلة خام، منتج، استلام، شهادة، إذن صرف، مورد، موزع أو صنف..."
        />
      </Panel>

      {!hasSearch ? (
        <Panel className="trace-intro">
          <div className="trace-flow">
            <span>مورد وشهادة</span><i>←</i>
            <span>استلام وتشغيلة خام</span><i>←</i>
            <span>أمر تصنيع ومراحل</span><i>←</i>
            <span>منتج نهائي</span><i>←</i>
            <span>إذن صرف وتوزيع</span><i>←</i>
            <span>مرتجعات وفحص</span>
          </div>
          <p>أدخل أي معرّف أو رقم تشغيلة أو إذن صرف أو اسم جهة لعرض شجرة التتبع كاملة في الاتجاهين مع مراحل التشغيل الموثقة والقياسات والمرتجعات.</p>
        </Panel>
      ) : !rawMatches.length && !finishedMatches.length ? (
        <Panel>
          <div className="empty-state">
            <div className="empty-mark">⌕</div>
            <strong>لم يتم العثور على نتيجة للبحث: "{query}"</strong>
            <span>تأكد من رقم التشغيلة، إذن الصرف، رقم الاستلام، الشهادة، أو اسم المورد والموزع.</span>
          </div>
        </Panel>
      ) : (
        <div className="page-stack">
          {/* Quick Result Summary */}
          <div style={{ display: 'flex', gap: '12px', fontSize: '13px', color: '#475569', padding: '0 4px' }}>
            <span>نتائج البحث: <b>{rawMatches.length} تشغيلة خام</b></span>
            <span>·</span>
            <span><b>{finishedMatches.length} تشغيلة منتج نهائي</b></span>
          </div>

          {/* 1. RAW MATERIALS SECTION */}
          {rawMatches.map(res => {
            const lot = res.lot
            const outputs = res.outputs || []
            const summary = res.summary || {}
            const lotUnit = lot.unit || 'كجم'

            return (
              <Panel className="trace-card" key={lot.id}>
                <div className="trace-card-title">
                  <div>
                    <span className="trace-node raw-node">R</span>
                    <div>
                      <small>تشغيلة خام · مورد: {lot.supplierName || '—'}</small>
                      <h2>{lot.materialName}</h2>
                    </div>
                  </div>
                  <Badge status={rawStatus(lot)}>{lot.batchNumber}</Badge>
                </div>

                <div className="trace-facts">
                  <span>إذن الاستلام: <b>{lot.receiptNumber || '—'}</b></span>
                  <span>تاريخ الاستلام: <b>{formatDate(lot.receivedDate)}</b></span>
                  <span>الكمية عند الاستلام: <b>{lot.receivedQty !== undefined ? number(lot.receivedQty) + ' ' + (lot.receivedUnit || lotUnit) : number(lot.weight) + ' ' + lotUnit}</b></span>
                  <span>الرصيد بوحدة المخزون: <b>{number(lot.weight)} {lotUnit}</b></span>
                  <span>المتبقي بالمخزن: <b>{number(lot.remaining)} {lotUnit}</b></span>
                  <span>تاريخ الإنتاج: <b>{formatDate(lot.prodDate) || '—'}</b></span>
                  <span>مدة الصلاحية: <b>{lot.shelfDays ? (lot.shelfDays + ' يوم') : '—'}</b></span>
                  <span>انتهاء الصلاحية: <b>{formatDate(lot.expiryDate)}</b></span>
                  <span>شهادة التوريد: <b>{lot.certificateNumber || '—'}</b></span>
                  {lot.qcDecision && <span>قرار الجودة: <b>{lot.qcDecision}</b></span>}
                  {lot.warehouseName && <span>المخزن: <b>{lot.warehouseName}</b></span>}
                  {lot.locationName && <span>موقع التخزين: <b>{lot.locationName}</b></span>}
                  {lot.storageType && <span>طريقة التخزين: <b>{lot.storageType}</b></span>}
                </div>

                <SectionTitle
                  title="المنتجات النهائية المصنعة من هذه الخامة"
                  subtitle={outputs.length ? (outputs.length + ' تشغيلة منتج نهائي · إجمالي المستهلك: ' + number(summary.totalUsedInProduction) + ' ' + lotUnit) : 'لم تدخل في التصنيع بعد'}
                />

                {outputs.length ? (
                  <div className="trace-output-list">
                    {outputs.map(output => {
                      const outUnit = output.unit || 'كجم'
                      const deliveries = output.deliveries || []
                      const returns = output.returns || []
                      const order = output.order

                      return (
                        <div className="trace-output" key={output.id} style={{ marginBottom: '16px' }}>
                          <div className="trace-output-head">
                            <span className="trace-node finished-node">P</span>
                            <div>
                              <b>{output.productName}</b>
                              <small className="mono">{output.batchNumber} · إنتاج {formatDate(output.prodDate)}</small>
                            </div>
                            <Badge status={finishedStatus(output)}>{number(output.quantity)} {outUnit}</Badge>
                          </div>

                          <div className="trace-output-meta">
                            كمية الخام المستهلكة من هذه التشغيلة: <b>{number(output.usedRawAmount)} {lotUnit}</b> · انتهاء المنتج: {formatDate(output.expiryDate)}
                            {order && <> · أمر تصنيع: <b>{order.code}</b> ({formatDate(order.productionDate)})</>}
                          </div>

                          {/* Stages Information */}
                          {order && !order.isLegacy && order.stages?.length > 0 ? (
                            <div style={{ marginTop: '8px', padding: '8px 12px', background: '#f8fafc', borderRadius: 6, fontSize: '12px' }}>
                              <span style={{ fontWeight: 'bold', color: '#334155' }}>مراحل التشغيل الموثقة ({order.stages.length}): </span>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                                {order.stages.map((stg, sIdx) => (
                                  <span
                                    key={sIdx}
                                    style={{
                                      padding: '2px 8px',
                                      background: stg.status === 'completed' ? '#dcfce7' : stg.status === 'skipped' ? '#fef3c7' : '#f1f5f9',
                                      borderRadius: 4,
                                      fontSize: '11px',
                                      color: '#1e293b'
                                    }}
                                  >
                                    {sIdx + 1}. {stg.name} ({stageStatusLabel(stg.status)})
                                    {stg.measurements?.length ? (' · ' + stg.measurements.length + ' قياس') : ''}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div style={{ marginTop: '6px', fontSize: '11px', color: '#94a3b8' }}>
                              سجل تصنيع قديم غير مفصل (لا توجد مراحل مسجلة)
                            </div>
                          )}

                          {/* Dispatches for this finished lot */}
                          <div className="trace-dispatches" style={{ marginTop: '8px' }}>
                            {deliveries.length ? (
                              deliveries.map((entry, index) => (
                                <div key={entry.dispatchId + index} style={entry.isCancelled ? { opacity: 0.7, background: '#fef2f2' } : {}}>
                                  <span>↗ {entry.dispatchCode}</span>
                                  <b>{entry.recipientName}</b>
                                  <span>{number(entry.quantity)} {entry.unit || outUnit}</span>
                                  <small>{formatDate(entry.date)}</small>
                                  {entry.isCancelled ? (
                                    <Badge status="cancelled">إذن ملغي (لا يحتسب كتوزيع قائم)</Badge>
                                  ) : (
                                    <Badge status="available">صرف فعلي</Badge>
                                  )}
                                  {entry.fefoOverrideReason && (
                                    <span style={{ color: '#b45309', fontSize: '11px', display: 'block', marginTop: '2px' }}>
                                      ⚠️ استثناء FEFO: {entry.fefoOverrideReason}
                                    </span>
                                  )}
                                  {entry.vehiclePlateNumber && <small>مركبة: {entry.vehiclePlateNumber}</small>}
                                  {entry.representativeName && <small>مندوب: {entry.representativeName}</small>}
                                </div>
                              ))
                            ) : (
                              <small>لا توجد توزيعات مسجلة لهذه التشغيلة حتى الآن.</small>
                            )}
                          </div>

                          {/* Returns for this finished lot */}
                          {returns.length > 0 && (
                            <div className="trace-dispatches" style={{ marginTop: '8px', borderTop: '1px dashed #cbd5e1', paddingTop: '8px' }}>
                              <b>مرتجعات مسجلة مرتبطة بالتشغيلة ({returns.length}):</b>
                              {returns.map(r => (
                                <div key={r.id} style={r.isCancelled ? { opacity: 0.65, background: '#fef2f2' } : {}}>
                                  <span>↩ {r.code}</span>
                                  {r.dispatchCode && <small>من إذن: {r.dispatchCode}</small>}
                                  <b>{number(r.quantity)} {r.unit || outUnit}</b>
                                  <span>{r.reason || '—'}</span>
                                  <small>{formatDate(r.date)}</small>
                                  {r.performer && <small>المستلم: {r.performer}</small>}
                                  {r.qcDecision && <small>قرار الجودة: {r.qcDecision}</small>}
                                  {r.isCancelled ? (
                                    <Badge status="cancelled">مرتجع ملغي (لا يحتسب كإرجاع قائم)</Badge>
                                  ) : (
                                    returnStatusBadge(r.status)
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="quiet-empty"><strong>لا توجد تشغيلات منتج نهائي مرتبطة بهذا الخام حتى الآن (الرصيد بالمخزن).</strong></div>
                )}

                {summary.activeDispatchesCount > 0 || summary.cancelledDispatchesCount > 0 || summary.totalAllReturnsCount > 0 ? (
                  <div className="trace-summary">
                    إجمالي التوزيعات المتأثرة بهذه الخامة: <b>{summary.activeDispatchesCount} إذن صرف فعلي</b>
                    {summary.cancelledDispatchesCount > 0 && <> · <b>{summary.cancelledDispatchesCount} إذن ملغي</b></>}
                    {summary.activeReturnsCount > 0 && <> · <b>{summary.activeReturnsCount} حركة إرجاع فعلية</b> (إجمالي: {number(summary.totalReturnedQty)} {lotUnit})</>}
                    {summary.cancelledReturnsCount > 0 && <> · <b>{summary.cancelledReturnsCount} إرجاع ملغي</b></>}
                  </div>
                ) : null}
              </Panel>
            )
          })}

          {/* 2. FINISHED PRODUCTS SECTION */}
          {finishedMatches.map(res => {
            const lot = res.lot
            const order = res.order
            const stages = res.stages || []
            const rawMaterials = res.rawMaterials || []
            const deliveries = res.deliveries || []
            const returns = res.returns || []
            const summary = res.summary || {}
            const lotUnit = lot.unit || 'كجم'

            return (
              <Panel className="trace-card" key={lot.id}>
                <div className="trace-card-title">
                  <div>
                    <span className="trace-node finished-node">P</span>
                    <div>
                      <small>تشغيلة منتج نهائي</small>
                      <h2>{lot.productName}</h2>
                    </div>
                  </div>
                  <Badge status={finishedStatus(lot)}>{lot.batchNumber}</Badge>
                </div>

                <div className="trace-facts">
                  <span>أمر التصنيع: <b>{order ? order.code : 'سجل قديم'}</b> {order?.productionDate ? '(' + formatDate(order.productionDate) + ')' : ''}</span>
                  <span>الكمية المنتجة: <b>{number(lot.quantity)} {lotUnit}</b></span>
                  <span>المتبقي بالمخزن: <b>{number(lot.remaining)} {lotUnit}</b></span>
                  {lot.weightPerUnitKg && <span>وزن الوحدة: <b>{lot.weightPerUnitKg} كجم</b></span>}
                  <span>تاريخ الإنتاج: <b>{formatDate(lot.prodDate)}</b></span>
                  <span>تاريخ الانتهاء: <b>{formatDate(lot.expiryDate)}</b></span>
                  <span>ظروف الحفظ: <b>{lot.storageType || '—'}</b></span>
                  {lot.warehouseName && <span>المخزن: <b>{lot.warehouseName}</b></span>}
                  {lot.locationName && <span>موقع التخزين: <b>{lot.locationName}</b></span>}
                </div>

                {/* Manufacturing Stages History Section */}
                <SectionTitle
                  title="مراحل التصنيع وتوثيق القياسات"
                  subtitle={res.hasStages ? (stages.length + ' مرحلة موثقة بالتوقيت والقياسات') : 'سجل تصنيع قديم غير مفصل'}
                />

                {res.hasStages ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
                    {stages.map((stg, sIdx) => {
                      const isMandatory = stg.isMandatory !== false
                      const measurements = Array.isArray(stg.measurements) ? stg.measurements : []

                      return (
                        <div
                          key={stg.id || sIdx}
                          style={{
                            padding: '10px 14px',
                            background: stg.status === 'completed' ? '#f0fdf4' : stg.status === 'skipped' ? '#fffbeb' : '#f8fafc',
                            borderRadius: 6,
                            border: '1px solid #e2e8f0',
                            fontSize: '13px'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <b>{sIdx + 1}. {stg.name}</b>
                              <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: 4, background: isMandatory ? '#fee2e2' : '#e2e8f0', color: isMandatory ? '#991b1b' : '#334155' }}>
                                {isMandatory ? 'إلزامية' : 'اختيارية'}
                              </span>
                              <Badge status={stg.status === 'completed' ? 'available' : stg.status === 'skipped' ? 'expired' : 'blocked'}>
                                {stageStatusLabel(stg.status)}
                              </Badge>
                            </div>

                            <div style={{ fontSize: '12px', color: '#64748b' }}>
                              {stg.startTime && (
                                <span>بدء: <b>{new Date(stg.startTime).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</b></span>
                              )}
                              {stg.endTime && (
                                <span style={{ marginRight: '10px' }}>انتهاء: <b>{new Date(stg.endTime).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</b></span>
                              )}
                            </div>
                          </div>

                          {stg.notes && <div style={{ fontSize: '12px', color: '#475569' }}>ملاحظات: {stg.notes}</div>}
                          {stg.skipReason && <div style={{ fontSize: '12px', color: '#b45309' }}>سبب التجاوز: <b>{stg.skipReason}</b></div>}

                          {measurements.length > 0 && (
                            <div style={{ marginTop: '6px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                              {measurements.map((m, mIdx) => (
                                <span
                                  key={m.id || mIdx}
                                  style={{ padding: '2px 8px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: '11px' }}
                                >
                                  {m.name}: <b>{m.value} {m.unit || ''}</b>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="quiet-empty" style={{ padding: '12px', background: '#f8fafc', borderRadius: 6, margin: '8px 0 16px 0' }}>
                    <b>{res.stagesNote}</b>
                  </div>
                )}

                {/* Raw Materials Trace (Reverse Traceability) */}
                <SectionTitle
                  title="الخامات الداخلة في التصنيع ومورديها"
                  subtitle={res.hasRawTrace ? (rawMaterials.length + ' حركة استهلاك خام موثقة' + (res.traceSource === 'order' ? ' (من أمر التصنيع المرتبط)' : '')) : 'سجل تصنيع قديم'}
                />

                {res.hasRawTrace ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>الخامة</th>
                          <th>المورد</th>
                          <th>Batch الخام</th>
                          <th>الكمية المستخدمة</th>
                          <th>إذن الاستلام</th>
                          <th>شهادة التوريد</th>
                          <th>انتهاء الخام</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rawMaterials.map((raw, index) => (
                          <tr key={raw.rawLotId + index}>
                            <td className="strong-cell">{raw.materialName}</td>
                            <td>{raw.supplierName}</td>
                            <td className="mono">{raw.batchNumber}</td>
                            <td><b>{number(raw.used)}</b> {raw.unit || 'كجم'}</td>
                            <td>{raw.receiptNumber || '—'}</td>
                            <td>{raw.certificateNumber || '—'}</td>
                            <td>{formatDate(raw.expiryDate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="quiet-empty"><strong>{res.rawTraceNote}</strong></div>
                )}

                {/* Dispatches & Deliveries */}
                <SectionTitle
                  title="أذون الصرف والتوزيع"
                  subtitle={summary.activeDispatchesCount + ' إذن صرف فعلي (إجمالي: ' + number(summary.totalActiveDispatchedQty) + ' ' + lotUnit + ')' + (summary.cancelledDispatchesCount > 0 ? ' · ' + summary.cancelledDispatchesCount + ' إذن ملغي' : '')}
                />

                {deliveries.length ? (
                  <div className="trace-dispatches">
                    {deliveries.map((entry, index) => (
                      <div key={entry.dispatchId + index} style={entry.isCancelled ? { opacity: 0.7, background: '#fef2f2' } : {}}>
                        <span>↗ {entry.dispatchCode}</span>
                        <b>{entry.recipientName}</b>
                        <span>{number(entry.quantity)} {entry.unit || lotUnit}</span>
                        <small>{formatDate(entry.date)}</small>
                        {entry.isCancelled ? (
                          <Badge status="cancelled">إذن ملغي (لا يحتسب كتوزيع قائم)</Badge>
                        ) : (
                          <Badge status="available">صرف فعلي</Badge>
                        )}
                        {entry.fefoOverrideReason && (
                          <span style={{ color: '#b45309', fontSize: '11px', display: 'block', marginTop: '2px' }}>
                            ⚠️ استثناء FEFO: {entry.fefoOverrideReason}
                          </span>
                        )}
                        {entry.vehiclePlateNumber && <span>المركبة: {entry.vehiclePlateNumber}</span>}
                        {entry.representativeName && <span>المندوب: {entry.representativeName}</span>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="quiet-empty"><strong>لم تصرف هذه التشغيلة بعد (الرصيد متاح في المخزن).</strong></div>
                )}

                {/* Returns Section */}
                {returns.length > 0 && (
                  <div style={{ marginTop: '16px' }}>
                    <SectionTitle
                      title="مرتجعات التوزيع المرتبطة"
                      subtitle={summary.activeReturnsCount + ' حركة إرجاع فعلية (إجمالي: ' + number(summary.totalReturnedQty) + ' ' + lotUnit + ')' + (summary.cancelledReturnsCount > 0 ? (' · ' + summary.cancelledReturnsCount + ' إرجاع ملغي (لا يحتسب كمرتجع قائم)') : '') + ' · مفصولة عن الصرف الأصلي'}
                    />
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>كود المرتجع</th>
                            <th>إذن الصرف</th>
                            <th>الكمية المرتجعة</th>
                            <th>التاريخ</th>
                            <th>السبب</th>
                            <th>المستلم</th>
                            <th>قرار الجودة</th>
                            <th>الحالة النهائية</th>
                          </tr>
                        </thead>
                        <tbody>
                          {returns.map(r => (
                            <tr key={r.id} style={r.isCancelled ? { opacity: 0.65, background: '#fef2f2' } : {}}>
                              <td className="mono">{r.code}</td>
                              <td>{r.dispatchCode || '—'}</td>
                              <td>
                                <b>{number(r.quantity)}</b> {r.unit || lotUnit}
                                {r.isCancelled && <small style={{ display: 'block', color: '#991b1b', fontSize: '10px' }}>ملغي (غير محتسب)</small>}
                              </td>
                              <td>{formatDate(r.date)}</td>
                              <td>{r.reason || '—'}</td>
                              <td>{r.performer || '—'}</td>
                              <td>{r.qcDecision ? (r.qcDecision + (r.qcInspector ? ' (' + r.qcInspector + ')' : '')) : (r.isCancelled ? 'ملغي' : 'بانتظار الفحص')}</td>
                              <td>
                                {r.isCancelled ? (
                                  <Badge status="cancelled">ملغي (تاريخي)</Badge>
                                ) : (
                                  returnStatusBadge(r.status)
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </Panel>
            )
          })}
        </div>
      )}

      <div className="footnote">
        سجل التتبع يوثق سلسلة الخام والتصنيع والتوزيع في الاتجاهين وفق أذون الصرف ومراحل التشغيل والقياسات المعتمدة، ولا يحتسب الأذون الملغاة ضمن التوزيع القائم.
      </div>
    </div>
  )
}


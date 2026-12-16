import React, { useMemo, useState } from 'react'
import { Badge, Button, Field, Input, Panel, SectionTitle, Select } from '../../components.jsx'
import { formatDate, formatGroupedQuantities, finishedStatus, number, rawStatus } from '../../lib.js'
import { buildRawInventoryReport, buildQualityReturnsReport } from '../../operations.js'

export default function OperationalReports({ db }) {
  const [reportType, setReportType] = useState('raw_inventory')
  const [search, setSearch] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [page, setPage] = useState(0)
  const pageSize = 50

  const reportTitles = {
    raw_inventory: 'تقرير جرد الخامات والحد الأدنى',
    finished_inventory: 'تقرير جرد المنتج النهائي وصلاحيات التشغيلات',
    production_orders: 'تقرير أوامر الإنتاج والتصنيع وتوثيق المراحل',
    dispatches: 'تقرير أذونات الصرف والتوزيع والمبيعات',
    quality_returns: 'تقرير سجل فحص الجودة والمرتجعات بالحجر'
  }

  // 1. Raw Inventory Report (supports receivedDate with fallback to receiptDate)
  const rawReport = useMemo(() => {
    return buildRawInventoryReport(db, { search, fromDate, toDate })
  }, [db.rawLots, search, fromDate, toDate])

  // 2. Finished Inventory Report
  const finishedReport = useMemo(() => {
    return (db.finishedLots || []).filter(lot => {
      const matchSearch = !search || [lot.productName, lot.batchNumber, lot.warehouseName].join(' ').toLowerCase().includes(search.toLowerCase())
      const matchDate = (!fromDate || lot.prodDate >= fromDate) && (!toDate || lot.prodDate <= toDate)
      return matchSearch && matchDate
    }).sort((a, b) => String(a.expiryDate || '').localeCompare(String(b.expiryDate || '')))
  }, [db.finishedLots, search, fromDate, toDate])

  // 3. Production Orders Report
  const productionReport = useMemo(() => {
    return (db.productionOrders || []).filter(order => {
      const matchSearch = !search || [order.code, order.productName, order.batchNumber].join(' ').toLowerCase().includes(search.toLowerCase())
      const matchDate = (!fromDate || order.productionDate >= fromDate) && (!toDate || order.productionDate <= toDate)
      return matchSearch && matchDate
    }).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
  }, [db.productionOrders, search, fromDate, toDate])

  // 4. Dispatches Report
  const dispatchReport = useMemo(() => {
    return (db.dispatches || []).filter(d => {
      const matchSearch = !search || [d.code, d.recipientName, d.vehiclePlateNumber || d.vehicleNumber, d.representativeName].join(' ').toLowerCase().includes(search.toLowerCase())
      const matchDate = (!fromDate || d.date >= fromDate) && (!toDate || d.date <= toDate)
      return matchSearch && matchDate
    }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
  }, [db.dispatches, search, fromDate, toDate])

  // 5. Quality & Returns Report (maps actual qcDecision, qcInspector, qcDate, qcNotes, status, corrections, cancelled returns)
  const qualityReport = useMemo(() => {
    return buildQualityReturnsReport(db, { search, fromDate, toDate })
  }, [db.rawLots, db.returns, db.movements, search, fromDate, toDate])

  const selectedReportRows = reportType === 'raw_inventory' ? rawReport
    : reportType === 'finished_inventory' ? finishedReport
      : reportType === 'production_orders' ? productionReport
        : reportType === 'dispatches' ? dispatchReport : qualityReport
  const pageCount = Math.max(1, Math.ceil(selectedReportRows.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const pageStart = safePage * pageSize
  const rawPage = rawReport.slice(pageStart, pageStart + pageSize)
  const finishedPage = finishedReport.slice(pageStart, pageStart + pageSize)
  const productionPage = productionReport.slice(pageStart, pageStart + pageSize)
  const dispatchPage = dispatchReport.slice(pageStart, pageStart + pageSize)
  const qualityPage = qualityReport.slice(pageStart, pageStart + pageSize)

  const totalRawQty = formatGroupedQuantities(rawReport, l => l.remaining, l => l.unit || 'كجم')
  const totalFinishedQty = formatGroupedQuantities(finishedReport.filter(l => finishedStatus(l) === 'available'), l => l.remaining, l => l.unit || 'كجم')

  return (
    <div className="reports-section">
      <div className="no-print page-stack">
        <Panel>
          <div className="form-heading">
            <div>
              <h2>مركز التقارير التشغيلية المجمعة</h2>
              <p>استخرج تقارير دقيقة لكافة مفاصل المصنع، مصممة للعرض السريع أو الطباعة المباشرة بصيغة A4 رسمية.</p>
            </div>
            <Button variant="primary" type="button" onClick={() => window.print()}>
              🖨️ طباعة التقرير الحالي (A4)
            </Button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', marginTop: '14px', alignItems: 'flex-end' }}>
            <Field label="نوع التقرير التشغيلي">
              <Select value={reportType} onChange={e => { setReportType(e.target.value); setPage(0) }}>
                <option value="raw_inventory">📦 تقرير جرد الخامات (المخزن والتواريخ)</option>
                <option value="finished_inventory">▣ تقرير جرد المنتج النهائي وصلاحيات التشغيلات</option>
                <option value="production_orders">⚙️ تقرير أوامر الإنتاج ومراحل التشغيل</option>
                <option value="dispatches">↗ تقرير أذونات الصرف والتوزيع</option>
                <option value="quality_returns">🛡️ تقرير قرارات الجودة وفحص المرتجعات</option>
              </Select>
            </Field>

            <Field label="من تاريخ">
              <Input type="date" value={fromDate} onChange={e => { setFromDate(e.target.value); setPage(0) }} />
            </Field>

            <Field label="إلى تاريخ">
              <Input type="date" value={toDate} onChange={e => { setToDate(e.target.value); setPage(0) }} />
            </Field>

            <Field label="بحث داخل التقرير">
              <Input value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} placeholder="بحث..." />
            </Field>
          </div>
        </Panel>

        {/* Dynamic Summary Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
          {reportType === 'raw_inventory' && (
            <>
              <div className="metric-card"><span>إجمالي تشغيلات الخامات</span><b>{number(rawReport.length, 0)}</b></div>
              <div className="metric-card"><span>تشغيلات متاحة</span><b>{number(rawReport.filter(l => rawStatus(l) === 'available').length, 0)}</b></div>
              <div className="metric-card"><span>إجمالي الرصيد</span><b>{totalRawQty}</b></div>
            </>
          )}
          {reportType === 'finished_inventory' && (
            <>
              <div className="metric-card"><span>إجمالي تشغيلات التام</span><b>{number(finishedReport.length, 0)}</b></div>
              <div className="metric-card"><span>تشغيلات جاهزة للصرف</span><b>{number(finishedReport.filter(l => finishedStatus(l) === 'available').length, 0)}</b></div>
              <div className="metric-card"><span>إجمالي الرصيد الجاهز</span><b>{totalFinishedQty}</b></div>
            </>
          )}
          {reportType === 'production_orders' && (
            <>
              <div className="metric-card"><span>إجمالي الأوامر</span><b>{number(productionReport.length, 0)}</b></div>
              <div className="metric-card"><span>قيد التنفيذ</span><b>{number(productionReport.filter(o => o.status === 'active').length, 0)}</b></div>
              <div className="metric-card"><span>مكتمل</span><b>{number(productionReport.filter(o => o.status === 'completed').length, 0)}</b></div>
            </>
          )}
          {reportType === 'dispatches' && (
            <>
              <div className="metric-card"><span>إجمالي الأذونات</span><b>{number(dispatchReport.length, 0)}</b></div>
              <div className="metric-card"><span>أذونات معتمدة</span><b>{number(dispatchReport.filter(d => d.status !== 'cancelled').length, 0)}</b></div>
              <div className="metric-card"><span>أذونات ملغاة</span><b>{number(dispatchReport.filter(d => d.status === 'cancelled').length, 0)}</b></div>
            </>
          )}
          {reportType === 'quality_returns' && (
            <>
              <div className="metric-card"><span>إجمالي الحركات</span><b>{number(qualityReport.length, 0)}</b></div>
              <div className="metric-card"><span>مرتجعات بالحجر</span><b>{number((db.returns || []).filter(r => r.status === 'quarantine').length, 0)}</b></div>
              <div className="metric-card"><span>فحوصات مقبولة</span><b>{number(qualityReport.filter(q => q.decision.includes('مقبول') || q.decision.includes('معاد للمخزون')).length, 0)}</b></div>
            </>
          )}
        </div>

        {/* Screen Data Table */}
        <Panel>
          <SectionTitle title={reportTitles[reportType]} subtitle={`عدد السجلات: ${reportType === 'raw_inventory' ? rawReport.length : reportType === 'finished_inventory' ? finishedReport.length : reportType === 'production_orders' ? productionReport.length : reportType === 'dispatches' ? dispatchReport.length : qualityReport.length}`} />

          {reportType === 'raw_inventory' && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>التشغيلة</th>
                    <th>الخامة</th>
                    <th>المورد</th>
                    <th>تاريخ الاستلام</th>
                    <th>تاريخ الانتهاء</th>
                    <th>المخزن</th>
                    <th>الرصيد المتبقي</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {rawPage.map(l => (
                    <tr key={l.id}>
                      <td className="mono strong-cell">{l.batchNumber}</td>
                      <td>{l.materialName}</td>
                      <td>{l.supplierName}</td>
                      <td>{formatDate(l.receivedDate || l.receiptDate)}</td>
                      <td>{formatDate(l.expiryDate)}</td>
                      <td>{l.warehouseName || '—'}</td>
                      <td><b>{number(l.remaining)}</b> {l.unit || 'كجم'}</td>
                      <td><Badge status={rawStatus(l)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {reportType === 'finished_inventory' && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>التشغيلة</th>
                    <th>المنتج</th>
                    <th>تاريخ الإنتاج</th>
                    <th>تاريخ الانتهاء</th>
                    <th>التخزين</th>
                    <th>المخزن والموقع</th>
                    <th>الرصيد المتبقي</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {finishedPage.map(l => (
                    <tr key={l.id}>
                      <td className="mono strong-cell">{l.batchNumber}</td>
                      <td>{l.productName}</td>
                      <td>{formatDate(l.prodDate)}</td>
                      <td>{formatDate(l.expiryDate)}</td>
                      <td>{l.storageType}</td>
                      <td>{l.warehouseName || '—'} ({l.locationName || l.location || '—'})</td>
                      <td><b>{number(l.remaining)}</b> / {number(l.quantity)} {l.unit || 'كجم'}</td>
                      <td><Badge status={finishedStatus(l)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {reportType === 'production_orders' && (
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
                  </tr>
                </thead>
                <tbody>
                  {productionPage.map(o => (
                    <tr key={o.id}>
                      <td className="mono strong-cell">{o.code}</td>
                      <td>{o.productName}</td>
                      <td><b>{number(o.quantity)}</b> {o.unit || 'كجم'}</td>
                      <td>{formatDate(o.productionDate)}</td>
                      <td>{(o.stages || []).filter(s => s.status === 'completed' || s.status === 'skipped').length} من {(o.stages || []).length} مكتملة</td>
                      <td><Badge status={o.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {reportType === 'dispatches' && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>رقم الإذن</th>
                    <th>المستلم / الموزع</th>
                    <th>تاريخ الصرف</th>
                    <th>المركبة والمندوب</th>
                    <th>عدد الأصناف</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {dispatchPage.map(d => (
                    <tr key={d.id}>
                      <td className="mono strong-cell">{d.code}</td>
                      <td>{d.recipientName} ({d.recipientKind})</td>
                      <td>{formatDate(d.date)}</td>
                      <td>{d.vehiclePlateNumber || d.vehicleNumber || '—'} {d.representativeName ? `(${d.representativeName})` : ''}</td>
                      <td>{(d.items || []).length} صنف</td>
                      <td><Badge status={d.status === 'cancelled' ? 'rejected' : 'available'}>{d.status === 'cancelled' ? 'ملغي' : 'معتمد'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {reportType === 'quality_returns' && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>النوع</th>
                    <th>كود السجل</th>
                    <th>الصنف / المنتج</th>
                    <th>التاريخ</th>
                    <th>المسؤول / الفاحص</th>
                    <th>القرار</th>
                    <th>ملاحظات</th>
                  </tr>
                </thead>
                <tbody>
                  {qualityPage.map((q, idx) => (
                    <tr key={idx}>
                      <td>{q.kind === 'raw' ? 'خام وارد' : 'مرتجع توزيع'}</td>
                      <td className="mono strong-cell">{q.code}</td>
                      <td>{q.item}</td>
                      <td>{formatDate(q.date)}</td>
                      <td>{q.inspector}</td>
                      <td><span style={{ fontWeight: 'bold' }}>{q.decision}</span></td>
                      <td>{q.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {selectedReportRows.length > pageSize && (
            <div className="no-print" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 0' }}>
              <span>عرض {pageStart + 1}–{Math.min(pageStart + pageSize, selectedReportRows.length)} من {selectedReportRows.length} سجل</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button type="button" variant="secondary" disabled={safePage === 0} onClick={() => setPage(Math.max(0, safePage - 1))}>السابق</Button>
                <span style={{ alignSelf: 'center' }}>صفحة {safePage + 1} من {pageCount}</span>
                <Button type="button" variant="secondary" disabled={safePage >= pageCount - 1} onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}>التالي</Button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Official Printable Document (A4) */}
      <div className="print-document" dir="rtl">
        <div className="print-brand">
          <div>
            <div style={{ fontSize: '18px', fontWeight: 'bold' }}>{db.settings?.factoryName || 'مصنع اللحوم الحديث'}</div>
            <span>نظام إدارة وتتبع مصانع اللحوم (Meat Factory ERP)</span>
          </div>
          <div style={{ textAlign: 'left' }}>
            <div>{reportTitles[reportType]}</div>
            <span style={{ fontSize: '12px' }}>تاريخ الاستخراج: {new Date().toLocaleDateString('ar-EG')}</span>
          </div>
        </div>

        <div className="print-meta">
          <div><strong>نطاق التقرير:</strong> {fromDate ? `من ${formatDate(fromDate)}` : 'كافة السجلات'} {toDate ? `إلى ${formatDate(toDate)}` : ''}</div>
          <div><strong>معيار البحث:</strong> {search ? search : 'كافة السجلات'}</div>
          <div><strong>عدد السجلات:</strong> {reportType === 'raw_inventory' ? rawReport.length : reportType === 'finished_inventory' ? finishedReport.length : reportType === 'production_orders' ? productionReport.length : reportType === 'dispatches' ? dispatchReport.length : qualityReport.length}</div>
          <div><strong>بيان الاعتماد:</strong> تقرير تشغيلي معتمد</div>
        </div>

        {reportType === 'raw_inventory' && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>رقم التشغيلة</th>
                <th>اسم الخامة</th>
                <th>المورد</th>
                <th>تاريخ الاستلام</th>
                <th>تاريخ الانتهاء</th>
                <th>المخزن</th>
                <th>الرصيد المتبقي</th>
              </tr>
            </thead>
            <tbody>
              {rawReport.map((l, i) => (
                <tr key={l.id}>
                  <td>{i + 1}</td>
                  <td style={{ fontFamily: 'monospace' }}>{l.batchNumber}</td>
                  <td><b>{l.materialName}</b></td>
                  <td>{l.supplierName}</td>
                  <td>{formatDate(l.receivedDate || l.receiptDate)}</td>
                  <td>{formatDate(l.expiryDate)}</td>
                  <td>{l.warehouseName || '—'}</td>
                  <td><b>{number(l.remaining)}</b> {l.unit || 'كجم'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="7"><strong>إجمالي أرصدة الخامات:</strong></td>
                <td><strong>{totalRawQty}</strong></td>
              </tr>
            </tfoot>
          </table>
        )}

        {reportType === 'finished_inventory' && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>رقم التشغيلة</th>
                <th>اسم المنتج</th>
                <th>تاريخ الإنتاج</th>
                <th>تاريخ الانتهاء</th>
                <th>المخزن والموقع</th>
                <th>الرصيد المتاح</th>
              </tr>
            </thead>
            <tbody>
              {finishedReport.map((l, i) => (
                <tr key={l.id}>
                  <td>{i + 1}</td>
                  <td style={{ fontFamily: 'monospace' }}>{l.batchNumber}</td>
                  <td><b>{l.productName}</b></td>
                  <td>{formatDate(l.prodDate)}</td>
                  <td>{formatDate(l.expiryDate)}</td>
                  <td>{l.warehouseName || '—'} ({l.locationName || l.location || '—'})</td>
                  <td><b>{number(l.remaining)}</b> {l.unit || 'كجم'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan="6"><strong>إجمالي أرصدة المنتج التام المتاح:</strong></td>
                <td><strong>{totalFinishedQty}</strong></td>
              </tr>
            </tfoot>
          </table>
        )}

        {reportType === 'production_orders' && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>رقم الأمر</th>
                <th>المنتج</th>
                <th>الكمية</th>
                <th>تاريخ الإنتاج</th>
                <th>المراحل المكتملة</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {productionReport.map((o, i) => (
                <tr key={o.id}>
                  <td>{i + 1}</td>
                  <td style={{ fontFamily: 'monospace' }}>{o.code}</td>
                  <td><b>{o.productName}</b></td>
                  <td>{number(o.quantity)} {o.unit || 'كجم'}</td>
                  <td>{formatDate(o.productionDate)}</td>
                  <td>{(o.stages || []).filter(s => s.status === 'completed' || s.status === 'skipped').length} / {(o.stages || []).length}</td>
                  <td>{o.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {reportType === 'dispatches' && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>رقم الإذن</th>
                <th>المستلم</th>
                <th>تاريخ الصرف</th>
                <th>المركبة</th>
                <th>المندوب</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {dispatchReport.map((d, i) => (
                <tr key={d.id}>
                  <td>{i + 1}</td>
                  <td style={{ fontFamily: 'monospace' }}>{d.code}</td>
                  <td><b>{d.recipientName}</b></td>
                  <td>{formatDate(d.date)}</td>
                  <td>{d.vehiclePlateNumber || d.vehicleNumber || '—'}</td>
                  <td>{d.representativeName || '—'}</td>
                  <td>{d.status === 'cancelled' ? 'ملغي' : 'معتمد'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {reportType === 'quality_returns' && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>النوع</th>
                <th>كود السجل</th>
                <th>الصنف / المنتج</th>
                <th>التاريخ</th>
                <th>المسؤول</th>
                <th>القرار الرقابي</th>
              </tr>
            </thead>
            <tbody>
              {qualityReport.map((q, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{q.kind === 'raw' ? 'خام وارد' : 'مرتجع توزيع'}</td>
                  <td style={{ fontFamily: 'monospace' }}>{q.code}</td>
                  <td><b>{q.item}</b></td>
                  <td>{formatDate(q.date)}</td>
                  <td>{q.inspector}</td>
                  <td><b>{q.decision}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="print-signatures">
          <span>أمين المخزن / المعد<br /><br />....................</span>
          <span>مسؤول مراقبة الجودة<br /><br />....................</span>
          <span>مدير إدارة المصنع<br /><br />....................</span>
        </div>
      </div>
    </div>
  )
}

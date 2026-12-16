import React, { useState, useEffect, useCallback } from 'react'
import { Badge, Button, Field, Input, Panel, Select, SectionTitle } from '../components.jsx'
import { storageAdapter } from '../storageAdapter.js'

export default function AuditLogSection({ notify }) {
  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [filters, setFilters] = useState({
    action: '',
    entity: '',
    username: '',
    fromDate: '',
    toDate: '',
    limit: 50
  })

  const fetchLogs = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await storageAdapter.fetchAuditLogs(filters)
      setLogs(data.logs || [])
      setTotal(data.total || 0)
    } catch (err) {
      setError(err.message || 'فشل تحميل سجل التدقيق.')
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [filters, notify])

  useEffect(() => {
    fetchLogs()
  }, [fetchLogs])

  const actionLabels = {
    login: 'تسجيل دخول',
    logout: 'تسجيل خروج',
    login_attempt: 'محاولة دخول',
    system_bootstrap: 'تهيئة أولية',
    user_create: 'إنشاء مستخدم',
    user_update: 'تعديل مستخدم',
    role_create: 'إنشاء دور',
    role_update: 'تعديل دور',
    migration_commit: 'ترحيل بيانات',
    backup_export: 'تصدير نسخة احتياطية',
    backup_restore: 'استرجاع نسخة احتياطية',
    store_replace: 'استبدال كامل',
    raw_receiving: 'استلام خامات',
    quality_qc: 'فحص جودة',
    production: 'تشغيل إنتاج',
    dispatch: 'صرف وتوزيع',
    inventory_adjust: 'تسوية مخزون'
  }

  const formatTimestamp = (iso) => {
    if (!iso) return '—'
    try {
      const d = new Date(iso)
      return d.toLocaleDateString('ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })
    } catch {
      return iso
    }
  }

  return (
    <div className="page-stack">
      <Panel>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <SectionTitle
              title="سجل التدقيق والرقابة غير القابل للتعديل (Audit Trail)"
              subtitle={`توثيق دائم وموثوق لكافة العمليات ومن نفذها وتاريخها ونتيجتها (${total} حدث مسجل)`}
            />
          </div>
          <Button variant="outline" type="button" onClick={fetchLogs} disabled={loading}>
            {loading ? 'جاري التحديث...' : '🔄 تحديث السجل'}
          </Button>
        </div>

        <div className="backup-alert backup-alert-info" style={{ marginTop: '12px', marginBottom: '16px' }}>
          <span className="backup-alert-symbol">🛡️</span>
          <div>
            <b>حماية وموثوقية السجل:</b>
            <div style={{ fontSize: '13px' }}>
              هذا السجل محمي من الخادم وغير قابل للتعديل أو المسح من واجهات الاستخدام. يوثق كل إضافة، تعديل، إلغاء، صرف، تسوية، أو دخول، مع استبعاد كلمات المرور والأسرار لحماية الخصوصية.
            </div>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: '12px',
          padding: '14px',
          background: '#f8fafc',
          borderRadius: '8px',
          border: '1px solid #e2e8f0',
          marginBottom: '16px',
          alignItems: 'flex-end'
        }}>
          <Field label="نوع العملية">
            <Select
              value={filters.action}
              onChange={e => setFilters({ ...filters, action: e.target.value })}
            >
              <option value="">كافة العمليات</option>
              <option value="login">تسجيل دخول</option>
              <option value="logout">تسجيل خروج</option>
              <option value="migration_commit">ترحيل بيانات</option>
              <option value="backup_export">تصدير نسخ احتياطية</option>
              <option value="backup_restore">استرجاع نسخ احتياطية</option>
              <option value="user_create">إنشاء مستخدمين</option>
              <option value="user_update">تعديل مستخدمين</option>
              <option value="role_update">تعديل صلاحيات</option>
            </Select>
          </Field>

          <Field label="الكيان">
            <Select
              value={filters.entity}
              onChange={e => setFilters({ ...filters, entity: e.target.value })}
            >
              <option value="">كافة الكيانات</option>
              <option value="rawLots">تشغيلات الخام</option>
              <option value="productionOrders">أوامر الإنتاج</option>
              <option value="dispatches">أذونات الصرف</option>
              <option value="returns">المرتجعات</option>
              <option value="users">المستخدمون</option>
              <option value="roles">الأدوار</option>
              <option value="database">قاعدة البيانات</option>
              <option value="auth">الجلسات والدخول</option>
            </Select>
          </Field>

          <Field label="اسم المستخدم">
            <Input
              value={filters.username}
              onChange={e => setFilters({ ...filters, username: e.target.value })}
              placeholder="بحث بالاسم أو المعرف"
            />
          </Field>

          <Field label="من تاريخ">
            <Input
              type="date"
              value={filters.fromDate}
              onChange={e => setFilters({ ...filters, fromDate: e.target.value })}
            />
          </Field>

          <Field label="إلى تاريخ">
            <Input
              type="date"
              value={filters.toDate}
              onChange={e => setFilters({ ...filters, toDate: e.target.value })}
            />
          </Field>
        </div>

        {error && (
          <div className="backup-alert backup-alert-danger" style={{ marginBottom: '14px' }}>
            <span className="backup-alert-symbol">⚠️</span>
            <div>{error}</div>
          </div>
        )}

        {/* Logs Table */}
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: '170px' }}>وقت وساعة التنفيذ</th>
                <th>المستخدم المنفذ</th>
                <th>نوع العملية</th>
                <th>الكيان والمعرف</th>
                <th>البيان والسبب المرجعي</th>
                <th style={{ width: '90px' }}>النتيجة</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                    {loading ? 'جاري تحميل السجلات...' : 'لا توجد أحداث تدقيق مسجلة تطابق محددات البحث.'}
                  </td>
                </tr>
              ) : (
                logs.map(log => {
                  const isSuccess = log.outcome === 'success'
                  return (
                    <tr key={log.id}>
                      <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>
                        {formatTimestamp(log.timestamp)}
                      </td>
                      <td>
                        <strong>{log.username || '—'}</strong>
                        {log.userRole && (
                          <small style={{ display: 'block', color: '#64748b' }}>
                            {log.userRole}
                          </small>
                        )}
                      </td>
                      <td>
                        <Badge tone={log.action.includes('fail') ? 'danger' : 'info'}>
                          {actionLabels[log.action] || log.action}
                        </Badge>
                      </td>
                      <td style={{ fontSize: '13px' }}>
                        <div>{log.entity}</div>
                        {log.entityId && (
                          <small style={{ color: '#64748b', wordBreak: 'break-all' }}>
                            {log.entityId}
                          </small>
                        )}
                      </td>
                      <td style={{ fontSize: '13px' }}>
                        <div>{log.reason || log.details || '—'}</div>
                        {log.details && log.reason && log.details !== log.reason && (
                          <small style={{ color: '#475569', display: 'block' }}>{log.details}</small>
                        )}
                      </td>
                      <td>
                        <Badge tone={isSuccess ? 'success' : 'danger'}>
                          {isSuccess ? 'ناجحة' : 'فشل / مرفوض'}
                        </Badge>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}

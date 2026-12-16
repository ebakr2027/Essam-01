import React, { useState, useEffect } from 'react'
import { Badge, Button, Field, Input, Panel, SectionTitle } from '../components.jsx'
import { storageAdapter } from '../storageAdapter.js'
import { COLLECTIONS } from '../backupMerge.js'
import { apiFetch } from '../apiClient.js'
import AndroidServerConnection from '../components/AndroidServerConnection.jsx'

export default function CentralServerSection({ db, notify, onRefreshAuth, storageMode, isServerOnline }) {
  const [serverHealth, setServerHealth] = useState(null)
  const [healthLoading, setHealthLoading] = useState(false)

  // Migration states
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [migrationPreview, setMigrationPreview] = useState(null)
  const [isMigrating, setIsMigrating] = useState(false)
  const [migrationSuccessStats, setMigrationSuccessStats] = useState(null)
  const [migrationError, setMigrationError] = useState('')

  // Legacy JSON to SQLite migration states
  const [isJsonAnalyzing, setIsJsonAnalyzing] = useState(false)
  const [jsonMigrationPreview, setJsonMigrationPreview] = useState(null)
  const [isJsonMigrating, setIsJsonMigrating] = useState(false)
  const [jsonMigrationSuccessStats, setJsonMigrationSuccessStats] = useState(null)
  const [jsonMigrationError, setJsonMigrationError] = useState('')

  // Central Backup states
  const [isExporting, setIsExporting] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const restoreFileRef = React.useRef(null)

  const checkHealth = async () => {
    setHealthLoading(true)
    try {
      const res = await apiFetch('/api/health', { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        setServerHealth(data)
      } else {
        setServerHealth({ status: 'error', error: `رمز الخطأ: ${res.status}` })
      }
    } catch (err) {
      setServerHealth({ status: 'offline', error: err.message })
    } finally {
      setHealthLoading(false)
    }
  }

  useEffect(() => {
    checkHealth()
  }, [])

  const handleModeChange = async (newMode) => {
    storageAdapter.setMode(newMode)
    notify(`تم تغيير وضع التخزين إلى: ${newMode === 'server' ? 'خادم مركزي' : 'محلي (متصفح)'}`)
    if (typeof onRefreshAuth === 'function') {
      await onRefreshAuth()
    }
  }

  const handlePreviewMigration = async () => {
    setIsAnalyzing(true)
    setMigrationError('')
    setMigrationSuccessStats(null)
    try {
      const preview = await storageAdapter.previewMigration()
      if (!preview.valid) {
        setMigrationError(preview.error || 'فشلت معاينة الترحيل.')
        notify(preview.error || 'فشلت معاينة الترحيل.', 'error')
      } else {
        setMigrationPreview(preview)
        notify('تمت معاينة ومطابقة السجلات بنجاح.')
      }
    } catch (err) {
      setMigrationError(err.message || 'حدث خطأ أثناء معاينة الترحيل.')
      notify(err.message, 'error')
    } finally {
      setIsAnalyzing(false)
    }
  }

  const handleCommitMigration = async () => {
    if (!window.confirm('هل أنت متأكد من رغبتك في اعتماد ترحيل السجلات إلى الخادم المركزي؟ سيتم أخذ نسخة احتياطية خادمة تلقائياً قبل الدمج.')) {
      return
    }

    setIsMigrating(true)
    setMigrationError('')
    try {
      const result = await storageAdapter.commitMigration()
      if (result.success) {
        setMigrationSuccessStats(result.stats)
        notify(`تم اعتماد الترحيل بنجاح! أضيف ${result.stats.addedCount} سجل جديد.`, 'success')
        if (typeof onRefreshAuth === 'function') {
          await onRefreshAuth()
        }
      } else {
        setMigrationError(result.error || 'فشل الترحيل.')
        notify(result.error || 'فشل الترحيل.', 'error')
      }
    } catch (err) {
      setMigrationError(err.message || 'حدث خطأ أثناء تنفيذ الترحيل.')
      notify(err.message, 'error')
    } finally {
      setIsMigrating(false)
    }
  }

  const handlePreviewJsonMigration = async () => {
    setIsJsonAnalyzing(true)
    setJsonMigrationError('')
    setJsonMigrationSuccessStats(null)
    try {
      const preview = await storageAdapter.previewJsonMigration()
      if (!preview.valid) {
        setJsonMigrationError(preview.error || preview.message || 'فشلت معاينة ترحيل ملفات JSON.')
        notify(preview.error || preview.message || 'فشلت معاينة ترحيل ملفات JSON.', 'error')
      } else {
        setJsonMigrationPreview(preview)
        notify('تمت معاينة ومطابقة سجلات ملفات JSON مع قاعدة بيانات SQLite بنجاح.')
      }
    } catch (err) {
      setJsonMigrationError(err.message || 'حدث خطأ أثناء معاينة ترحيل ملفات JSON.')
      notify(err.message, 'error')
    } finally {
      setIsJsonAnalyzing(false)
    }
  }

  const handleCommitJsonMigration = async () => {
    if (!window.confirm('هل أنت متأكد من رغبتك في اعتماد ترحيل السجلات من ملفات JSON إلى قاعدة بيانات SQLite المركزية؟ سيتم إنشاء نسخة أمان تلقائية قبل الدمج والتحقق الشامل بعد النقل.')) {
      return
    }

    setIsJsonMigrating(true)
    setJsonMigrationError('')
    try {
      const result = await storageAdapter.commitJsonMigration()
      if (result.success) {
        setJsonMigrationSuccessStats(result.stats)
        notify(`تم ترحيل ملفات JSON بنجاح إلى قاعدة بيانات SQLite! أضيف ${result.stats.addedCount} سجل جديد وتخطي ${result.stats.identicalCount} سجل متطابق.`, 'success')
        if (typeof onRefreshAuth === 'function') {
          await onRefreshAuth()
        }
      } else {
        setJsonMigrationError(result.error || 'فشل ترحيل ملفات JSON.')
        notify(result.error || 'فشل ترحيل ملفات JSON.', 'error')
      }
    } catch (err) {
      setJsonMigrationError(err.message || 'حدث خطأ أثناء تنفيذ ترحيل ملفات JSON.')
      notify(err.message, 'error')
    } finally {
      setIsJsonMigrating(false)
    }
  }

  const handleExportCentralBackup = async () => {
    setIsExporting(true)
    try {
      const backupData = await storageAdapter.exportBackup()
      const jsonStr = JSON.stringify(backupData, null, 2)
      const blob = new Blob([jsonStr], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      a.href = url
      a.download = `meat-factory-central-backup-${timestamp}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      notify('تم تصدير النسخة الاحتياطية المركزية بنجاح.')
    } catch (err) {
      notify('فشل تصدير النسخة الاحتياطية: ' + err.message, 'error')
    } finally {
      setIsExporting(false)
    }
  }

  const handleRestoreCentralFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (!window.confirm(`هل أنت متأكد من استرجاع النسخة الاحتياطية المركزية من الملف [${file.name}]؟ سيتم حفظ نسخة أمان تلقائية للبيانات الحالية قبل الاسترجاع.`)) {
      e.target.value = ''
      return
    }

    setIsRestoring(true)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const result = await storageAdapter.restoreBackup(parsed)
      if (result.success) {
        notify('تم استرجاع النسخة الاحتياطية المركزية بنجاح مع حفظ نسخة الأمان السابقة.', 'success')
        if (typeof onRefreshAuth === 'function') {
          await onRefreshAuth()
        }
      }
    } catch (err) {
      notify('فشل استرجاع النسخة الاحتياطية المركزية: ' + err.message, 'error')
    } finally {
      setIsRestoring(false)
      e.target.value = ''
    }
  }

  return (
    <div className="page-stack">
      <AndroidServerConnection onConnected={onRefreshAuth} />

      {/* Operating Mode and Server Connection Panel */}
      <Panel>
        <SectionTitle
          title="نمط التشغيل وحالة الخادم المركزي"
          subtitle="تحديد وجهة حفظ البيانات بين الخادم المشترك أو المتصفح المحلي"
        />

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: '16px',
          marginTop: '12px'
        }}>
          {/* Central Server Option */}
          <div style={{
            padding: '16px',
            borderRadius: '8px',
            border: `2px solid ${storageMode === 'server' ? '#0284c7' : '#e2e8f0'}`,
            background: storageMode === 'server' ? '#f0f9ff' : '#fff'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <strong style={{ fontSize: '15px' }}>🌐 خادم مركزي (شبكة المصنع LAN / سحابي)</strong>
              {storageMode === 'server' && <Badge tone="success">الوضع النشط حالياً</Badge>}
            </div>
            <p style={{ fontSize: '13px', color: '#475569', lineHeight: '1.6' }}>
              تخزين دائم مركزي في قاعدة بيانات الخادم. تظل البيانات محفوظة بعد إغلاق المتصفح أو إعادة تشغيل الأجهزة، وتتاح لكافة أجهزة وموازين المصنع المصرح بها في نفس الوقت.
            </p>
            <div style={{ marginTop: '12px', fontSize: '12px', color: '#64748b' }}>
              <div>• الحالة: {isServerOnline ? <b style={{ color: '#059669' }}>متصل بالخادم</b> : <b style={{ color: '#dc2626' }}>غير متصل</b>}</div>
              {serverHealth?.databaseEngine && <div>• محرك قاعدة البيانات: <b style={{ color: '#0284c7' }}>{serverHealth.databaseEngine}</b></div>}
              {serverHealth?.serverTime && <div>• وقت الخادم: {new Date(serverHealth.serverTime).toLocaleString('ar-EG')}</div>}
            </div>
            <div style={{ marginTop: '14px' }}>
              <Button
                variant={storageMode === 'server' ? 'primary' : 'outline'}
                type="button"
                onClick={() => handleModeChange('server')}
                disabled={storageMode === 'server'}
              >
                {storageMode === 'server' ? 'الخادم المركزي قيد الاستخدام' : 'تفعيل وضع الخادم المركزي'}
              </Button>
            </div>
          </div>

          {/* Local Storage Option */}
          <div style={{
            padding: '16px',
            borderRadius: '8px',
            border: `2px solid ${storageMode === 'local' ? '#f59e0b' : '#e2e8f0'}`,
            background: storageMode === 'local' ? '#fffbeb' : '#fff'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <strong style={{ fontSize: '15px' }}>💾 تخزين محلي على المتصفح (localStorage)</strong>
              {storageMode === 'local' && <Badge tone="warning">الوضع النشط حالياً</Badge>}
            </div>
            <p style={{ fontSize: '13px', color: '#475569', lineHeight: '1.6' }}>
              بيانات معزولة داخل هذا المتصفح فقط. مفيد للتطوير والاختبار التجريبي، أو عند انقطاع الشبكة تماماً كحل احتياطي مؤقت.
            </p>
            <div style={{ marginTop: '12px', fontSize: '12px', color: '#64748b' }}>
              <div>• التخزين: محلي داخل متصفح هذا الجهاز</div>
              <div>• المزامنة: غير مشتركة مع الأجهزة الأخرى</div>
            </div>
            <div style={{ marginTop: '14px' }}>
              <Button
                variant={storageMode === 'local' ? 'primary' : 'outline'}
                type="button"
                onClick={() => handleModeChange('local')}
                disabled={storageMode === 'local'}
              >
                {storageMode === 'local' ? 'الوضع المحلي قيد الاستخدام' : 'التحويل إلى التخزين المحلي'}
              </Button>
            </div>
          </div>
        </div>
      </Panel>

      {/* Safe Migration Panel */}
      <Panel>
        <SectionTitle
          title="الترحيل الآمن من المتصفح إلى الخادم المركزي"
          subtitle="فحص السجلات المحلية ومعاينتها واعتماد نقلها دون حذف المصدر القديم ودون تكرار"
        />

        <div className="backup-alert backup-alert-info" style={{ marginTop: '12px', marginBottom: '16px' }}>
          <span className="backup-alert-symbol">🛡️</span>
          <div>
            <b>ضمانات أمان الترحيل:</b>
            <ul style={{ margin: '4px 0 0 0', paddingRight: '20px', fontSize: '13px' }}>
              <li><b>عدم الحذف:</b> بيانات المتصفح الحالية (localStorage) تبقى كما هي دون أي حذف أو استبدال.</li>
              <li><b>نسخة احتياطية مسبقة:</b> يأخذ الخادم نسخة أمان كاملة قبل دمج أي سجلات واردة.</li>
              <li><b>إمكانية إعادة المحاولة:</b> خوارزمية الدمج تفحص المعرفات وتتخطى السجلات المتطابقة تلقائياً لتفادي أي تكرار.</li>
            </ul>
          </div>
        </div>

        {migrationError && (
          <div className="backup-alert backup-alert-danger" style={{ marginBottom: '14px' }}>
            <span className="backup-alert-symbol">⚠️</span>
            <div>{migrationError}</div>
          </div>
        )}

        {migrationSuccessStats && (
          <div className="backup-alert backup-alert-success" style={{ marginBottom: '14px' }}>
            <span className="backup-alert-symbol">✓</span>
            <div>
              <strong>اكتمل الترحيل بنجاح!</strong>
              <div>تمت إضافة {migrationSuccessStats.addedCount} سجل جديد، وتخطي {migrationSuccessStats.identicalCount} سجل متطابق دون تكرار.</div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <Button
            variant="primary"
            type="button"
            onClick={handlePreviewMigration}
            disabled={isAnalyzing || isMigrating}
          >
            {isAnalyzing ? 'جاري فحص السجلات...' : '🔍 فحص ومعاينة السجلات قبل الترحيل'}
          </Button>

          {migrationPreview && (
            <Button
              variant="success"
              type="button"
              onClick={handleCommitMigration}
              disabled={isMigrating || isAnalyzing}
            >
              {isMigrating ? 'جاري الترحيل الآمن...' : `🚀 اعتماد ترحيل (${migrationPreview.analysis?.totalToAdd || 0} سجل جديد)`}
            </Button>
          )}
        </div>

        {/* Migration Preview Breakdown Table */}
        {migrationPreview && (
          <div style={{ marginTop: '16px' }}>
            <div style={{
              display: 'flex',
              gap: '16px',
              padding: '12px 16px',
              background: '#f8fafc',
              borderRadius: '6px',
              border: '1px solid #e2e8f0',
              marginBottom: '14px',
              flexWrap: 'wrap'
            }}>
              <div>إجمالي السجلات للإضافة: <strong style={{ color: '#0284c7' }}>{migrationPreview.analysis?.totalToAdd || 0}</strong></div>
              <div>سجلات متطابقة (تخطي): <strong style={{ color: '#64748b' }}>{migrationPreview.analysis?.totalIdentical || 0}</strong></div>
              <div>تعارضات: <strong style={{ color: migrationPreview.analysis?.totalConflicts > 0 ? '#ef4444' : '#10b981' }}>{migrationPreview.analysis?.totalConflicts || 0}</strong></div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>مجموعة البيانات</th>
                    <th>في المتصفح (المحلي)</th>
                    <th>في الخادم المركزي</th>
                    <th>سجلات جديدة ستضاف</th>
                    <th>سجلات متطابقة</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {COLLECTIONS.map(col => {
                    const clientCount = migrationPreview.clientCounts?.[col.key] || 0
                    const serverCount = migrationPreview.serverCounts?.[col.key] || 0
                    const colAnalysis = migrationPreview.analysis?.collections?.[col.key]
                    const toAdd = colAnalysis?.toAdd?.length || 0
                    const identical = colAnalysis?.identical?.length || 0

                    return (
                      <tr key={col.key}>
                        <td><strong>{col.label}</strong></td>
                        <td>{clientCount}</td>
                        <td>{serverCount}</td>
                        <td style={{ color: toAdd > 0 ? '#0284c7' : '#64748b', fontWeight: toAdd > 0 ? 'bold' : 'normal' }}>
                          {toAdd > 0 ? `+${toAdd}` : '—'}
                        </td>
                        <td>{identical}</td>
                        <td>
                          {toAdd > 0 ? (
                            <Badge tone="info">جاهز للترحيل</Badge>
                          ) : clientCount === 0 ? (
                            <span style={{ color: '#94a3b8' }}>فارغ</span>
                          ) : (
                            <Badge tone="success">متطابق</Badge>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>

      {/* Legacy JSON Files to SQLite Migration Panel */}
      <Panel>
        <SectionTitle
          title="ترحيل ملفات JSON السابقة إلى قاعدة بيانات SQLite"
          subtitle="فحص ودمج ملفات meat_factory_db.json و audit_logs.json القديمة مع قاعدة بيانات SQLite دون حذف الملفات الأصلية"
        />

        <div className="backup-alert backup-alert-info" style={{ marginTop: '12px', marginBottom: '16px' }}>
          <span className="backup-alert-symbol">🗄️</span>
          <div>
            <b>ضمانات ترحيل ملفات الخادم إلى SQLite:</b>
            <ul style={{ margin: '4px 0 0 0', paddingRight: '20px', fontSize: '13px' }}>
              <li><b>عدم المساس بالملفات:</b> ملفات <code>meat_factory_db.json</code> و <code>audit_logs.json</code> تظل سليمة ومحفوظة بالكامل ولا تُحذف.</li>
              <li><b>نسخة احتياطية مسبقة:</b> يتم أخذ لقطة احتياطية كاملة من قاعدة بيانات SQLite قبل إدخال أي سجلات جديدة.</li>
              <li><b>التحقق الشامل بعد النقل:</b> يفحص النظام أعداد السجلات وسلامة المراجع، ولا يعتمد الترحيل إذا ظهر أي تعارض.</li>
            </ul>
          </div>
        </div>

        {jsonMigrationError && (
          <div className="backup-alert backup-alert-danger" style={{ marginBottom: '14px' }}>
            <span className="backup-alert-symbol">⚠️</span>
            <div>{jsonMigrationError}</div>
          </div>
        )}

        {jsonMigrationSuccessStats && (
          <div className="backup-alert backup-alert-success" style={{ marginBottom: '14px' }}>
            <span className="backup-alert-symbol">✓</span>
            <div>
              <strong>اكتمل ترحيل ملفات JSON إلى قاعدة بيانات SQLite بنجاح!</strong>
              <div>تمت إضافة {jsonMigrationSuccessStats.addedCount} سجل جديد، وتخطي {jsonMigrationSuccessStats.identicalCount} سجل متطابق دون تكرار.</div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
          <Button
            variant="outline"
            type="button"
            onClick={handlePreviewJsonMigration}
            disabled={isJsonAnalyzing || isJsonMigrating || !isServerOnline}
          >
            {isJsonAnalyzing ? 'جاري فحص ملفات JSON...' : '🔍 فحص ومعاينة ملفات JSON القديمة'}
          </Button>

          {jsonMigrationPreview && jsonMigrationPreview.valid && (
            <Button
              variant="primary"
              type="button"
              onClick={handleCommitJsonMigration}
              disabled={isJsonMigrating || !isServerOnline}
            >
              {isJsonMigrating ? 'جاري الترحيل والتحقق الذري...' : '⚡ اعتماد الترحيل إلى قاعدة بيانات SQLite'}
            </Button>
          )}
        </div>

        {jsonMigrationPreview && jsonMigrationPreview.valid && (
          <div style={{ marginTop: '16px' }}>
            <h4 style={{ margin: '0 0 10px 0', fontSize: '14px' }}>📊 نتائج مطابقة سجلات JSON مع SQLite:</h4>
            <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'right' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <th style={{ padding: '8px 12px' }}>مجموعة البيانات</th>
                    <th style={{ padding: '8px 12px' }}>في ملفات JSON</th>
                    <th style={{ padding: '8px 12px' }}>في قاعدة SQLite الحالية</th>
                    <th style={{ padding: '8px 12px' }}>سجلات جديدة للإضافة</th>
                    <th style={{ padding: '8px 12px' }}>سجلات متطابقة</th>
                    <th style={{ padding: '8px 12px' }}>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {COLLECTIONS.map(col => {
                    const jsonCount = jsonMigrationPreview.jsonCounts?.[col.key] || 0
                    const sqliteCount = jsonMigrationPreview.sqliteCounts?.[col.key] || 0
                    const toAdd = jsonMigrationPreview.analysis?.toAdd?.[col.key]?.length || 0
                    const identical = jsonMigrationPreview.analysis?.identical?.[col.key]?.length || 0

                    return (
                      <tr key={col.key} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 12px' }}><b>{col.label}</b></td>
                        <td style={{ padding: '8px 12px' }}>{jsonCount}</td>
                        <td style={{ padding: '8px 12px' }}>{sqliteCount}</td>
                        <td style={{ padding: '8px 12px', color: toAdd > 0 ? '#0284c7' : 'inherit' }}>
                          {toAdd > 0 ? `+${toAdd}` : '0'}
                        </td>
                        <td style={{ padding: '8px 12px' }}>{identical}</td>
                        <td style={{ padding: '8px 12px' }}>
                          {toAdd > 0 ? (
                            <Badge tone="info">جاهز للترحيل</Badge>
                          ) : jsonCount === 0 ? (
                            <span style={{ color: '#94a3b8' }}>فارغ</span>
                          ) : (
                            <Badge tone="success">متطابق</Badge>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {jsonMigrationPreview.auditLogsCount > 0 && (
              <div style={{ marginTop: '8px', fontSize: '12px', color: '#64748b' }}>
                • تم العثور على <b>{jsonMigrationPreview.auditLogsCount}</b> سجل تدقيق في <code>audit_logs.json</code> سيتم استيرادها تلقائياً إلى جدول التدقيق في SQLite.
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* Central Database Backup & Restore Panel */}
      <Panel>
        <SectionTitle
          title="النسخ الاحتياطي والاسترجاع المركزي"
          subtitle="حفظ واستعادة قاعدة البيانات المركزية مع التحقق الشامل والأمان الذري"
        />

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: '16px',
          marginTop: '14px'
        }}>
          <div className="backup-action-card">
            <div className="backup-action-icon">📥</div>
            <h3>تصدير نسخة كاملة من الخادم</h3>
            <p>تصدير ملف JSON متكامل يوثق تاريخ ومصدر وإصدار قاعدة البيانات المركزية.</p>
            <Button
              variant="primary"
              type="button"
              onClick={handleExportCentralBackup}
              disabled={isExporting}
            >
              {isExporting ? 'جاري التصدير...' : 'تصدير نسخة مركزية كاملة'}
            </Button>
          </div>

          <div className="backup-action-card">
            <div className="backup-action-icon">🔄</div>
            <h3>استرجاع نسخة احتياطية مركزية</h3>
            <p>استرجاع ذري ومحمي: فحص الملف والمراجع، أخذ نسخة أمان قبل التطبيق، والتراجع التلقائي عند أي خطأ.</p>
            <input
              type="file"
              ref={restoreFileRef}
              style={{ display: 'none' }}
              accept=".json,application/json"
              onChange={handleRestoreCentralFile}
            />
            <Button
              variant="outline"
              type="button"
              onClick={() => restoreFileRef.current?.click()}
              disabled={isRestoring}
            >
              {isRestoring ? 'جاري الاسترجاع والتحقق...' : '📂 اختيار ملف للاسترجاع المركزي'}
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  )
}

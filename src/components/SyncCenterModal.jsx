import React, { useState, useEffect } from 'react'
import { Modal, Button, Badge } from '../components.jsx'
import { storageAdapter } from '../storageAdapter.js'
import { getAllOperations, getConflicts } from '../offline/idbStorage.js'

export function SyncCenterModal({ isOpen, onClose, onSyncComplete }) {
  const [activeTab, setActiveTab] = useState('queue') // 'queue' | 'conflicts' | 'info'
  const [operations, setOperations] = useState([])
  const [conflicts, setConflicts] = useState([])
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncFeedback, setSyncFeedback] = useState(null)
  const [resolvingId, setResolvingId] = useState(null)
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [adjustQty, setAdjustQty] = useState('')

  const state = storageAdapter

  const refreshData = async () => {
    setLoading(true)
    try {
      const ops = await getAllOperations(50)
      setOperations(ops || [])
      const confs = await storageAdapter.fetchConflicts('needs_review')
      setConflicts(confs || [])
    } catch (err) {
      console.warn('Error refreshing sync modal data:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (isOpen) {
      refreshData()
      setSyncFeedback(null)
    }
  }, [isOpen])

  const handleSyncNow = async () => {
    setSyncing(true)
    setSyncFeedback(null)
    try {
      const res = await storageAdapter.syncPendingOperations()
      if (res.success) {
        setSyncFeedback({
          type: 'success',
          message: `اكتملت المزامنة بنجاح: تم اعتماد ${res.syncedCount || 0} عملية${res.conflictCount ? `، وهناك ${res.conflictCount} تعارض يحتاج مراجعة` : ''}.`
        })
        if (typeof onSyncComplete === 'function') {
          onSyncComplete(res.latestStore)
        }
      } else {
        setSyncFeedback({
          type: 'error',
          message: res.error || 'فشلت المزامنة. تأكد من إمكانية الوصول إلى خادم المصنع المركزي.'
        })
      }
      await refreshData()
    } catch (err) {
      setSyncFeedback({
        type: 'error',
        message: 'خطأ أثناء المزامنة: ' + err.message
      })
    } finally {
      setSyncing(false)
    }
  }

  const handleCheckConnection = async () => {
    setLoading(true)
    await storageAdapter.checkConnectionHealth()
    await refreshData()
    setLoading(false)
  }

  const handleResolveConflict = async (conflictId, action, opId = null) => {
    setResolvingId(conflictId)
    try {
      await storageAdapter.resolveConflict(conflictId, {
        action,
        notes: resolutionNotes,
        adjustedQuantity: action === 'adjust_quantity' ? Number(adjustQty) : null,
        opId
      })
      setSyncFeedback({
        type: 'success',
        message: 'تم تسجيل قرار التسوية واعتماده بنجاح.'
      })
      setResolutionNotes('')
      setAdjustQty('')
      await refreshData()
    } catch (err) {
      setSyncFeedback({
        type: 'error',
        message: 'فشلت تسوية التعارض: ' + err.message
      })
    } finally {
      setResolvingId(null)
    }
  }

  const getStatusLabel = (status) => {
    switch (status) {
      case 'pending': return { label: 'محلية بانتظار المزامنة', tone: 'warning' }
      case 'syncing': return { label: 'قيد المزامنة...', tone: 'info' }
      case 'synced': return { label: 'متزامنة مع الخادم', tone: 'success' }
      case 'conflict': return { label: 'تعارض مخزون', tone: 'danger' }
      default: return { label: status, tone: 'muted' }
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="مركز التشغيل المزدوج والمزامنة (Online / Offline)"
      wide={true}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            معرف الجهاز: <code style={{ direction: 'ltr', display: 'inline-block' }}>{state.deviceId || 'جاري التحميل...'}</code>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button variant="secondary" onClick={handleCheckConnection} disabled={loading || syncing}>
              🔄 فحص الاتصال
            </Button>
            <Button variant="primary" onClick={handleSyncNow} disabled={syncing || !state.isServerReachable}>
              {syncing ? 'جاري المزامنة...' : '⚡ مزامنة الآن'}
            </Button>
            <Button variant="text" onClick={onClose}>إغلاق</Button>
          </div>
        </div>
      }
    >
      <div className="sync-center-container">
        {/* Connection Diagnostics Cards */}
        <div className="sync-metrics-grid" style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '12px',
          marginBottom: '16px'
        }}>
          {/* Card 1: Server Status */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 'bold' }}>خادم المصنع المركزي</div>
            <div style={{ fontSize: '15px', fontWeight: 'bold', marginTop: '4px', color: state.isServerReachable ? '#10b981' : '#ef4444' }}>
              {state.isServerReachable ? '● متصل ومتاح (LAN)' : '○ غير متاح'}
            </div>
            <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
              {state.isServerReachable ? 'قاعدة بيانات SQLite مفعلة' : 'التطبيق يعمل على IndexedDB'}
            </div>
          </div>

          {/* Card 2: Internet Status */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 'bold' }}>شبكة الإنترنت الخارجية</div>
            <div style={{ fontSize: '15px', fontWeight: 'bold', marginTop: '4px', color: state.hasInternet ? '#10b981' : '#f59e0b' }}>
              {state.hasInternet ? '● الإنترنت متصل' : '○ منقطع (تشغيل محلي)'}
            </div>
            <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
              {state.isServerReachable && !state.hasInternet ? 'العمل مستمر عبر شبكة LAN للمصنع' : 'فحص الاتصال الخارجي'}
            </div>
          </div>

          {/* Card 3: Outbox Queue Counts */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 'bold' }}>طابور المزامنة</div>
            <div style={{ fontSize: '15px', fontWeight: 'bold', marginTop: '4px', color: state.pendingCount > 0 ? '#f59e0b' : '#10b981' }}>
              {state.pendingCount} معلقة | {state.conflictCount} تعارض
            </div>
            <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
              محفوظة في IndexedDB بأمان
            </div>
          </div>

          {/* Card 4: Last Sync */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 'bold' }}>آخر مزامنة ناجحة</div>
            <div style={{ fontSize: '13px', fontWeight: 'bold', marginTop: '4px', color: '#334155' }}>
              {state.lastSync ? new Date(state.lastSync).toLocaleString('ar-EG') : 'لم تتم بعد'}
            </div>
            <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
              الإصدار الحالي: rev-{state.currentRevision || 1}
            </div>
          </div>
        </div>

        {/* Feedback message */}
        {syncFeedback && (
          <div style={{
            padding: '10px 14px',
            borderRadius: '6px',
            marginBottom: '16px',
            fontSize: '13px',
            fontWeight: 'bold',
            background: syncFeedback.type === 'success' ? '#ecfdf5' : '#fef2f2',
            color: syncFeedback.type === 'success' ? '#065f46' : '#991b1b',
            border: `1px solid ${syncFeedback.type === 'success' ? '#a7f3d0' : '#fecaca'}`
          }}>
            {syncFeedback.message}
          </div>
        )}

        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: '8px', borderBottom: '2px solid #e2e8f0', marginBottom: '14px' }}>
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            style={{
              padding: '8px 16px',
              border: 'none',
              background: 'none',
              fontWeight: 'bold',
              fontSize: '13px',
              cursor: 'pointer',
              color: activeTab === 'queue' ? '#2563eb' : '#64748b',
              borderBottom: activeTab === 'queue' ? '2px solid #2563eb' : 'none',
              marginBottom: '-2px'
            }}
          >
            📋 طابور العمليات المحلية ({operations.filter(o => o.status === 'pending').length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('conflicts')}
            style={{
              padding: '8px 16px',
              border: 'none',
              background: 'none',
              fontWeight: 'bold',
              fontSize: '13px',
              cursor: 'pointer',
              color: activeTab === 'conflicts' ? '#dc2626' : '#64748b',
              borderBottom: activeTab === 'conflicts' ? '2px solid #dc2626' : 'none',
              marginBottom: '-2px'
            }}
          >
            ⚠️ تعارضات المخزون والتسوية ({conflicts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            style={{
              padding: '8px 16px',
              border: 'none',
              background: 'none',
              fontWeight: 'bold',
              fontSize: '13px',
              cursor: 'pointer',
              color: activeTab === 'info' ? '#2563eb' : '#64748b',
              borderBottom: activeTab === 'info' ? '2px solid #2563eb' : 'none',
              marginBottom: '-2px'
            }}
          >
            ℹ️ قواعد التشغيل والضمانات
          </button>
        </div>

        {/* Tab 1: Operations Queue */}
        {activeTab === 'queue' && (
          <div>
            {operations.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px', color: '#94a3b8', fontSize: '13px' }}>
                لا توجد عمليات محلية مسجلة حالياً في IndexedDB.
              </div>
            ) : (
              <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
                <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse', textAlign: 'right' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '8px' }}>معرف العملية</th>
                      <th style={{ padding: '8px' }}>الحركة والكيان</th>
                      <th style={{ padding: '8px' }}>المستخدم والجهاز</th>
                      <th style={{ padding: '8px' }}>الوقت</th>
                      <th style={{ padding: '8px' }}>إصدار الأساس</th>
                      <th style={{ padding: '8px' }}>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {operations.map(op => {
                      const st = getStatusLabel(op.status)
                      return (
                        <tr key={op.opId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                          <td style={{ padding: '8px', direction: 'ltr', fontFamily: 'monospace' }}>
                            {op.opId.slice(0, 14)}...
                          </td>
                          <td style={{ padding: '8px' }}>
                            <b>{op.action}</b> على <code>{op.entity}</code>
                            {op.description && <div style={{ color: '#64748b', fontSize: '11px' }}>{op.description}</div>}
                          </td>
                          <td style={{ padding: '8px' }}>
                            {op.username || 'مستخدم'}
                            <div style={{ color: '#94a3b8', fontSize: '10px', direction: 'ltr' }}>{op.deviceId?.slice(0, 10)}</div>
                          </td>
                          <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>
                            {new Date(op.timestamp).toLocaleTimeString('ar-EG')}
                          </td>
                          <td style={{ padding: '8px', textAlign: 'center' }}>
                            rev-{op.baseRevision || 1}
                          </td>
                          <td style={{ padding: '8px' }}>
                            <span style={{
                              padding: '2px 8px',
                              borderRadius: '4px',
                              fontSize: '11px',
                              fontWeight: 'bold',
                              background: st.tone === 'success' ? '#d1fae5' : st.tone === 'danger' ? '#fee2e2' : '#fef3c7',
                              color: st.tone === 'success' ? '#065f46' : st.tone === 'danger' ? '#991b1b' : '#92400e'
                            }}>
                              {st.label}
                            </span>
                            {op.syncError && (
                              <div style={{ color: '#dc2626', fontSize: '10px', marginTop: '2px' }}>{op.syncError}</div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Conflicts & Reconciliation */}
        {activeTab === 'conflicts' && (
          <div>
            {conflicts.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px', color: '#10b981', fontSize: '13px' }}>
                ✓ لا توجد أي تعارضات مخزون معلقة. جميع الحركات متوافقة تماماً.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '350px', overflowY: 'auto' }}>
                {conflicts.map(conf => (
                  <div key={conf.id || conf.conflictId} style={{
                    background: '#fff',
                    border: '1px solid #fca5a5',
                    borderRadius: '8px',
                    padding: '14px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontWeight: 'bold', color: '#b91c1c', fontSize: '13px' }}>
                        ⚠️ تعارض في {conf.entity} (سجل: {conf.recordId})
                      </span>
                      <span style={{ fontSize: '11px', color: '#64748b' }}>
                        {new Date(conf.createdAt || conf.timestamp).toLocaleString('ar-EG')}
                      </span>
                    </div>

                    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '8px 12px', fontSize: '12px', color: '#991b1b', marginBottom: '10px' }}>
                      <strong>سبب التعارض:</strong> {conf.reason}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '12px', marginBottom: '12px', background: '#f8fafc', padding: '8px', borderRadius: '6px' }}>
                      <div>
                        <strong>الحركة المدخلة محلياً (Offline):</strong>
                        <pre style={{ fontSize: '11px', direction: 'ltr', background: '#fff', padding: '6px', borderRadius: '4px', border: '1px solid #e2e8f0', maxHeight: '80px', overflow: 'auto' }}>
                          {JSON.stringify(conf.localData || conf.localOperation, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <strong>حالة الخادم المركزي الحالية:</strong>
                        <pre style={{ fontSize: '11px', direction: 'ltr', background: '#fff', padding: '6px', borderRadius: '4px', border: '1px solid #e2e8f0', maxHeight: '80px', overflow: 'auto' }}>
                          {JSON.stringify(conf.serverData || conf.serverState || 'غير متاح', null, 2)}
                        </pre>
                      </div>
                    </div>

                    {/* Resolution Action Controls */}
                    <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '10px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#334155' }}>مسار التسوية المعتمد:</span>

                      {conf.entity === 'dispatches' && (
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                          <input
                            type="number"
                            placeholder="الكمية المتاحة"
                            value={adjustQty}
                            onChange={e => setAdjustQty(e.target.value)}
                            style={{ width: '90px', padding: '4px 8px', fontSize: '12px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
                          />
                          <Button
                            variant="secondary"
                            onClick={() => handleResolveConflict(conf.id || conf.conflictId, 'adjust_quantity', conf.opId)}
                            disabled={resolvingId === (conf.id || conf.conflictId) || !adjustQty}
                          >
                            تعديل الكمية وصرف المتاح
                          </Button>
                        </div>
                      )}

                      <Button
                        variant="danger"
                        onClick={() => handleResolveConflict(conf.id || conf.conflictId, 'discard_operation', conf.opId)}
                        disabled={resolvingId === (conf.id || conf.conflictId)}
                      >
                        استبعاد الحركة وتوثيق الرفض
                      </Button>

                      {conf.entity === 'storePatch' && (
                        <Button
                          variant="secondary"
                          onClick={() => handleResolveConflict(conf.id || conf.conflictId, 'override_approved', conf.opId)}
                          disabled={resolvingId === (conf.id || conf.conflictId)}
                        >
                          اعتماد وإعادة تطبيق التغييرات المحلية
                        </Button>
                      )}

                      <input
                        type="text"
                        placeholder="ملاحظات التسوية والمسؤول..."
                        value={resolutionNotes}
                        onChange={e => setResolutionNotes(e.target.value)}
                        style={{ flex: 1, minWidth: '150px', padding: '4px 8px', fontSize: '12px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: System Guidelines */}
        {activeTab === 'info' && (
          <div style={{ fontSize: '13px', lineHeight: '1.6', color: '#334155' }}>
            <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '12px', marginBottom: '12px' }}>
              <h4 style={{ margin: '0 0 6px 0', color: '#1e40af' }}>📌 مبادئ سلامة المخزون والتشغيل المزدوج:</h4>
              <ul style={{ margin: 0, paddingRight: '20px' }}>
                <li><b>التشغيل المحلي للـ LAN:</b> عندما ينقطع الإنترنت الخارجي ولكن خادم المصنع يعمل، تستمر جميع الأجهزة في العمل مباشرة على الخادم المركزي وقاعدة SQLite دون أي انقطاع.</li>
                <li><b>وضع الأوفلاين التام:</b> عند تعطل شبكة المصنع، تنتقل الأجهزة فوراً إلى التخزين المحلي الدائم في <code>IndexedDB</code>، ولا تسقط العمليات عند إعادة تشغيل المتصفح أو الجهاز.</li>
                <li><b>حدود تنازع المخزون:</b> الأجهزة المنفصلة تماماً لا ترى الحجوزات أو الصرف الذي تم على أجهزة أخرى أثناء الانقطاع. لذلك لا يزعم النظام منع التعارض مقدماً، بل يحتفظ بكل حركة أُدخلت ويفحصها مركزياً عند عودة الاتصال.</li>
                <li><b>حظر الأرصدة السالبة:</b> إذا تعارضت كمية الصرف مع الرصيد المركزي الفعلي، تُوضع الحركة في قائمة «تحتاج مراجعة» للمسؤول، ولا تُعدم بصمت ولا يُسمح برصيد سالب.</li>
                <li><b>الأمان والعمليات الحساسة:</b> يُمنع تعديل المستخدمين أو الصلاحيات أو استرجاع النسخ الاحتياطية أثناء الانقطاع لضمان السلامة الرقابية.</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

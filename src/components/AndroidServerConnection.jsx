import React, { useState } from 'react'
import { apiFetch, getApiBaseUrl, isAndroidShell, setApiBaseUrl } from '../apiClient.js'

export default function AndroidServerConnection({ onConnected, compact = false }) {
  const [address, setAddress] = useState(() => getApiBaseUrl())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [isError, setIsError] = useState(false)

  if (!isAndroidShell()) return null

  const handleSaveAndCheck = async (event) => {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    setIsError(false)
    try {
      setApiBaseUrl(address)
      const response = await apiFetch('/api/health', { cache: 'no-store' })
      const health = await response.json().catch(() => ({}))
      if (!response.ok || health.status !== 'ok') {
        throw new Error(health.error || `لم يستجب الخادم بنجاح (رمز ${response.status}).`)
      }
      setMessage(`تم الاتصال بنجاح — ${health.factoryName || 'الخادم المركزي'}`)
      if (typeof onConnected === 'function') await onConnected()
    } catch (error) {
      setIsError(true)
      setMessage(error?.message || 'تعذر الاتصال بالخادم. راجع العنوان والشبكة وشهادة HTTPS.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="android-server-connection"
      aria-label="إعداد اتصال Android بالخادم المركزي"
      style={{
        border: compact ? '1px solid rgba(148,163,184,.32)' : '1px solid #cbd5e1',
        borderRadius: 10,
        padding: compact ? 14 : 16,
        marginBottom: compact ? 14 : 18,
        color: compact ? '#e2e8f0' : '#1e293b',
        background: compact ? 'rgba(15,23,42,.55)' : '#f8fafc'
      }}
    >
      <strong style={{ display: 'block', marginBottom: 6 }}>اتصال تطبيق Android بالخادم المركزي</strong>
      <p style={{ fontSize: 13, lineHeight: 1.6, margin: '0 0 10px', opacity: .9 }}>
        أدخل عنوان الخادم الآمن الذي يعمل عليه نظام المصنع. سيظل التطبيق يعمل بالبيانات المحفوظة على هذا الهاتف عند انقطاع الشبكة، ثم يزامن العمليات المعلقة عند عودة الاتصال.
      </p>
      <form onSubmit={handleSaveAndCheck} style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'minmax(0, 1fr) auto', gap: 8 }}>
        <input
          type="url"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          value={address}
          onChange={event => setAddress(event.target.value)}
          placeholder="https://server.example.com:3001"
          aria-label="عنوان الخادم المركزي"
          required
          style={{ minWidth: 0, width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 7, border: '1px solid #94a3b8', fontSize: 14, direction: 'ltr', textAlign: 'left' }}
        />
        <button type="submit" disabled={busy} style={{ border: 0, borderRadius: 7, padding: '9px 13px', color: '#fff', background: '#641c2b', fontWeight: 700, cursor: busy ? 'wait' : 'pointer', whiteSpace: 'nowrap' }}>
          {busy ? 'جارٍ الفحص…' : 'حفظ وفحص الاتصال'}
        </button>
      </form>
      <small style={{ display: 'block', marginTop: 8, opacity: .78 }}>
        استخدم عنوان HTTPS صالحًا ويمكن للهاتف الوصول إليه عبر شبكة المصنع أو الإنترنت.
      </small>
      {message && <div role="status" style={{ marginTop: 9, color: isError ? '#fca5a5' : (compact ? '#86efac' : '#166534'), fontSize: 13 }}>{message}</div>}
    </section>
  )
}

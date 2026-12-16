import React from 'react'

export function SyncStatusBadge({
  connectionState = 'server_online',
  pendingCount = 0,
  conflictCount = 0,
  isSyncing = false,
  onClick
}) {
  let badgeClass = 'sync-badge-online'
  let dotColor = '#10b981'
  let label = 'متصل بالخادم المركزي'
  let icon = '●'

  if (isSyncing) {
    badgeClass = 'sync-badge-syncing'
    dotColor = '#3b82f6'
    label = 'جاري المزامنة...'
    icon = '🔄'
  } else {
    switch (connectionState) {
      case 'server_online':
        badgeClass = 'sync-badge-online'
        dotColor = '#10b981'
        label = 'متصل بالخادم المركزي'
        icon = '●'
        break
      case 'lan_only':
        badgeClass = 'sync-badge-lan'
        dotColor = '#06b6d4'
        label = 'شبكة المصنع متصلة (بدون إنترنت)'
        icon = '🏢'
        break
      case 'offline_conflict':
        badgeClass = 'sync-badge-conflict'
        dotColor = '#ef4444'
        label = `تعارضات تحتاج مراجعة (${conflictCount})`
        icon = '⚠️'
        break
      case 'offline_pending':
        badgeClass = 'sync-badge-pending'
        dotColor = '#f59e0b'
        label = `يعمل Offline (معلق: ${pendingCount})`
        icon = '⏳'
        break
      case 'offline_idle':
      default:
        badgeClass = 'sync-badge-idle'
        dotColor = '#64748b'
        label = 'تعذر الاتصال (لا تغييرات)'
        icon = '○'
        break
    }
  }

  return (
    <button
      type="button"
      className={`sync-status-pill ${badgeClass}`}
      onClick={onClick}
      title="انقر لفتح مركز المزامنة وإدارة التشغيل المزدوج"
      aria-label={label}
    >
      <span className="sync-status-dot" style={{ color: dotColor }}>{icon}</span>
      <span className="sync-status-text">{label}</span>
      {pendingCount > 0 && (
        <span className="sync-status-count">{pendingCount}</span>
      )}
    </button>
  )
}

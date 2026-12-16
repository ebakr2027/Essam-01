import React, { useCallback, useEffect, useState } from 'react'
import { Button, Modal, Field, Input } from './components.jsx'
import { emptyStore, loadStore, saveStoreToStorage } from './lib.js'
import { updateStoreTransactional } from './operations.js'
import { registerServiceWorker, applyAppUpdate } from './registerServiceWorker.js'
import { isAndroidShell } from './apiClient.js'
import { storageAdapter } from './storageAdapter.js'
import { SyncStatusBadge } from './components/SyncStatusBadge.jsx'
import { SyncCenterModal } from './components/SyncCenterModal.jsx'
import AnimatedQualityLogo from './components/AnimatedQualityLogo.jsx'
import LoginScreen from './components/LoginScreen.jsx'
const Dashboard = React.lazy(() => import('./pages/Dashboard.jsx'))
const Settings = React.lazy(() => import('./pages/Settings.jsx'))
const RawReceiving = React.lazy(() => import('./pages/RawReceiving.jsx'))
const Quality = React.lazy(() => import('./pages/Quality.jsx'))
const RawInventory = React.lazy(() => import('./pages/RawInventory.jsx'))
const Products = React.lazy(() => import('./pages/Products.jsx'))
const Production = React.lazy(() => import('./pages/Production.jsx'))
const FinishedInventory = React.lazy(() => import('./pages/FinishedInventory.jsx'))
const Dispatch = React.lazy(() => import('./pages/Dispatch.jsx'))
const Traceability = React.lazy(() => import('./pages/Traceability.jsx'))

const modules = [
  { id: 'dashboard', label: 'لوحة التحكم', icon: '⌂', page: Dashboard, perm: 'read' },
  { id: 'settings', label: 'إعدادات النظام', icon: '⚙', page: Settings, perm: 'edit_master' },
  { id: 'receiving', label: 'استلام الخامات', icon: '↓', page: RawReceiving, perm: 'raw_receiving' },
  { id: 'quality', label: 'فحص الجودة', icon: '✓', page: Quality, perm: 'quality_qc' },
  { id: 'rawInventory', label: 'مخزن الخامات', icon: '▤', page: RawInventory, perm: 'read' },
  { id: 'products', label: 'المنتجات والوصفات', icon: '▦', page: Products, perm: 'read' },
  { id: 'production', label: 'أوامر التصنيع', icon: '⚙', page: Production, perm: 'production' },
  { id: 'finished', label: 'مخزن المنتج النهائي', icon: '▣', page: FinishedInventory, perm: 'read' },
  { id: 'dispatch', label: 'الصرف والتوزيع', icon: '↗', page: Dispatch, perm: 'dispatch' },
  { id: 'traceability', label: 'التتبع والاستدعاء', icon: '⌕', page: Traceability, perm: 'read' }
]

const moduleById = Object.fromEntries(modules.map(module => [module.id, module]))

const SETUP_PATH = '/setup'

function isSetupPath() {
  try {
    const path = window.location.pathname.replace(/\/+$/, '') || '/'
    return path === SETUP_PATH
  } catch {
    return false
  }
}

function leaveSetupPath() {
  try {
    if (isSetupPath()) window.history.replaceState(null, '', '/')
  } catch {}
}

const UI_ZOOM_STORAGE_KEY = 'ui_zoom_level'
const MIN_UI_ZOOM = 0.8
const MAX_UI_ZOOM = 1.3

function readUiZoomLevel() {
  try {
    const saved = Number(localStorage.getItem(UI_ZOOM_STORAGE_KEY))
    if (Number.isFinite(saved) && saved >= MIN_UI_ZOOM && saved <= MAX_UI_ZOOM) return saved
  } catch {}
  return 1
}

const sidebarGroups = [
  {
    id: 'purchasing',
    title: 'إدارة المشتريات',
    icon: '🛒',
    items: [
      { key: 'purchasing.receiving', label: 'تقرير استلام الخامات', moduleId: 'receiving', icon: '↓' },
      { key: 'purchasing.suppliers', label: 'دليل الموردين والخامات', moduleId: 'settings', params: { settingsTab: 'master' }, icon: '▦' }
    ]
  },
  {
    id: 'production',
    title: 'إدارة الإنتاج',
    icon: '⚙',
    items: [
      { key: 'production.recipes', label: 'تقرير المنتجات والوصفات', moduleId: 'products', icon: '▦' },
      { key: 'production.orders', label: 'تقرير أوامر التصنيع', moduleId: 'production', params: { productionStatus: 'all' }, icon: '⚙' },
      { key: 'production.completed', label: 'تقرير التشغيلات المكتملة', moduleId: 'production', params: { productionStatus: 'completed' }, icon: '✓' }
    ]
  },
  {
    id: 'quality',
    title: 'إدارة الجودة',
    icon: '✓',
    items: [
      { key: 'quality.incoming', label: 'تقرير فحص الخامات الواردة', moduleId: 'quality', params: { qualityTab: 'pending' }, icon: '✓' },
      { key: 'quality.returns', label: 'تقرير المرتجعات بالحجر الصحي', moduleId: 'quality', params: { qualityTab: 'returns' }, icon: '⚠' },
      { key: 'quality.rejected', label: 'تقرير الخامات المرفوضة', moduleId: 'quality', params: { qualityTab: 'rejected' }, icon: '×' },
      { key: 'quality.history', label: 'سجل قرارات الجودة', moduleId: 'quality', params: { qualityTab: 'history' }, icon: '◷' },
      { key: 'quality.forms', label: 'نماذج وسجلات الجودة', moduleId: 'quality', params: { qualityTab: 'forms' }, icon: '▤' }
    ]
  },
  {
    id: 'maintenance',
    title: 'إدارة الصيانة',
    icon: '🔧',
    items: [
      { key: 'maintenance.assets', label: 'سجل المعدات والأصول', icon: '▣', unavailable: true },
      { key: 'maintenance.preventive', label: 'خطة الصيانة الوقائية', icon: '◷', unavailable: true },
      { key: 'maintenance.faults', label: 'تقرير الأعطال وأوامر الإصلاح', icon: '⚠', unavailable: true }
    ]
  },
  {
    id: 'warehouses',
    title: 'إدارة المخازن',
    icon: '▤',
    items: [
      { key: 'warehouses.raw', label: 'تقرير أرصدة الخامات', moduleId: 'rawInventory', icon: '▤' },
      { key: 'warehouses.finished', label: 'تقرير مخزون المنتج النهائي', moduleId: 'finished', params: { finishedFilter: 'all' }, icon: '▣' },
      { key: 'warehouses.expiry', label: 'تقرير التشغيلات القريبة من الانتهاء', moduleId: 'finished', params: { finishedFilter: 'expiring' }, icon: '◷' },
      { key: 'warehouses.locations', label: 'المخازن ومواقع التخزين', moduleId: 'settings', params: { settingsTab: 'warehouses' }, icon: '⌖' }
    ]
  },
  {
    id: 'sales',
    title: 'إدارة المبيعات',
    icon: '↗',
    items: [
      { key: 'sales.dispatches', label: 'تقرير أذونات الصرف والتوزيع', moduleId: 'dispatch', params: { dispatchTab: 'dispatch' }, icon: '↗' },
      { key: 'sales.returns', label: 'تقرير مرتجعات العملاء', moduleId: 'dispatch', params: { dispatchTab: 'returns' }, icon: '↩' },
      { key: 'sales.traceability', label: 'تقرير التتبع والاستدعاء', moduleId: 'traceability', icon: '⌕' }
    ]
  },
  {
    id: 'accounting',
    title: 'إدارة الحسابات',
    icon: '▤',
    items: [
      { key: 'accounting.sales', label: 'ملخص المبيعات وأذونات الصرف', moduleId: 'dispatch', params: { dispatchTab: 'dispatch' }, icon: '↗' },
      { key: 'accounting.inventory', label: 'ملخص أرصدة المخزون', moduleId: 'finished', params: { finishedFilter: 'all' }, icon: '▣' },
      { key: 'accounting.ledger', label: 'تقارير المصروفات والتكاليف المالية', icon: '🔒', unavailable: true }
    ]
  },
  {
    id: 'hr',
    title: 'إدارة الموارد البشرية HR',
    icon: '👥',
    items: [
      { key: 'hr.staff', label: 'سجل العاملين والوظائف', icon: '👤', unavailable: true },
      { key: 'hr.attendance', label: 'تقرير الحضور والانصراف', icon: '◷', unavailable: true },
      { key: 'hr.leave-payroll', label: 'تقارير الإجازات والرواتب', icon: '▤', unavailable: true }
    ]
  }
]

function dateLabel() {
  return new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

function canAccessModule(mod, session, mode) {
  if (mode === 'local') return true
  if (!session) return false
  if (session.roleId === 'role-admin' || (session.permissions || []).includes('*')) return true
  if (mod.id === 'settings') {
    return (session.permissions || []).some(p => ['manage_users', 'backup_restore', 'view_audit', 'edit_master'].includes(p))
  }
  return (session.permissions || []).includes(mod.perm) || mod.perm === 'read'
}

export default function App() {
  const [db, setDb] = useState(loadStore)
  const [active, setActive] = useState('dashboard')
  const [activeMenuKey, setActiveMenuKey] = useState('home.dashboard')
  const [expandedNavGroups, setExpandedNavGroups] = useState(() => new Set())
  const [navParams, setNavParams] = useState(null)
  const [mobileNav, setMobileNav] = useState(false)
  const [isDrawerLayout, setIsDrawerLayout] = useState(() => {
    try { return isAndroidShell() || window.matchMedia('(max-width: 1200px)').matches } catch { return isAndroidShell() }
  })
  const [toast, setToast] = useState(null)
  const [isRefreshingData, setIsRefreshingData] = useState(false)
  const [zoomLevel, setZoomLevel] = useState(readUiZoomLevel)
  const [storageError, setStorageError] = useState(false)
  const [updateWaiting, setUpdateWaiting] = useState(null)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [isStandalone, setIsStandalone] = useState(() => isAndroidShell())
  const [showInstallGuide, setShowInstallGuide] = useState(false)
  // UI preference: sidebar collapsed on desktop (persisted locally, not in factory DB)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('ui_sidebar_collapsed') === 'true' } catch { return false }
  })
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem('ui_sidebar_collapsed', String(next)) } catch {}
      return next
    })
  }, [])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1200px)')
    const updateLayout = () => setIsDrawerLayout(isAndroidShell() || query.matches)
    updateLayout()
    if (query.addEventListener) query.addEventListener('change', updateLayout)
    else query.addListener(updateLayout)
    return () => {
      if (query.removeEventListener) query.removeEventListener('change', updateLayout)
      else query.removeListener(updateLayout)
    }
  }, [])

  // Auth & Storage state
  const [storageMode, setStorageMode] = useState(storageAdapter.mode)
  const [session, setSession] = useState(storageAdapter.session)
  const [isServerOnline, setIsServerOnline] = useState(true)
  const [connectionState, setConnectionState] = useState(storageAdapter.connectionState)
  const [pendingCount, setPendingCount] = useState(storageAdapter.pendingCount)
  const [conflictCount, setConflictCount] = useState(storageAdapter.conflictCount)
  const [isSyncing, setIsSyncing] = useState(storageAdapter.isSyncing)
  const [showSyncCenterModal, setShowSyncCenterModal] = useState(false)
  const [showLoginModal, setShowLoginModal] = useState(false)
  const [showBootstrapModal, setShowBootstrapModal] = useState(false)
  const [isSetupRoute, setIsSetupRoute] = useState(isSetupPath)
  const [activeUsers, setActiveUsers] = useState([])
  const [cachedOfflineSession, setCachedOfflineSession] = useState(null)

  // Login form state
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [rememberLogin, setRememberLogin] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [isLoggingIn, setIsLoggingIn] = useState(false)

  // Bootstrap form state
  const [bsUsername, setBsUsername] = useState('admin')
  const [bsName, setBsName] = useState('مدير المصنع')
  const [bsPassword, setBsPassword] = useState('')
  const [bsConfirmPass, setBsConfirmPass] = useState('')
  const [bsError, setBsError] = useState('')
  const [isBootstrapping, setIsBootstrapping] = useState(false)

  const notify = useCallback((message, tone = 'success') => {
    setToast({ message, tone, id: Date.now() })
    window.setTimeout(() => setToast(null), 3600)
  }, [])

  useEffect(() => {
    document.documentElement.style.zoom = String(zoomLevel)
    try { localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(zoomLevel)) } catch {}
  }, [zoomLevel])

  const changeZoom = useCallback((delta) => {
    setZoomLevel(current => {
      const next = Math.min(MAX_UI_ZOOM, Math.max(MIN_UI_ZOOM, Number((current + delta).toFixed(2))))
      try { localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(next)) } catch {}
      return next
    })
  }, [])

  const handleRefreshData = useCallback(async () => {
    if (isRefreshingData) return
    setIsRefreshingData(true)
    try {
      const status = await storageAdapter.checkStatus()
      setStorageMode(status.mode)
      setIsServerOnline(status.online)

      if (!status.authenticated) {
        if (status.online) setSession(null)
        throw new Error(status.online
          ? 'انتهت جلسة العمل. سجّل الدخول مجددًا لتحديث البيانات.'
          : 'الخادم غير متاح الآن؛ لم يتم تحديث البيانات.')
      }

      if (status.mode === 'server') {
        if (!status.online) {
          throw new Error('الخادم غير متاح الآن؛ لم يتم تحديث البيانات.')
        }
        if (storageAdapter.pendingCount > 0 || storageAdapter.conflictCount > 0) {
          throw new Error('توجد عمليات مزامنة معلقة. افتح مركز المزامنة وعالجها قبل تحديث البيانات.')
        }
        const latestStore = await storageAdapter.loadStore()
        setSession(status.session)
        setDb(latestStore)
        setStorageError(false)
        notify('تم تحديث البيانات من الخادم المركزي.')
        return
      }

      const localStore = await storageAdapter.loadStore()
      setDb(localStore || loadStore())
      setStorageError(false)
      notify('تم تحديث البيانات المحلية.')
    } catch (error) {
      notify(error?.message || 'تعذر تحديث البيانات.', 'error')
    } finally {
      setIsRefreshingData(false)
    }
  }, [isRefreshingData, notify])

  // Sync auth & storage status
  const refreshAuthAndStore = useCallback(async () => {
    try {
      const status = await storageAdapter.checkStatus()
      setStorageMode(status.mode)
      setIsServerOnline(status.online)
      setCachedOfflineSession(status.cachedOfflineSession || null)

      // Safely fetch public active users for login selection
      try {
        const users = await storageAdapter.getActiveUsers()
        setActiveUsers(Array.isArray(users) ? users : [])
      } catch (uErr) {
        console.warn('Failed to fetch active users:', uErr.message)
      }

      if (status.mode === 'server') {
        if (status.bootstrapNeeded) {
          setShowBootstrapModal(true)
          setSession(null)
          // Canonical URL for the first-run setup screen.
          if (!isSetupPath()) {
            try { window.history.replaceState(null, '', SETUP_PATH) } catch {}
          }
          setIsSetupRoute(true)
          return
        }
        setShowBootstrapModal(false)
        // Setup already completed: /setup is no longer a valid screen, go home.
        if (isSetupPath()) {
          leaveSetupPath()
          setIsSetupRoute(false)
        }

        if (!status.authenticated) {
          setSession(null)
          return
        }
        setSession(status.session)

        // Load active store from server
        const serverStore = await storageAdapter.loadStore()
        setDb(serverStore)
      } else {
        setShowBootstrapModal(false)
        if (isSetupPath()) {
          leaveSetupPath()
          setIsSetupRoute(false)
        }
        if (!status.authenticated) {
          setSession(null)
          return
        }
        setSession(status.session || {
          userId: 'local-user',
          username: 'local',
          name: 'نسخة تجريبية (تخزين محلي)',
          roleId: 'role-admin',
          roleName: 'تخزين محلي مستقل (المتصفح)',
          permissions: ['*'],
          isLocalMode: true
        })
        const localStore = await storageAdapter.loadStore()
        setDb(localStore || loadStore())
      }
    } catch (err) {
      console.warn('Refresh auth error:', err.message)
      if (err.message.includes('جلسة العمل منتهية') || err.message.includes('غير مصرح') || err.message.includes('غير مسجل')) {
        setSession(null)
      }
    }
  }, [])

  useEffect(() => {
    const syncSetupRoute = () => setIsSetupRoute(isSetupPath())
    window.addEventListener('popstate', syncSetupRoute)
    return () => window.removeEventListener('popstate', syncSetupRoute)
  }, [])

  useEffect(() => {
    refreshAuthAndStore()
    const unsubscribe = storageAdapter.subscribe(state => {
      setStorageMode(state.mode)
      setSession(state.session)
      setIsServerOnline(state.isOnline)
      if (state.connectionState) setConnectionState(state.connectionState)
      if (state.pendingCount !== undefined) setPendingCount(state.pendingCount)
      if (state.conflictCount !== undefined) setConflictCount(state.conflictCount)
      if (state.isSyncing !== undefined) setIsSyncing(state.isSyncing)
    })
    return () => unsubscribe()
  }, [refreshAuthAndStore])

  useEffect(() => {
    // Register Service Worker in production with update listener
    registerServiceWorker({
      onUpdateAvailable: (worker) => {
        setUpdateWaiting(worker)
      }
    })

    // Listen for PWA installation prompt (Chrome, Edge)
    const handlePrompt = (e) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', handlePrompt)

    // Listen for successful installation completion
    const handleAppInstalled = () => {
      setInstallPrompt(null)
      setIsStandalone(true)
      setShowInstallGuide(false)
      notify('تم اكتمال تثبيت تطبيق مصنع البكر بنجاح!')
    }
    window.addEventListener('appinstalled', handleAppInstalled)

    // Check standalone display mode
    const checkStandalone = () => {
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true
      setIsStandalone(Boolean(standalone))
    }
    checkStandalone()

    const media = window.matchMedia('(display-mode: standalone)')
    if (media.addEventListener) {
      media.addEventListener('change', checkStandalone)
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
      if (media.removeEventListener) {
        media.removeEventListener('change', checkStandalone)
      }
    }
  }, [notify])

  // Central & Local Commit store: delegates to active storage provider
  const commitStore = useCallback(async (candidate, auditMeta = null) => {
    if (storageMode === 'server') {
      try {
        const meta = {
          userId: session?.userId || 'unknown',
          username: session?.name || session?.username || 'مستخدم',
          userRole: session?.roleId || '',
          ...auditMeta
        }
        const res = await storageAdapter.saveStore(candidate, meta)
        setDb(res.store)
        setStorageError(false)
        return { success: true, store: res.store }
      } catch (err) {
        setStorageError(true)
        const errorMsg = err.message || 'فشل حفظ التعديلات على الخادم المركزي.'
        notify(errorMsg, 'error')
        return { success: false, error: errorMsg }
      }
    } else {
      // Local storage transactional update
      const res = updateStoreTransactional(db, candidate)
      if (res.success) {
        setDb(res.store)
        setStorageError(false)
        return res
      } else {
        setStorageError(true)
        const errorMsg = res.error || 'تعذر حفظ البيانات في تخزين المتصفح (localStorage).'
        notify('فشل حفظ البيانات: ' + errorMsg, 'error')
        return res
      }
    }
  }, [db, storageMode, session, notify])

  // Transactional state updater
  const update = useCallback((updater, auditMeta = null) => {
    let nextCandidate
    if (typeof updater === 'function') {
      nextCandidate = updater(db)
    } else {
      nextCandidate = updater
    }

    if (!nextCandidate) {
      return { success: false, error: 'لم يتم تقديم بيانات جديدة للحفظ.' }
    }

    return commitStore(nextCandidate, auditMeta)
  }, [db, commitStore])

  const replaceStore = useCallback(imported => {
    return commitStore(imported, {
      action: 'store_replace',
      entity: 'database',
      entityId: 'full_store',
      reason: 'استبدال كامل لقاعدة البيانات'
    })
  }, [commitStore])

  const navigate = useCallback((id, params = null, menuKey = null) => {
    setActive(id)
    const matchingEntry = sidebarGroups.flatMap(group => group.items.map(item => ({ ...item, groupId: group.id })))
      .find(item => item.moduleId === id && !item.unavailable)
    const resolvedMenuKey = menuKey || matchingEntry?.key || (id === 'settings' ? 'system.settings' : 'home.dashboard')
    setActiveMenuKey(resolvedMenuKey)
    const resolvedGroup = sidebarGroups.find(group => group.items.some(item => item.key === resolvedMenuKey))
    if (resolvedGroup) {
      setExpandedNavGroups(previous => new Set([...previous, resolvedGroup.id]))
    }
    setNavParams(params ? { ...params } : null)
    setMobileNav(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const toggleNavGroup = useCallback(groupId => {
    setExpandedNavGroups(previous => {
      const next = new Set(previous)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }, [])

  const clearNavParams = useCallback(() => {
    setNavParams(null)
  }, [])

  const handleLoginSubmit = async (credentials) => {
    let user = loginUsername
    let pass = loginPassword
    let rem = rememberLogin
    if (credentials && credentials.username !== undefined) {
      user = credentials.username
      pass = credentials.password
      rem = credentials.remember
    }
    setLoginError('')
    setIsLoggingIn(true)
    try {
      await storageAdapter.login(user, pass, rem)
      setLoginPassword('')
      setLoginError('')
      notify('تم تسجيل الدخول بنجاح.')
      await refreshAuthAndStore()
    } catch (err) {
      setLoginError(err.message || 'فشل تسجيل الدخول. يرجى التحقق من صحة اسم المستخدم وكلمة المرور.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  const handleBootstrapSubmit = async (e) => {
    e.preventDefault()
    setBsError('')
    if (bsPassword !== bsConfirmPass) {
      return setBsError('كلمتا المرور غير متطابقتين.')
    }
    if (bsPassword.length < 8) {
      return setBsError('كلمة المرور يجب ألا تقل عن 8 خانات.')
    }

    setIsBootstrapping(true)
    try {
      await storageAdapter.bootstrapAdmin({
        username: bsUsername,
        name: bsName,
        password: bsPassword
      })
      setBsPassword('')
      setBsConfirmPass('')
      setShowBootstrapModal(false)
      if (isSetupPath()) {
        leaveSetupPath()
        setIsSetupRoute(false)
      }
      notify('تمت تهيئة حساب مدير النظام بنجاح.')
      await refreshAuthAndStore()
    } catch (err) {
      setBsError(err.message || 'فشلت عملية التهيئة.')
    } finally {
      setIsBootstrapping(false)
    }
  }

  const handleLogout = async () => {
    try {
      await storageAdapter.logout()
    } catch (err) {
      console.warn('Logout error:', err)
    }
    setSession(null)
    setCachedOfflineSession(null)
    setStorageMode('server')
    setLoginPassword('')
    setLoginError('')
    notify('تم إنهاء الجلسة والعودة لشاشة الدخول بنجاح.')
    try {
      const users = await storageAdapter.getActiveUsers()
      setActiveUsers(Array.isArray(users) ? users : [])
    } catch (uErr) {
      console.warn('Failed to refresh active users on logout:', uErr.message)
    }
  }

  const handleSwitchToLocal = async () => {
    try {
      const localSess = await storageAdapter.enterLocalMode()
      setStorageMode('local')
      setSession(localSess)
      const localDb = await storageAdapter.loadStore()
      setDb(localDb || loadStore())
      notify('تم الدخول إلى وضع التخزين المحلي المستقل (تخزين المتصفح فقط).')
    } catch (err) {
      notify('تعذر التبديل إلى الوضع المحلي: ' + err.message, 'error')
    }
  }

  const handleResumeOffline = async (cachedSess) => {
    try {
      const sess = await storageAdapter.resumeOfflineSession(cachedSess)
      if (sess) {
        setSession(sess)
        setCachedOfflineSession(null)
        notify(`تم تأكيد متابعة العمل دون اتصال للمستخدم: ${sess.name || sess.username}`)
        const localOrCachedStore = await storageAdapter.loadStore()
        if (localOrCachedStore) setDb(localOrCachedStore)
      }
    } catch (err) {
      notify('تعذر استئناف الجلسة دون اتصال: ' + err.message, 'error')
    }
  }

  const handleInstallClick = async () => {
    if (!installPrompt) {
      setShowInstallGuide(true)
      return
    }

    try {
      await installPrompt.prompt()
      const { outcome } = await installPrompt.userChoice
      if (outcome === 'accepted') {
        notify('تم قبول التثبيت بنجاح!')
      } else {
        notify('تم إلغاء التثبيت. يمكنك التثبيت لاحقًا من قائمة المتصفح.', 'warning')
      }
    } catch (err) {
      console.warn('Install prompt error:', err)
      setShowInstallGuide(true)
    } finally {
      setInstallPrompt(null)
    }
  }

  // Filter modules according to active user permissions
  const allowedModules = modules.filter(item => canAccessModule(item, session, storageMode))
  const current = allowedModules.find(item => item.id === active) || allowedModules[0] || modules[0]
  const Page = current.page
  const visibleSidebarGroups = sidebarGroups
    .map(group => ({
      ...group,
      items: group.items.filter(item => item.unavailable || canAccessModule(moduleById[item.moduleId], session, storageMode))
    }))
    .filter(group => group.items.length > 0)
  const visibleSidebarItems = visibleSidebarGroups.flatMap(group => group.items)
  const activeSidebarItem = visibleSidebarItems.find(item => item.key === activeMenuKey)

  const pageProps = {
    db,
    update,
    notify,
    onNavigate: navigate,
    navParams,
    clearNavParams,
    replaceStore,
    commitStore,
    currentUser: session?.name || session?.username || 'المستخدم',
    currentSession: session,
    storageMode,
    isServerOnline,
    onRefreshAuth: refreshAuthAndStore,
    installPrompt,
    isStandalone,
    onShowInstallGuide: () => setShowInstallGuide(true),
    onInstallApp: handleInstallClick
  }

  // If no active session, render the full-screen LoginScreen or Initial Bootstrap Setup
  if (!session) {
    if (isSetupRoute && !showBootstrapModal) {
      // /setup was opened while the auth status is still loading (or setup is
      // already done and we are redirecting home) — show a neutral loader
      // instead of flashing the login form.
      return (
        <div className="tqf-bootstrap-wrapper" dir="rtl" style={{ minHeight: '100vh', background: '#0a1d24', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#cfe8ef', fontFamily: 'inherit' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '28px', marginBottom: '10px' }}>⏳</div>
            <div>جارٍ التحقق من حالة التهيئة...</div>
          </div>
        </div>
      )
    }
    if (showBootstrapModal) {
      return (
        <div className="tqf-bootstrap-wrapper" dir="rtl" style={{ minHeight: '100vh', background: '#0a1d24', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Modal
            isOpen={true}
            onClose={() => {}}
            title="🛡️ تهيئة مسؤول النظام الأول (Initial Admin Setup)"
            footer={
              <Button
                type="submit"
                form="bootstrap-admin-form"
                variant="primary"
                disabled={isBootstrapping}
              >
                {isBootstrapping ? 'جاري التهيئة...' : 'إنشاء حساب المسؤول وبدء النظام'}
              </Button>
            }
          >
            <form id="bootstrap-admin-form" onSubmit={handleBootstrapSubmit}>
              <div className="backup-alert backup-alert-info" style={{ marginBottom: '14px' }}>
                <span className="backup-alert-symbol">ℹ️</span>
                <div>
                  <b>التهيئة الأمنية الأولى للنظام:</b>
                  <div>
                    قاعدة البيانات المركزية جديدة ولا تحتوي على مستخدمين حتى الآن.
                    قم بإنشاء حساب مسؤول النظام الأول بكلمة مرور خاصة بك لحماية بيانات المصنع.
                    (لا توجد كلمات مرور افتراضية مسبقة لضمان الأمان).
                  </div>
                </div>
              </div>

              {bsError && (
                <div className="backup-alert backup-alert-danger" style={{ marginBottom: '12px' }}>
                  <span className="backup-alert-symbol">⚠️</span>
                  <div>{bsError}</div>
                </div>
              )}

              <Field label="اسم المستخدم للدخول (Username)" required>
                <Input
                  value={bsUsername}
                  onChange={e => setBsUsername(e.target.value)}
                  placeholder="مثال: admin"
                  required
                  autoFocus
                />
              </Field>

              <Field label="الاسم الكامل للمسؤول" required>
                <Input
                  value={bsName}
                  onChange={e => setBsName(e.target.value)}
                  placeholder="مثال: مدير عام المصنع"
                  required
                />
              </Field>

              <div className="two-fields">
                <Field label="كلمة المرور (8 خانات كحد أدنى)" required>
                  <Input
                    type="password"
                    value={bsPassword}
                    onChange={e => setBsPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                  />
                </Field>
                <Field label="تأكيد كلمة المرور" required>
                  <Input
                    type="password"
                    value={bsConfirmPass}
                    onChange={e => setBsConfirmPass(e.target.value)}
                    placeholder="••••••••"
                    required
                  />
                </Field>
              </div>
            </form>
          </Modal>
        </div>
      )
    }

    return (
      <div className="app-login-root" dir="rtl">
        <LoginScreen
          activeUsers={activeUsers}
          isServerOnline={isServerOnline}
          connectionState={connectionState}
          cachedOfflineSession={cachedOfflineSession}
          onResumeOffline={handleResumeOffline}
          isLoggingIn={isLoggingIn}
          loginError={loginError}
          onLogin={handleLoginSubmit}
          onClearError={() => setLoginError('')}
          onSwitchToLocal={handleSwitchToLocal}
          onServerConnected={refreshAuthAndStore}
        />
        {toast && (
          <div className={'toast toast-' + toast.tone} role="status">
            <span>{toast.tone === 'error' ? '!' : '✓'}</span>
            {toast.message}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className={'app-shell' + (sidebarCollapsed ? ' sidebar-is-collapsed' : '') + (isDrawerLayout ? ' drawer-navigation' : '')} dir="rtl">
      {/* PWA Update Banner */}
      {updateWaiting && (
        <div className="pwa-update-banner no-print" role="alert">
          <div className="pwa-update-info">
            <span className="pwa-update-icon">⚡</span>
            <div>
              <strong>يتوفر إصدار جديد من نظام مصنع البكر</strong>
              <small>اضغط تحديث الآن لتطبيق أحدث ملفات التطبيق فورًا</small>
            </div>
          </div>
          <div className="pwa-update-actions">
            <button className="button button-primary" onClick={() => applyAppUpdate(updateWaiting)}>
              تحديث الآن
            </button>
            <button className="button button-outline" onClick={() => setUpdateWaiting(null)}>
              لاحقًا
            </button>
          </div>
        </div>
      )}

      {mobileNav && <button className="mobile-backdrop" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة" />}

      {/* ==================== SIDEBAR ==================== */}
      <aside
        className={'sidebar ' + (mobileNav ? 'sidebar-open' : '') + (sidebarCollapsed ? ' sidebar-collapsed' : '')}
        aria-hidden={isDrawerLayout ? !mobileNav : sidebarCollapsed}
      >
        {/* ---- Compact Header: brand + live status + close (mobile) ---- */}
        <div className="brand">
          <div className="brand-mark brand-quality-logo"><AnimatedQualityLogo /></div>
          <div className="brand-copy">
            <strong>{db.settings?.factoryName || 'مصنع البكر'}</strong>
            <span
              className="brand-status-chip"
              title={storageMode === 'server' ? (isServerOnline ? 'متصل بالخادم المركزي' : 'غير متصل بالخادم') : 'تخزين محلي بالمتصفح'}
            >
              <i className="live-dot" style={{ background: storageMode === 'server' ? (isServerOnline ? '#10b981' : '#f59e0b') : '#38bdf8' }} />
              <small>
                {storageMode === 'server'
                  ? (isServerOnline ? 'خادم مركزي متصل' : 'خادم غير متصل')
                  : (isStandalone ? 'تطبيق مثبت (PWA)' : 'بيانات محلية')}
              </small>
            </span>
          </div>
          <button
            type="button"
            className="sidebar-close"
            onClick={() => {
              if (isDrawerLayout) setMobileNav(false)
              else toggleSidebar()
            }}
            aria-label="إخفاء القائمة الجانبية"
            title="إخفاء القائمة الجانبية"
          >×</button>
        </div>

        {/* ==================== NAVIGATION (flex:1, scrollable) ==================== */}
        <nav className="side-nav" aria-label="القائمة الرئيسية">
          <div className="nav-group nav-utility-group">
            <div className="nav-group-title">الرئيسية</div>
            <button
              type="button"
              className={'nav-item ' + (activeMenuKey === 'home.dashboard' ? 'nav-active' : '')}
              onClick={() => navigate('dashboard', null, 'home.dashboard')}
            >
              <span className="nav-icon">{moduleById.dashboard.icon}</span>
              <span>لوحة التحكم</span>
            </button>
          </div>

          {visibleSidebarGroups.map(group => {
            const isOpen = expandedNavGroups.has(group.id)
            const hasActiveItem = group.items.some(item => item.key === activeMenuKey)
            return (
              <section className="nav-group" key={group.id}>
                <button
                  type="button"
                  className={'nav-group-toggle ' + (isOpen ? 'nav-group-open ' : '') + (hasActiveItem ? 'nav-group-has-active' : '')}
                  onClick={() => toggleNavGroup(group.id)}
                  aria-expanded={isOpen}
                >
                  <span className="nav-group-icon" aria-hidden="true">{group.icon}</span>
                  <span>{group.title}</span>
                  <span className="nav-group-chevron" aria-hidden="true">⌄</span>
                </button>
                {isOpen && (
                  <div className="nav-group-items">
                    {group.items.map(item => {
                      if (item.unavailable) {
                        return (
                          <button
                            key={item.key}
                            type="button"
                            className="nav-item nav-item-disabled"
                            disabled
                            title="هذه التقارير تحتاج إلى إضافة بيانات وشاشة خاصة بالإدارة"
                          >
                            <span className="nav-icon">{item.icon}</span>
                            <span className="nav-item-label">{item.label}</span>
                            <small className="nav-soon-label">قريبًا</small>
                          </button>
                        )
                      }
                      const module = moduleById[item.moduleId]
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className={'nav-item ' + (activeMenuKey === item.key ? 'nav-active' : '')}
                          onClick={() => navigate(item.moduleId, item.params, item.key)}
                        >
                          <span className="nav-icon">{item.icon || module.icon}</span>
                          <span className="nav-item-label">{item.label}</span>
                          {item.moduleId === 'quality' && item.params?.qualityTab === 'pending' && db.rawLots?.filter(lot => lot.status === 'pending_qc').length > 0 && (
                            <i className="nav-count">{db.rawLots.filter(lot => lot.status === 'pending_qc').length}</i>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}

          {canAccessModule(moduleById.settings, session, storageMode) && (
            <div className="nav-group nav-utility-group nav-system-group">
              <div className="nav-group-title">إدارة النظام</div>
              <button
                type="button"
                className={'nav-item ' + (activeMenuKey === 'system.settings' ? 'nav-active' : '')}
                onClick={() => navigate('settings', null, 'system.settings')}
              >
                <span className="nav-icon">{moduleById.settings.icon}</span>
                <span>إعدادات النظام</span>
              </button>
            </div>
          )}
        </nav>

        {/* ---- Sidebar Footer (Compact & Collapsible) ---- */}
        <div className="sidebar-bottom">
          {!isStandalone && (
            <details className="sidebar-pwa-accordion no-print">
              <summary className="sidebar-pwa-summary">
                <span className="pwa-summary-title">
                  <span aria-hidden="true">📲</span>
                  <span>تثبيت التطبيق (PWA)</span>
                </span>
                <span className="pwa-summary-chevron" aria-hidden="true">▾</span>
              </summary>
              <div className="sidebar-pwa-content">
                <small>تثبيت النظام على جهازك للتشغيل السريع والدعم دون اتصال.</small>
                {installPrompt ? (
                  <button type="button" className="sidebar-pwa-action-btn" onClick={handleInstallClick}>
                    تثبيت الآن
                  </button>
                ) : (
                  <button type="button" className="sidebar-pwa-action-btn" onClick={() => setShowInstallGuide(true)}>
                    عرض إرشادات التثبيت
                  </button>
                )}
              </div>
            </details>
          )}

          {isStandalone && (
            <div className="pwa-installed-tag no-print">
              <span>✓</span>
              <span>تطبيق PWA مثبت</span>
            </div>
          )}

          <div className="sidebar-version">
            <span title={storageMode === 'server' ? 'الحفظ تلقائي ومباشر بالخادم المركزي' : 'البيانات محفوظة محليًا بالمتصفح'}>
              {storageMode === 'server' ? '🗄️ خادم مركزي' : '💾 بيانات محلية'}
            </span>
            <span>v1.3</span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar no-print">
          <div className="topbar-leading">
            {/* Mobile: open drawer. Desktop: toggle collapse */}
            <button
              className="menu-trigger menu-trigger-mobile"
              onClick={() => setMobileNav(true)}
              aria-label="فتح القائمة"
              aria-expanded={mobileNav}
            >☰</button>
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? 'إظهار القائمة الجانبية (توسيع مساحة العمل)' : 'إخفاء القائمة الجانبية (توسيع مساحة العمل)'}
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? 'إظهار القائمة الجانبية (توسيع مساحة العمل)' : 'إخفاء القائمة الجانبية (توسيع مساحة العمل)'}
            >
              {sidebarCollapsed ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <line x1="15" y1="3" x2="15" y2="21" />
                  <polyline points="10 9 7 12 10 15" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <line x1="15" y1="3" x2="15" y2="21" />
                  <polyline points="8 9 11 12 8 15" />
                </svg>
              )}
            </button>
            <div className="breadcrumb"><span>مصنع البكر</span><i>/</i><b>{activeSidebarItem?.label || current.label}</b></div>
          </div>
          <div className="topbar-trailing">
            {/* Dual Online/Offline Operation Badge */}
            <SyncStatusBadge
              connectionState={storageMode === 'local' ? 'server_online' : connectionState}
              pendingCount={pendingCount}
              conflictCount={conflictCount}
              isSyncing={isSyncing}
              onClick={() => setShowSyncCenterModal(true)}
            />

            <div className="topbar-display-controls" role="group" aria-label="أدوات تحديث وعرض البرنامج">
              <button
                type="button"
                className="topbar-display-button topbar-refresh-button"
                onClick={handleRefreshData}
                disabled={isRefreshingData}
                title="تحديث البيانات من الخادم أو التخزين المحلي"
                aria-label="تحديث بيانات البرنامج"
              >
                <span className={'topbar-refresh-icon' + (isRefreshingData ? ' is-refreshing' : '')} aria-hidden="true">↻</span>
                <span className="topbar-display-label">{isRefreshingData ? 'جارٍ التحديث' : 'تحديث البيانات'}</span>
              </button>
              <button
                type="button"
                className="topbar-display-button topbar-zoom-button"
                onClick={() => changeZoom(-0.1)}
                disabled={zoomLevel <= MIN_UI_ZOOM}
                title="تصغير الواجهة"
                aria-label={`تصغير الواجهة؛ الحجم الحالي ${Math.round(zoomLevel * 100)} بالمئة`}
              >−</button>
              <span className="topbar-zoom-value" aria-live="polite">{Math.round(zoomLevel * 100)}%</span>
              <button
                type="button"
                className="topbar-display-button topbar-zoom-button"
                onClick={() => changeZoom(0.1)}
                disabled={zoomLevel >= MAX_UI_ZOOM}
                title="تكبير الواجهة"
                aria-label={`تكبير الواجهة؛ الحجم الحالي ${Math.round(zoomLevel * 100)} بالمئة`}
              >+</button>
            </div>

            {session && (
              <div className="topbar-user-badge">
                <span className="topbar-user-name">
                  {session.name || session.username}
                </span>
                <span className="topbar-user-role">
                  {session.isLocalMode ? 'نسخة محلية مستقلة' : (session.roleName || 'مستخدم')}
                </span>
                <button
                  type="button"
                  className="topbar-switch-user-btn"
                  onClick={handleLogout}
                  title="تسجيل الخروج والعودة لشاشة الدخول"
                >
                  <span aria-hidden="true">🚪</span>
                  <span>تسجيل الخروج / تبديل المستخدم</span>
                </button>
              </div>
            )}

            {!isStandalone && (
              <button
                className="button button-light pwa-topbar-install"
                onClick={handleInstallClick}
                title="تثبيت تطبيق مصنع البكر على جهازك"
              >
                <span>📲</span>
                <span>{installPrompt ? 'تثبيت التطبيق' : 'إرشادات التثبيت'}</span>
              </button>
            )}
            <span className="top-date">{dateLabel()}</span>
          </div>
        </header>

        {storageError && (
          <div className="storage-warning no-print">
            <b>تنبيه في مزامنة البيانات:</b> تعذر حفظ السجلات في الخادم. تأكد من استقرار الاتصال أو راجع مسؤول النظام.
          </div>
        )}

        <div className="main-content">
          <React.Suspense fallback={<div className="panel" style={{ padding: 24, textAlign: 'center' }}>جارٍ تحميل الشاشة...</div>}>
            <Page {...pageProps} />
          </React.Suspense>
        </div>

        <footer className="app-footer no-print">
          <span>مصنع البكر · نظام إدارة وتتبع التصنيع المركزي</span>
          <span>{storageMode === 'server' ? 'قاعدة بيانات مركزية دائمة' : 'تخزين محلي'}</span>
        </footer>
      </main>

      {/* Manual Installation Guide Modal */}
      {showInstallGuide && (
        <div className="pwa-modal-backdrop no-print" onClick={() => setShowInstallGuide(false)}>
          <div className="pwa-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="pwa-modal-header">
              <h3 id="modal-title">📲 كيفية تثبيت تطبيق مصنع البكر</h3>
              <button className="pwa-modal-close" onClick={() => setShowInstallGuide(false)} aria-label="إغلاق">×</button>
            </div>
            <div className="pwa-modal-body">
              <div className="pwa-guide-section">
                <h4>على هواتف Android (متصفح Chrome):</h4>
                <ol>
                  <li>افتح التطبيق عبر رابط <b>HTTPS</b> آمن في متصفح Chrome.</li>
                  <li>اضغط على زر القائمة (النقاط الثلاث <b>⋮</b> أعلى المتصفح).</li>
                  <li>اختر <b>"تثبيت التطبيق"</b> (Install app) أو <b>"إضافة إلى الشاشة الرئيسية"</b>.</li>
                  <li>أكّد التثبيت؛ وستظهر أيقونة مصنع البكر في شاشتك وقائمة التطبيقات.</li>
                </ol>
              </div>
              <div className="pwa-guide-section">
                <h4>على أجهزة Windows (متصفح Chrome أو Edge):</h4>
                <ol>
                  <li>افتح التطبيق عبر رابط <b>HTTPS</b>.</li>
                  <li>اضغط على أيقونة التثبيت <b>(⊕ أو جهاز كمبيوتر بسهم)</b> في شريط العنوان أعلى المتصفح.</li>
                  <li>سيفتح التطبيق في نافذة مستقلة مع إمكانية تثبيته بشريط المهام وقائمة ابدأ.</li>
                </ol>
              </div>
            </div>
            <div className="pwa-modal-footer">
              <button className="button button-primary" onClick={() => setShowInstallGuide(false)}>فهمت ذلك</button>
            </div>
          </div>
        </div>
      )}

      {/* -------------------- DUAL ONLINE/OFFLINE SYNC CENTER MODAL -------------------- */}
      <SyncCenterModal
        isOpen={showSyncCenterModal}
        onClose={() => setShowSyncCenterModal(false)}
        onSyncComplete={(newStore) => {
          if (newStore) setDb(newStore)
        }}
      />

      {toast && (
        <div className={'toast toast-' + toast.tone} role="status">
          <span>{toast.tone === 'error' ? '!' : '✓'}</span>
          {toast.message}
        </div>
      )}
    </div>
  )
}

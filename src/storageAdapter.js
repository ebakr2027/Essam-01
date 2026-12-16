import { loadStore, saveStoreToStorage, emptyStore, migrateRecordUnits, STORAGE_KEY } from './lib.js'
import { apiFetch, setMemoryToken, getMemoryToken, setMemoryCsrfToken } from './apiClient.js'
import {
  getDeviceId,
  saveLastSyncedStore,
  getLastSyncedStore,
  getLastSyncTimestamp,
  saveLocalStore,
  getLocalStore,
  enqueueOperation,
  getPendingOperations,
  getAllOperations,
  markOperationsSyncing,
  markOperationsSynced,
  resetSyncingOperations,
  recordConflict,
  getConflicts,
  resolveConflictLocal,
  enqueueOfflineAudit,
  getPendingOfflineAudits,
  markAuditsSynced,
  cacheAuthSession,
  getCachedAuth,
  clearCachedAuth,
  clearOfflineDb,
  getOfflineQueueSummary
} from './offline/idbStorage.js'

export const PERMISSIONS = {
  read: { id: 'read', label: 'عرض واستعلام عام' },
  raw_receiving: { id: 'raw_receiving', label: 'استلام وفحص الخامات' },
  quality_qc: { id: 'quality_qc', label: 'قرارات الجودة والحجر الصحي' },
  production: { id: 'production', label: 'أوامر وتشغيل ومراحل التصنيع' },
  dispatch: { id: 'dispatch', label: 'أذونات الصرف والتوزيع والمرتجعات' },
  inventory_adjust: { id: 'inventory_adjust', label: 'تسوية الأرصدة وإعدام الهالك' },
  edit_master: { id: 'edit_master', label: 'تعديل البيانات الأساسية والمنتجات' },
  manage_users: { id: 'manage_users', label: 'إدارة المستخدمين والأدوار والصلاحيات' },
  backup_restore: { id: 'backup_restore', label: 'النسخ الاحتياطي والاسترجاع والترحيل' },
  view_audit: { id: 'view_audit', label: 'الاطلاع على سجل التدقيق والرقابة' }
}

const STORAGE_MODE_KEY = 'meat-factory-storage-mode' // 'server' | 'local'
const LOCAL_SESSION_ACTIVE_KEY = 'meat-factory-local-session-active'

const OFFLINE_PATCHABLE_COLLECTIONS = [
  'suppliers', 'materials', 'warehouses', 'storageLocations', 'vehicles',
  'representatives', 'rawLots', 'products', 'productionOrders', 'finishedLots',
  'distributors', 'dispatches', 'returns', 'qualityRecords', 'movements'
]

function sameOfflineValue(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

function buildOfflineStorePatch(beforeStore, afterStore) {
  if (!beforeStore || !afterStore) {
    throw new Error('لا توجد نسخة خادم سابقة آمنة لبناء تعديل الأوفلاين. اتصل بالخادم مرة واحدة قبل العمل دون اتصال.')
  }
  if (!sameOfflineValue(beforeStore.settings, afterStore.settings)) {
    throw new Error('تعديل إعدادات النظام غير متاح أثناء انقطاع الاتصال بالخادم.')
  }
  for (const key of ['users', 'roles']) {
    if (!sameOfflineValue(beforeStore[key] || [], afterStore[key] || [])) {
      throw new Error('إدارة المستخدمين والأدوار غير متاحة أثناء انقطاع الاتصال بالخادم.')
    }
  }

  const changes = []
  for (const collection of OFFLINE_PATCHABLE_COLLECTIONS) {
    const beforeById = new Map((Array.isArray(beforeStore[collection]) ? beforeStore[collection] : []).filter(item => item?.id).map(item => [item.id, item]))
    const afterById = new Map((Array.isArray(afterStore[collection]) ? afterStore[collection] : []).filter(item => item?.id).map(item => [item.id, item]))
    const ids = new Set([...beforeById.keys(), ...afterById.keys()])
    for (const id of ids) {
      const before = beforeById.get(id) || null
      const after = afterById.get(id) || null
      if (!sameOfflineValue(before, after)) changes.push({ collection, id, before, after })
    }
  }
  if (changes.length > 500) {
    throw new Error('توجد تغييرات أوفلاين كثيرة لإرسالها دفعة واحدة. اتصل بالخادم للمزامنة ثم أكمل العمل.')
  }
  return { changes }
}

function createLocalSession() {
  return {
    userId: 'local-user',
    username: 'local_mode',
    name: 'نسخة تجريبية (تخزين محلي)',
    roleId: 'role-local',
    roleName: 'تخزين محلي مستقل (المتصفح)',
    isLocalMode: true,
    permissions: ['*']
  }
}

function getStorage(type) {
  try {
    if (type === 'session' && typeof sessionStorage !== 'undefined') return sessionStorage
    if (type === 'local' && typeof localStorage !== 'undefined') return localStorage
  } catch {}
  return null
}

export class StorageAdapter {
  constructor() {
    const local = getStorage('local')
    const session = getStorage('session')
    // Mode defaults to 'server'. Local mode is never active silently on startup;
    // it requires explicit user activation during the active session.
    const isLocalActive = session?.getItem(LOCAL_SESSION_ACTIVE_KEY) === 'true'
    this.mode = isLocalActive ? 'local' : 'server'
    this.session = isLocalActive ? createLocalSession() : null
    // The session token is held in memory only. In the browser the real
    // credential is an HttpOnly cookie the server sets; the native app keeps
    // its Bearer token in the apiClient module scope, never in web storage.
    this.token = getMemoryToken()
    this.isOnline = true
    this.hasInternet = true
    this.isServerReachable = true
    this.connectionState = 'server_online'
    // 'server_online' | 'lan_only' | 'offline_pending' | 'offline_conflict' | 'offline_idle'
    this.currentRevision = null
    this.pendingCount = 0
    this.conflictCount = 0
    this.syncedCount = 0
    this.deviceId = null
    this.lastSync = null
    this.isSyncing = false
    this.syncError = null
    this.listeners = new Set()

    this._initNetworkListeners()
  }

  _initNetworkListeners() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', () => {
        this.checkConnectionHealth().then(() => {
          if (this.pendingCount > 0 && this.isServerReachable) {
            this.syncPendingOperations().catch(console.warn)
          }
        })
      })
      window.addEventListener('offline', () => {
        this.checkConnectionHealth().catch(console.warn)
      })

      // Periodic health check (every 20s)
      setInterval(() => {
        this.checkConnectionHealth().catch(() => {})
      }, 20000)
    }
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notify() {
    for (const listener of this.listeners) {
      try {
        listener({
          mode: this.mode,
          session: this.session,
          isOnline: this.isOnline,
          hasInternet: this.hasInternet,
          isServerReachable: this.isServerReachable,
          connectionState: this.connectionState,
          pendingCount: this.pendingCount,
          conflictCount: this.conflictCount,
          isSyncing: this.isSyncing,
          syncError: this.syncError,
          lastSync: this.lastSync,
          deviceId: this.deviceId
        })
      } catch (err) {
        console.error('StorageAdapter listener error:', err)
      }
    }
  }

  setToken(token, remember = false) {
    // `remember` is accepted for API compatibility but intentionally ignored:
    // persisting a session credential in web storage is exactly the XSS risk
    // this change removes. The browser relies on the HttpOnly cookie instead.
    this.token = token || ''
    setMemoryToken(this.token)
  }

  setMode(mode) {
    if (mode === 'local') {
      return this.enterLocalMode()
    }
    this.mode = 'server'
    this.session = null
    const session = getStorage('session')
    session?.removeItem(LOCAL_SESSION_ACTIVE_KEY)
    const local = getStorage('local')
    local?.removeItem(STORAGE_MODE_KEY)
    this.notify()
  }

  enterLocalMode() {
    this.mode = 'local'
    this.session = createLocalSession()
    const session = getStorage('session')
    session?.setItem(LOCAL_SESSION_ACTIVE_KEY, 'true')
    const local = getStorage('local')
    local?.setItem(STORAGE_MODE_KEY, 'local')
    this.notify()
    return this.session
  }

  resumeOfflineSession(cached) {
    if (!cached || cached.isExpired) {
      throw new Error('جلسة العمل المؤقتة غير صالحة أو انتهت مدتها.')
    }
    this.mode = 'server'
    this.session = cached
    this.notify()
    return this.session
  }

  getHeaders() {
    // No Authorization header in the browser: the HttpOnly session cookie is
    // attached automatically by apiFetch. The native shell adds its Bearer
    // token inside apiFetch from the in-memory store.
    return {
      'Content-Type': 'application/json'
    }
  }

  /**
   * Health and connection diagnostic probe
   * Distinguishes between:
   * 1. Server Online + Internet ('server_online')
   * 2. LAN Factory Server active, Internet down ('lan_only')
   * 3. Server Unreachable with Pending Ops ('offline_pending')
   * 4. Server Unreachable with Conflicts ('offline_conflict')
   * 5. Server Unreachable with Idle Queue ('offline_idle')
   */
  async checkConnectionHealth() {
    // 1. Probe central factory server
    let serverUp = false
    if (this.mockServerReachable !== undefined) {
      serverUp = Boolean(this.mockServerReachable)
    } else {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
        const timeoutId = controller ? setTimeout(() => controller.abort(), 2500) : null
        const res = await apiFetch('/api/health', {
          headers: this.getHeaders(),
          cache: 'no-store',
          signal: controller?.signal
        })
        if (timeoutId) clearTimeout(timeoutId)
        if (res.ok) {
          serverUp = true
        }
      } catch {
        serverUp = false
      }
    }

    this.isServerReachable = serverUp

    // 2. Probe external internet if browser says online or server is up
    let internetUp = false
    if (this.mockInternetUp !== undefined) {
      internetUp = Boolean(this.mockInternetUp)
    } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      internetUp = false
    } else {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
        const timeoutId = controller ? setTimeout(() => controller.abort(), 1800) : null
        await fetch('https://www.gstatic.com/generate_204', {
          mode: 'no-cors',
          cache: 'no-store',
          signal: controller?.signal
        })
        if (timeoutId) clearTimeout(timeoutId)
        internetUp = true
      } catch {
        internetUp = false
      }
    }

    this.hasInternet = internetUp
    this.isOnline = serverUp

    // 3. Queue & conflicts summary
    try {
      const summary = await getOfflineQueueSummary()
      this.pendingCount = summary.pending
      this.conflictCount = summary.conflicts
      this.syncedCount = summary.synced
      this.deviceId = summary.deviceId
      this.lastSync = summary.lastSync
    } catch {
      // In initial mock or unit test without IDB
    }

    // 4. Derive state
    if (serverUp) {
      if (internetUp) {
        this.connectionState = 'server_online'
      } else {
        this.connectionState = 'lan_only'
      }
    } else {
      if (this.conflictCount > 0) {
        this.connectionState = 'offline_conflict'
      } else if (this.pendingCount > 0) {
        this.connectionState = 'offline_pending'
      } else {
        this.connectionState = 'offline_idle'
      }
    }

    this.notify()
    return {
      connectionState: this.connectionState,
      serverUp: this.isServerReachable,
      internetUp: this.hasInternet,
      pendingCount: this.pendingCount,
      conflictCount: this.conflictCount
    }
  }

  /**
   * Check connection and authentication status
   */
  async checkStatus() {
    const sessionStore = getStorage('session')
    const isLocalActive = sessionStore?.getItem(LOCAL_SESSION_ACTIVE_KEY) === 'true'

    // Local mode is only authenticated if explicitly activated in this browser session
    if (this.mode === 'local' && isLocalActive && this.session) {
      return {
        mode: 'local',
        online: true,
        authenticated: true,
        bootstrapNeeded: false,
        session: this.session
      }
    }

    // Default to central server authentication check
    this.mode = 'server'

    try {
      const res = await apiFetch('/api/auth/status', {
        headers: this.getHeaders(),
        cache: 'no-store'
      })

      if (!res.ok) {
        if (res.status === 401) {
          this.setToken('')
          this.session = null
          await clearCachedAuth()
          this.notify()
          return {
            mode: 'server',
            online: true,
            authenticated: false,
            bootstrapNeeded: false,
            session: null
          }
        }
        throw new Error(`Server returned HTTP ${res.status}`)
      }

      const data = await res.json()
      this.isOnline = true
      this.isServerReachable = true
      this.session = data.session || null

      if (Array.isArray(data.activeUsers)) {
        this.activeUsers = data.activeUsers
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('meat-factory-active-users', JSON.stringify(data.activeUsers))
          }
        } catch {}
      }

      if (this.session) {
        await cacheAuthSession(this.session)
      }

      await this.checkConnectionHealth()
      this.notify()

      return {
        mode: 'server',
        online: true,
        authenticated: !!data.session,
        bootstrapNeeded: !!data.bootstrapNeeded,
        session: data.session,
        activeUsers: this.activeUsers || []
      }
    } catch (err) {
      console.warn('Backend server unreachable, checking cached offline credentials:', err.message)
      this.isOnline = false
      this.isServerReachable = false

      try {
        if (typeof localStorage !== 'undefined') {
          const cachedUsers = localStorage.getItem('meat-factory-active-users')
          if (cachedUsers) this.activeUsers = JSON.parse(cachedUsers)
        }
      } catch {}

      const cached = await getCachedAuth().catch(() => null)
      if (cached && !cached.isExpired) {
        // DO NOT log in silently! Require explicit user confirmation to resume offline session.
        await this.checkConnectionHealth()
        this.notify()
        return {
          mode: 'server',
          online: false,
          isOffline: true,
          authenticated: false,
          cachedOfflineSession: cached,
          offlineRemainingHours: cached.remainingHours,
          activeUsers: this.activeUsers || []
        }
      }

      this.session = null
      await this.checkConnectionHealth()
      this.notify()
      return {
        mode: 'server',
        online: false,
        isOffline: true,
        authenticated: false,
        cachedOfflineSession: null,
        bootstrapNeeded: false,
        session: null,
        activeUsers: this.activeUsers || [],
        error: 'تعذر الاتصال بالخادم المركزي.'
      }
    }
  }

  /**
   * Get active public users for login dropdown
   */
  getActiveUsers() {
    if (Array.isArray(this.activeUsers) && this.activeUsers.length > 0) {
      return this.activeUsers
    }
    try {
      if (typeof localStorage !== 'undefined') {
        const cached = localStorage.getItem('meat-factory-active-users')
        if (cached) {
          this.activeUsers = JSON.parse(cached)
          return this.activeUsers
        }
      }
    } catch {}
    return []
  }

  /**
   * Bootstrap first admin user on central server
   */
  async bootstrapAdmin({ username, password, name }) {
    if (!this.isServerReachable && this.connectionState !== 'server_online' && this.connectionState !== 'lan_only') {
      throw new Error('لا يمكن تهيئة مسؤول جديد في وضع عدم الاتصال بالخادم.')
    }

    const res = await apiFetch('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, name })
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشلت تهيئة مستخدم الإدارة.')
    }

    this.setToken(data.token)
    if (data.csrfToken) setMemoryCsrfToken(data.csrfToken)
    this.session = data.session
    if (this.session) {
      await cacheAuthSession(this.session)
    }
    this.notify()
    return data
  }

  /**
   * Login with username and password
   */
  async login(usernameOrPayload, passwordArg, rememberArg = false) {
    let username = usernameOrPayload
    let password = passwordArg
    let remember = rememberArg
    if (usernameOrPayload && typeof usernameOrPayload === 'object') {
      username = usernameOrPayload.username
      password = usernameOrPayload.password
      remember = Boolean(usernameOrPayload.remember)
    }

    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشل تسجيل الدخول.')
    }

    this.setToken(data.token, remember)
    if (data.csrfToken) setMemoryCsrfToken(data.csrfToken)
    this.session = data.session
    if (this.session) {
      await cacheAuthSession(this.session)
    }
    await this.checkConnectionHealth()
    this.notify()
    return data
  }

  /**
   * Logout from central server and clear local session cache
   */
  async logout() {
    try {
      if (this.mode === 'server') {
        // Always call the server: in the browser the credential is the
        // HttpOnly cookie, which only the server can clear.
        await apiFetch('/api/auth/logout', {
          method: 'POST',
          headers: this.getHeaders()
        }).catch(() => {})
      }
    } catch (err) {
      console.warn('Logout API error:', err)
    } finally {
      this.setToken('')
      setMemoryCsrfToken('')
      this.session = null
      this.mode = 'server'
      const session = getStorage('session')
      const local = getStorage('local')
      session?.removeItem(LOCAL_SESSION_ACTIVE_KEY)
      local?.removeItem(STORAGE_MODE_KEY)
      await clearCachedAuth()
      await this.checkConnectionHealth()
      this.notify()
    }
  }

  /**
   * Check if current user has permission
   */
  hasPermission(permKey) {
    if (this.mode === 'local') return true
    if (!this.session) return false
    if (this.session.roleId === 'role-admin') return true
    const perms = Array.isArray(this.session.permissions) ? this.session.permissions : []
    if (perms.includes('*')) return true
    return perms.includes(permKey)
  }

  /**
   * Load store from active storage provider (Server or Persistent Offline IndexedDB)
   */
  async loadStore() {
    if (this.mode === 'local') {
      return loadStore()
    }

    try {
      const res = await apiFetch('/api/store', {
        headers: this.getHeaders(),
        cache: 'no-store'
      })

      if (res.status === 401) {
        this.setToken('')
        this.session = null
        this.notify()
        throw new Error('جلسة العمل منتهية أو غير صالحة. يرجى تسجيل الدخول مجدداً.')
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || `خطأ في قراءة بيانات الخادم (رمز ${res.status}).`)
      }

      const store = await res.json()
      if (store.revision !== undefined && store.revision !== null) {
        this.currentRevision = Number(store.revision)
      }

      // Snapshot clean server store into IndexedDB
      await saveLastSyncedStore(store).catch(() => {})
      await saveLocalStore(store).catch(() => {})

      return migrateRecordUnits(store)
    } catch (err) {
      if (err.message.includes('جلسة العمل منتهية')) {
        throw err
      }

      console.warn('Failed to load from central server, falling back to persistent IndexedDB store:', err.message)
      const offlineStore = (await getLocalStore().catch(() => null)) || (await getLastSyncedStore().catch(() => null))
      if (offlineStore) {
        if (offlineStore.revision !== undefined) {
          this.currentRevision = Number(offlineStore.revision)
        }
        return migrateRecordUnits(offlineStore)
      }

      // Secondary fallback to localStorage if IndexedDB is completely fresh
      return loadStore()
    }
  }

  /**
   * Save store atomically
   * When Online: sends to Central SQLite with OCC revision check
   * When Offline: enqueues mutation in IndexedDB outbox queue with unique opId, deviceId, timestamp
   */
  async saveStore(nextStore, auditMeta = null) {
    if (this.mode === 'local') {
      const saved = saveStoreToStorage(nextStore)
      return { success: true, store: saved }
    }

    const queueSummary = await getOfflineQueueSummary().catch(() => ({ conflicts: 0 }))
    if (queueSummary.conflicts > 0) {
      throw new Error('توجد تعارضات مزامنة معلقة. راجعها واعتمد قرار التسوية قبل حفظ تعديلات جديدة.')
    }

    // Try central server first if server is believed to be reachable
    if (this.isServerReachable) {
      try {
        const effectiveBaseRev = this.currentRevision !== null 
          ? this.currentRevision 
          : (nextStore && nextStore.revision !== undefined ? Number(nextStore.revision) : null)

        const payload = {
          store: nextStore,
          auditMeta,
          baseRevision: effectiveBaseRev
        }

        const headers = this.getHeaders()
        if (effectiveBaseRev !== null) {
          headers['If-Match'] = `"rev-${effectiveBaseRev}"`
        }

        const res = await apiFetch('/api/store', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        })

        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          if (res.status === 409 || data.code === 'STALE_REVISION_CONFLICT') {
            const conflictErr = new Error(data.error || 'تعارض في التزامن: تم حفظ تعديلات أحدث من جهاز آخر على الخادم. يرجى إعادة تحميل الصفحة لتحديث البيانات قبل الحفظ.')
            conflictErr.code = 'STALE_REVISION_CONFLICT'
            conflictErr.currentRevision = data.currentRevision
            conflictErr.baseRevision = data.baseRevision
            throw conflictErr
          }
            const apiError = new Error(data.error || `فشل حفظ البيانات على الخادم المركزي (رمز ${res.status}).`)
            apiError.httpStatus = res.status
            throw apiError
        }

        if (data.revision !== undefined && data.revision !== null) {
          this.currentRevision = Number(data.revision)
        } else if (data.store && data.store.revision !== undefined) {
          this.currentRevision = Number(data.store.revision)
        }

        // Cache clean snapshot to IndexedDB
        if (data.store) {
          await saveLastSyncedStore(data.store).catch(() => {})
          await saveLocalStore(data.store).catch(() => {})
        }

        return data
      } catch (err) {
        if (err.code === 'STALE_REVISION_CONFLICT' || (err.httpStatus >= 400 && err.httpStatus < 500)) {
          throw err
        }
        console.warn('Central server save failed, diverting to persistent IndexedDB outbox queue:', err.message)
      }
    }

    // -----------------------------------------------------------------
    // OFFLINE QUEUE EXECUTION (IndexedDB Outbox Queue)
    // -----------------------------------------------------------------
    const cached = await getCachedAuth().catch(() => null)
    if (!cached || cached.isExpired) {
      throw new Error('انتهت صلاحية جلسة العمل دون اتصال (أكثر من 24 ساعة). يرجى الاتصال بخادم المصنع لتجديد الجلسة.')
    }

    // Block sensitive administrative operations offline.
    const sensitiveActions = ['user_create', 'user_update', 'role_create', 'role_update', 'backup_restore', 'store_replace']
    if (auditMeta && sensitiveActions.includes(auditMeta.action)) {
      throw new Error('العمليات الإدارية الحساسة وإدارة المستخدمين والنسخ الاحتياطي غير مسموح بها أثناء انقطاع الاتصال بالخادم.')
    }

    const previousLocalStore = (await getLocalStore().catch(() => null)) || (await getLastSyncedStore().catch(() => null))
    const patch = buildOfflineStorePatch(previousLocalStore, nextStore)
    if (patch.changes.length === 0) {
      await saveLocalStore(nextStore)
      return { success: true, store: nextStore, isOffline: true, unchanged: true }
    }

    // Queue a compare-before-apply patch, not a full snapshot with no record identity.
    const op = await enqueueOperation({
      userId: this.session?.userId || cached.userId,
      username: this.session?.username || cached.username,
      userRole: this.session?.roleId || cached.roleId,
      baseRevision: this.currentRevision || nextStore.revision || 1,
      type: 'entity_mutation',
      entity: 'storePatch',
      action: 'apply',
      recordId: 'store',
      payload: patch,
      diff: patch.changes.map(change => ({ collection: change.collection, id: change.id })),
      description: auditMeta?.reason || 'تعديل مخزون أو تشغيل دون اتصال'
    })

    // Save optimistic state only after its durable outbox entry is written.
    await saveLocalStore(nextStore)

    // Enqueue temporary offline audit log
    if (auditMeta) {
      await enqueueOfflineAudit({
        userId: this.session?.userId || cached.userId,
        username: this.session?.username || cached.username,
        userRole: this.session?.roleId || cached.roleId,
        action: auditMeta.action || 'write',
        entity: auditMeta.entity || 'general',
        entityId: auditMeta.entityId || '',
        reason: auditMeta.reason || '',
        diff: auditMeta.diff || null,
        baseRevision: this.currentRevision || nextStore.revision || 1,
        outcome: 'pending_sync'
      })
    }

    await this.checkConnectionHealth()
    this.notify()

    return {
      success: true,
      store: nextStore,
      isOffline: true,
      opId: op.opId
    }
  }

  /**
   * Synchronize pending operations with Central Server
   * 1. Pulls latest server store first
   * 2. Pushes local operations outbox via /api/sync/operations
   * 3. Handles conflicts by marking them for review without silent rejection or negative stock
   */
  async syncPendingOperations() {
    if (this.isSyncing) return { success: false, message: 'المزامنة جارية بالفعل.' }
    this.isSyncing = true
    this.syncError = null
    this.notify()

    try {
      // 1. Verify central server is reachable
      const healthRes = await apiFetch('/api/health', {
        headers: this.getHeaders(),
        cache: 'no-store'
      })
      if (!healthRes.ok) {
        throw new Error('الخادم المركزي غير متاح حالياً للمزامنة.')
      }

      // 2. Fetch latest server state first (PULL latest server changes first)
      const storeRes = await apiFetch('/api/store', {
        headers: this.getHeaders(),
        cache: 'no-store'
      })
      if (!storeRes.ok) {
        throw new Error('تعذر قراءة أحدث بيانات الخادم المركزي قبل المزامنة.')
      }
      const serverStore = await storeRes.json()

      // 3. Read pending operations and offline audits
      const pendingOps = await getPendingOperations()
      const pendingAudits = await getPendingOfflineAudits()
      const deviceId = await getDeviceId()

      if (pendingOps.length === 0 && pendingAudits.length === 0) {
        await saveLastSyncedStore(serverStore)
        await saveLocalStore(serverStore)
        this.currentRevision = Number(serverStore.revision)
        this.isSyncing = false
        await this.checkConnectionHealth()
        this.notify()
        return { success: true, syncedCount: 0, latestStore: serverStore }
      }

      // 4. Mark operations as syncing in outbox
      const opIds = pendingOps.map(o => o.opId)
      await markOperationsSyncing(opIds)

      // 5. POST to /api/sync/operations
      const syncRes = await apiFetch('/api/sync/operations', {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          operations: pendingOps,
          auditEntries: pendingAudits,
          deviceId
        })
      })

      if (!syncRes.ok) {
        const errData = await syncRes.json().catch(() => ({}))
        throw new Error(errData.error || `فشل إرسال عمليات المزامنة (رمز ${syncRes.status})`)
      }

      const syncResult = await syncRes.json()

      // 6. Update outbox statuses based on server results
      await markOperationsSynced(syncResult.results || [])
      if (pendingAudits.length > 0) {
        await markAuditsSynced(pendingAudits.map(a => a.id))
      }

      // Record any conflicts into local IDB conflicts store
      if (Array.isArray(syncResult.results)) {
        for (const res of syncResult.results) {
          if (res.status === 'conflict') {
            const matchingOp = pendingOps.find(o => o.opId === res.opId)
            await recordConflict({
              opId: res.opId,
              entity: matchingOp?.entity || 'general',
              recordId: matchingOp?.recordId || '',
              localOperation: matchingOp,
              reason: res.reason
            })
          }
        }
      }

      // 7. Keep optimistic local data visible while any operation needs review.
      const finalStore = syncResult.latestStore || serverStore
      await saveLastSyncedStore(finalStore)
      this.currentRevision = Number(finalStore.revision)
      const hasConflicts = (syncResult.results || []).some(result => result.status === 'conflict')
      const visibleStore = hasConflicts ? ((await getLocalStore().catch(() => null)) || serverStore) : finalStore
      if (!hasConflicts) await saveLocalStore(finalStore)

      this.isSyncing = false
      await this.checkConnectionHealth()
      this.notify()

      return {
        success: true,
        syncedCount: (syncResult.results || []).filter(r => r.status === 'synced').length,
        conflictCount: (syncResult.results || []).filter(r => r.status === 'conflict').length,
        latestStore: visibleStore,
        results: syncResult.results
      }
    } catch (err) {
      console.warn('Sync failed or interrupted:', err.message)
      await resetSyncingOperations(err.message)
      this.isSyncing = false
      this.syncError = err.message
      await this.checkConnectionHealth()
      this.notify()
      return { success: false, error: err.message }
    }
  }

  /**
   * Fetch conflicts needing review (from central server if online, else local IDB)
   */
  async fetchConflicts(status = 'needs_review') {
    if (this.isServerReachable && this.token) {
      try {
        const res = await apiFetch(`/api/sync/conflicts?status=${encodeURIComponent(status)}`, {
          headers: this.getHeaders()
        })
        if (res.ok) {
          const data = await res.json()
          return data.conflicts || []
        }
      } catch (err) {
        console.warn('Failed to fetch server conflicts, falling back to local IDB:', err.message)
      }
    }
    return getConflicts(status)
  }

  /**
   * Resolve a sync conflict with an authorized decision
   */
  async resolveConflict(conflictId, { action, notes, adjustedQuantity = null, opId = null }) {
    if (this.isServerReachable && this.token) {
      const res = await apiFetch('/api/sync/conflicts/resolve', {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ conflictId, action, notes, adjustedQuantity, opId })
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || 'فشلت تسوية التعارض على الخادم.')
      }
    }

    // Also update local IDB record
    await resolveConflictLocal(conflictId, { action, notes, user: this.session, opId })
    const queueAfterResolution = await getOfflineQueueSummary().catch(() => ({ conflicts: 1 }))
    if (queueAfterResolution.conflicts === 0 && this.isServerReachable && this.token) {
      const latestRes = await apiFetch('/api/store', { headers: this.getHeaders(), cache: 'no-store' })
      if (latestRes.ok) {
        const latestStore = await latestRes.json()
        this.currentRevision = Number(latestStore.revision)
        await saveLastSyncedStore(latestStore)
        await saveLocalStore(latestStore)
      }
    }
    await this.checkConnectionHealth()
    this.notify()
    return { success: true }
  }

  /**
   * Preview Migration of local storage data to Central Database
   */
  async previewMigration() {
    const localStore = loadStore()
    const res = await apiFetch('/api/migration/preview', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ clientStore: localStore })
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشلت معاينة الترحيل.')
    }
    return data
  }

  /**
   * Commit Migration of local storage data to Central Database
   */
  async commitMigration(conflictResolutions = {}) {
    const localStore = loadStore()
    const res = await apiFetch('/api/migration/commit', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        clientStore: localStore,
        conflictResolutions
      })
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشل اعتماد ترحيل البيانات.')
    }
    return data
  }

  /**
   * Preview Migration of legacy JSON files (meat_factory_db.json) to SQLite Database
   */
  async previewJsonMigration() {
    const res = await apiFetch('/api/migration/json-to-sqlite/preview', {
      method: 'POST',
      headers: this.getHeaders()
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشلت معاينة ترحيل ملفات JSON.')
    }
    return data
  }

  /**
   * Commit Migration of legacy JSON files to SQLite Database
   */
  async commitJsonMigration(conflictResolutions = {}) {
    const res = await apiFetch('/api/migration/json-to-sqlite/commit', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ conflictResolutions })
    })
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشل اعتماد ترحيل ملفات JSON.')
    }
    return data
  }

  /**
   * Export central DB backup
   */
  async exportBackup() {
    if (this.mode === 'local') {
      return loadStore()
    }

      const res = await apiFetch('/api/backup/export', {
      headers: this.getHeaders()
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشل تصدير النسخة الاحتياطية من الخادم.')
    }
    return data
  }

  /**
   * Restore central DB backup atomically
   */
  async restoreBackup(backupPayload) {
    if (this.mode === 'local') {
      return saveStoreToStorage(backupPayload)
    }

    const res = await apiFetch('/api/backup/restore', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ backup: backupPayload })
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشل استرجاع النسخة الاحتياطية على الخادم.')
    }
    return data
  }

  async previewFactoryReset(selection) {
    if (this.mode !== 'server') {
      throw new Error('إعادة ضبط المصنع متاحة عند الاتصال بالخادم المركزي فقط.')
    }
    const res = await apiFetch('/api/system/factory-reset/preview', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ selection })
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'تعذر معاينة البيانات المحددة للحذف.')
    return data
  }

  async factoryReset({ selection, password, confirmation, expectedRevision }) {
    if (this.mode !== 'server') {
      throw new Error('إعادة ضبط المصنع متاحة عند الاتصال بالخادم المركزي فقط.')
    }
    const res = await apiFetch('/api/system/factory-reset', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ selection, password, confirmation, expectedRevision })
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const error = new Error(data.error || 'تعذر تنفيذ إعادة ضبط المصنع.')
      error.code = data.code
      error.httpStatus = res.status
      throw error
    }

    this.setToken('')
    this.session = null
    this.currentRevision = Number(data.revision || data.store?.revision || 1)
    await clearOfflineDb().catch(() => {})
    await clearCachedAuth().catch(() => {})
    if (data.store) {
      await saveLastSyncedStore(data.store).catch(() => {})
      await saveLocalStore(data.store).catch(() => {})
    }
    this.notify()
    return data
  }

  /**
   * Fetch immutable audit logs
   */
  async fetchAuditLogs(filters = {}) {
    const query = new URLSearchParams()
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== null && v !== '') {
        query.append(k, v)
      }
    }

    const res = await apiFetch(`/api/audit-logs?${query.toString()}`, {
      headers: this.getHeaders()
    })

    const data = await res.json()
    if (!res.ok) {
      throw new Error(data.error || 'فشل تحميل سجل التدقيق.')
    }
    return data
  }

  /**
   * Fetch users list
   */
  async fetchUsers() {
    const res = await apiFetch('/api/users', { headers: this.getHeaders() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'فشل جلب المستخدمين.')
    return data.users
  }

  /**
   * Save user record
   */
  async saveUser(user, password = '') {
    const res = await apiFetch('/api/users', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ user, password })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'فشل حفظ بيانات المستخدم.')
    return data.user
  }

  /**
   * Fetch roles list
   */
  async fetchRoles() {
    const res = await apiFetch('/api/roles', { headers: this.getHeaders() })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'فشل جلب الأدوار.')
    return data
  }

  /**
   * Save role record
   */
  async saveRole(role) {
    const res = await apiFetch('/api/roles', {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ role })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'فشل حفظ بيانات الدور.')
    return data.role
  }
}

export const storageAdapter = new StorageAdapter()

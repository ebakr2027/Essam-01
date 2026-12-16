import { isAndroidShell } from './apiClient.js'

// Service Worker registration helper for Meat Factory ERP
// Registers only in production builds (import.meta.env.PROD)
// Supports configurable base path (root '/' or subpaths e.g. '/meat-factory/')

export function registerServiceWorker({ onUpdateAvailable } = {}) {
  // The Android package already ships its app shell. Keep the browser service
  // worker out of the native WebView so it cannot interfere with the bridge.
  if (isAndroidShell()) return

  // Only register in production mode and when supported by browser
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    // In development mode, clean up any previous workers to avoid stale HMR
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const reg of registrations) {
          reg.unregister().catch(() => {})
        }
      })
    }
    return
  }

  window.addEventListener('load', () => {
    // Resolve base path from Vite environment
    const rawBase = import.meta.env.BASE_URL || './'
    const base = rawBase.endsWith('/') ? rawBase : rawBase + '/'
    const swUrl = base === './' ? './sw.js' : `${base}sw.js`
    const swOptions = base === './' ? { scope: './' } : { scope: base }

    navigator.serviceWorker
      .register(swUrl, swOptions)
      .then((registration) => {
        // If there is already a waiting worker, notify user immediately
        if (registration.waiting) {
          if (onUpdateAvailable) {
            onUpdateAvailable(registration.waiting)
          }
        }

        // Detect new worker being installed in background
        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing
          if (!installingWorker) return

          installingWorker.addEventListener('statechange', () => {
            if (
              installingWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              // A new version has been fully downloaded and is ready to activate
              if (onUpdateAvailable) {
                onUpdateAvailable(installingWorker)
              }
            }
          })
        })

        // Periodic update check every 60 minutes
        setInterval(() => {
          registration.update().catch(() => {})
        }, 60 * 60 * 1000)

        // Check for updates when user returns to tab
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => {})
          }
        })
      })
      .catch((error) => {
        console.warn('Service Worker registration failed:', error)
      })

    // When controller changes (after skipWaiting), reload page smoothly
    let refreshing = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return
      refreshing = true
      window.location.reload()
    })
  })
}

export function applyAppUpdate(waitingWorker) {
  if (waitingWorker) {
    waitingWorker.postMessage({ type: 'SKIP_WAITING' })
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg && reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' })
      } else {
        window.location.reload()
      }
    })
  } else {
    window.location.reload()
  }
}

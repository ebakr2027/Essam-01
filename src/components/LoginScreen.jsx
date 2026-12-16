import React, { useState, useEffect, useRef } from 'react'
import AnimatedQualityLogo from './AnimatedQualityLogo.jsx'
import AndroidServerConnection from './AndroidServerConnection.jsx'

/**
 * Graphical Full-Screen Login Interface for Meat Factory ERP
 * Inspired by T.Q.F (The Quality Food) brand aesthetic:
 * - Deep dark teal/navy blue-green background with interactive constellation canvas
 * - Prominent T.Q.F orbital ring logo on the right
 * - Glassmorphism translucent login panel in the center
 * - Username selection from active accounts, password field, prominent submit button
 * - Fully responsive for desktop and mobile
 */
export default function LoginScreen({
  activeUsers = [],
  isServerOnline = true,
  connectionState = 'server_online',
  cachedOfflineSession = null,
  onResumeOffline,
  isLoggingIn = false,
  loginError = '',
  onLogin,
  onClearError,
  onSwitchToLocal,
  onServerConnected
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [isManualInput, setIsManualInput] = useState(false)
  const canvasRef = useRef(null)

  // Auto-select first active user if available and none selected
  useEffect(() => {
    if (!username && activeUsers.length > 0 && !isManualInput) {
      // Keep empty initially to display "اختر الاسم..." as in reference video,
      // or if user previously logged in, can pre-fill
    }
  }, [activeUsers, username, isManualInput])

  // Constellation Background Animation
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animationFrameId
    let width = (canvas.width = window.innerWidth)
    let height = (canvas.height = window.innerHeight)

    const handleResize = () => {
      if (!canvas) return
      width = canvas.width = window.innerWidth
      height = canvas.height = window.innerHeight
    }
    window.addEventListener('resize', handleResize)

    // Particle nodes count based on screen size
    const particleCount = Math.min(Math.floor((width * height) / 22000), 55)
    const particles = []

    for (let i = 0; i < particleCount; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.45,
        vy: (Math.random() - 0.5) * 0.45,
        radius: Math.random() * 1.8 + 1.2
      })
    }

    const render = () => {
      ctx.clearRect(0, 0, width, height)

      // Draw connecting lines
      for (let i = 0; i < particles.length; i++) {
        const p1 = particles[i]
        p1.x += p1.vx
        p1.y += p1.vy

        if (p1.x < 0) p1.x = width
        else if (p1.x > width) p1.x = 0
        if (p1.y < 0) p1.y = height
        else if (p1.y > height) p1.y = 0

        for (let j = i + 1; j < particles.length; j++) {
          const p2 = particles[j]
          const dx = p1.x - p2.x
          const dy = p1.y - p2.y
          const dist = Math.sqrt(dx * dx + dy * dy)

          if (dist < 130) {
            const alpha = (1 - dist / 130) * 0.28
            ctx.beginPath()
            ctx.strokeStyle = `rgba(56, 189, 248, ${alpha})`
            ctx.lineWidth = 0.85
            ctx.moveTo(p1.x, p1.y)
            ctx.lineTo(p2.x, p2.y)
            ctx.stroke()
          }
        }
      }

      // Draw particle dots
      for (const p of particles) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(125, 211, 252, 0.65)'
        ctx.shadowBlur = 6
        ctx.shadowColor = 'rgba(56, 189, 248, 0.5)'
        ctx.fill()
        ctx.shadowBlur = 0
      }

      animationFrameId = requestAnimationFrame(render)
    }

    render()

    return () => {
      window.removeEventListener('resize', handleResize)
      cancelAnimationFrame(animationFrameId)
    }
  }, [])

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!username.trim()) {
      return
    }
    if (!password) {
      return
    }
    if (onLogin) {
      onLogin({ username: username.trim(), password, remember })
    }
  }

  return (
    <div className="tqf-login-root" dir="rtl">
      {/* Dynamic Animated Constellation Canvas */}
      <canvas ref={canvasRef} className="tqf-login-canvas" />

      {/* Decorative Radial Lighting Overlays */}
      <div className="tqf-radial-glow-right" />
      <div className="tqf-radial-glow-center" />

      {/* Main Container */}
      <div className="tqf-login-container">
        {/* Right in RTL: animated T.Q.F brand logo */}
        <aside className="tqf-logo-wrapper" aria-label="شعار The Quality Food">
          <div className="tqf-login-animated-logo"><AnimatedQualityLogo /></div>
          {/* Logo Full Text */}
          <div className="tqf-logo-tagline">The Quality Food</div>
        </aside>

        {/* Center / Left: Glassmorphism Login Panel */}
        <section className="tqf-glass-card" aria-labelledby="tqf-login-title">
          <AndroidServerConnection compact onConnected={onServerConnected} />

          {/* Offline Cached Session Resume Prompt */}
          {cachedOfflineSession && (
            <div className="tqf-offline-resume-block">
              <div className="tqf-offline-resume-info">
                <span className="tqf-offline-resume-icon">⚡</span>
                <div>
                  <div className="tqf-offline-resume-title">
                    توجد جلسة عمل محفوظة دون اتصال
                  </div>
                  <div className="tqf-offline-resume-user">
                    المستخدم: <b>{cachedOfflineSession.user?.name || cachedOfflineSession.user?.username}</b> ({cachedOfflineSession.user?.roleName || 'مستخدم'})
                  </div>
                  <div className="tqf-offline-resume-note">
                    تم التحقق من هذا الحساب مسبقاً عبر الخادم. يمكنك تأكيد المتابعة لتسجيل العمليات محلياً حتى عودة الاتصال، أو إدخال بيانات حساب آخر أدناه.
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="tqf-offline-confirm-btn"
                onClick={() => onResumeOffline && onResumeOffline(cachedOfflineSession)}
              >
                <span>متابعة العمل دون اتصال بهذا الحساب</span>
                <span aria-hidden="true">←</span>
              </button>
            </div>
          )}

          <form className="tqf-login-form" onSubmit={handleSubmit}>
            {/* Right Column in Card: Title */}
            <div className="tqf-card-title-col">
              <h1 id="tqf-login-title" className="tqf-main-title">
                <span>تسجيل</span>
                <span>الدخول</span>
              </h1>
            </div>

            {/* Middle Column in Card: Fields & System Subtitle */}
            <div className="tqf-card-fields-col">
              {loginError && (
                <div className="tqf-error-banner" role="alert">
                  <span className="tqf-error-icon">⚠</span>
                  <span className="tqf-error-text">{loginError}</span>
                  {onClearError && (
                    <button type="button" className="tqf-error-close" onClick={onClearError} aria-label="إغلاق">
                      ×
                    </button>
                  )}
                </div>
              )}

              {/* Username Field */}
              <div className="tqf-input-row">
                <label htmlFor="tqf-username-input" className="tqf-row-label">
                  اسم المستخدم
                </label>
                <div className="tqf-control-wrap">
                  {!isManualInput && activeUsers.length > 0 ? (
                    <select
                      id="tqf-username-input"
                      className="tqf-select-control"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      autoFocus
                    >
                      <option value="" disabled>
                        اختر الاسم...
                      </option>
                      {activeUsers.map((u) => (
                        <option key={u.username} value={u.username}>
                          {u.name ? `${u.name} (${u.username})` : u.username}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="tqf-username-input"
                      type="text"
                      className="tqf-text-control"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="اكتب اسم المستخدم..."
                      autoComplete="username"
                      required
                      autoFocus
                    />
                  )}

                  {activeUsers.length > 0 && (
                    <button
                      type="button"
                      className="tqf-toggle-input-btn"
                      onClick={() => setIsManualInput(!isManualInput)}
                      title={isManualInput ? 'اختيار من قائمة المستخدمين' : 'كتابة اسم المستخدم يدوياً'}
                    >
                      {isManualInput ? 'قائمة' : 'كتابة'}
                    </button>
                  )}
                </div>
              </div>

              {/* Password Field */}
              <div className="tqf-input-row">
                <label htmlFor="tqf-password-input" className="tqf-row-label">
                  كلمة المرور
                </label>
                <div className="tqf-control-wrap">
                  <input
                    id="tqf-password-input"
                    type="password"
                    className="tqf-text-control"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    required
                  />
                </div>
              </div>

              {/* System Subtitle & Version */}
              <div className="tqf-system-caption">
                نظام إدارة المصانع الذكي 2026
              </div>
            </div>

            {/* Left Column in Card: Prominent Action Button */}
            <div className="tqf-card-action-col">
              <button
                type="submit"
                className="tqf-submit-btn"
                disabled={isLoggingIn || !username || !password}
              >
                {isLoggingIn ? (
                  <span>جارٍ التحقق…</span>
                ) : (
                  <>
                    <span>دخول النظام</span>
                    <span className="tqf-btn-arrow" aria-hidden="true">←</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Explicit Local Mode Option */}
          {onSwitchToLocal && (
            <div className="tqf-local-option-footer">
              <button
                type="button"
                className="tqf-local-standalone-btn"
                onClick={onSwitchToLocal}
                title="فتح نسخة تجريبية محلية على هذا المتصفح"
              >
                <span className="tqf-local-btn-icon">💾</span>
                <span className="tqf-local-btn-content">
                  <span className="tqf-local-btn-title">فتح نسخة تجريبية محلية على هذا الجهاز</span>
                  <span className="tqf-local-btn-desc">تخزين داخل المتصفح فقط · بيانات مستقلة تمامًا عن الخادم المركزي</span>
                </span>
                <span className="tqf-local-btn-arrow" aria-hidden="true">←</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Bottom Left: Circular Red Seal Icon */}
      <div className="tqf-bottom-seal" title="معتمد لسلامة وجودة الغذاء" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="rgba(255,255,255,0.2)" />
        </svg>
      </div>

      {/* Network / Offline Status Badge */}
      <div className="tqf-login-status-badge">
        <span className={`tqf-status-dot ${isServerOnline ? 'online' : 'offline'}`} />
        <span>{isServerOnline ? 'الخادم المركزي متصل' : 'العمل دون اتصال (محلي)'}</span>
        {onSwitchToLocal && (
          <button
            type="button"
            className="tqf-local-switch-link"
            onClick={onSwitchToLocal}
            title="العمل ببيانات محلية على هذا الجهاز دون اتصال بالخادم"
          >
            | وضع محلي
          </button>
        )}
      </div>
    </div>
  )
}

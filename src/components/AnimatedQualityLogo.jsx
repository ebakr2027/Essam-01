import React, { useEffect, useId, useState } from 'react'

export default function AnimatedQualityLogo() {
  const rawId = useId().replaceAll(':', '')
  const orbitId = `quality-logo-orbit-${rawId}`
  const metalId = `quality-logo-metal-${rawId}`
  const oceanId = `quality-logo-ocean-${rawId}`
  const landId = `quality-logo-land-${rawId}`
  const glowId = `quality-logo-glow-${rawId}`
  const [reduceMotion, setReduceMotion] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ))

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const updatePreference = event => setReduceMotion(event.matches)
    setReduceMotion(preference.matches)
    preference.addEventListener?.('change', updatePreference)
    return () => preference.removeEventListener?.('change', updatePreference)
  }, [])

  const globe = (
    <g filter={`url(#${glowId})`}>
      <circle r="10" fill={`url(#${oceanId})`} />
      <path d="M-6,-2 Q-3,-6 0,-3 T5,-1 T2,5 T-4,4 Z" fill={`url(#${landId})`} opacity=".9" />
      <path d="M4,-5 Q6,-7 8,-4 T6,0 Z" fill={`url(#${landId})`} opacity=".9" />
      <circle r="10" fill="none" stroke="rgba(255,255,255,.65)" strokeWidth="1" />
      <path d="M-5,-5 Q0,-8 5,-5" fill="none" stroke="white" strokeLinecap="round" strokeWidth="1.5" opacity=".7" />
    </g>
  )

  return (
    <svg
      className="animated-quality-logo"
      viewBox="-20 -20 340 160"
      role="img"
      aria-label="شعار The Quality Food المتحرك"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={metalId} x1="0%" y1="0%" x2="100%" y2="0%">
          {!reduceMotion && <animate attributeName="x1" values="-100%;100%" dur="4s" repeatCount="indefinite" />}
          <stop offset="0%" stopColor="#a7adb3" />
          <stop offset="20%" stopColor="#ffffff" />
          <stop offset="40%" stopColor="#939ba3" />
          <stop offset="60%" stopColor="#e2e6e9" />
          <stop offset="80%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#949ba2" />
        </linearGradient>
        <radialGradient id={oceanId} cx="30%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#4b6cb7" />
          <stop offset="100%" stopColor="#182848" />
        </radialGradient>
        <linearGradient id={landId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#85d985" />
          <stop offset="100%" stopColor="#2e8b57" />
        </linearGradient>
        <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2" result="globeGlow" />
          <feMerge><feMergeNode in="globeGlow" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <path id={orbitId} d="M150,60 m-130,0 a130,42 0 1,0 260,0 a130,42 0 1,0 -260,0" fill="none" />
      </defs>

      <g className="quality-logo-float">
        <ellipse
          cx="150"
          cy="60"
          rx="130"
          ry="42"
          fill="none"
          stroke={`url(#${metalId})`}
          strokeWidth="3"
          transform="rotate(-15 150 60)"
        />
        <text className="quality-logo-word" x="150" y="74" textAnchor="middle" fill={`url(#${metalId})`}>T.Q.F</text>
        <g transform="rotate(-15 150 60)" className="quality-logo-globe">
          {reduceMotion ? (
            <g transform="translate(20 60)">{globe}</g>
          ) : (
            <g>
              {globe}
              <animateMotion dur="4s" repeatCount="indefinite"><mpath href={`#${orbitId}`} /></animateMotion>
            </g>
          )}
        </g>
      </g>
    </svg>
  )
}

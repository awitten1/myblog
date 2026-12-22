'use client'

import React, { useEffect, useState } from 'react'
import './rabitq.css'

export type ThemeName = 'light' | 'dark'

/** Tracks the blog's data-theme attribute. */
export function useTheme(): ThemeName {
  const [theme, setTheme] = useState<ThemeName>('dark')
  useEffect(() => {
    const el = document.documentElement
    const read = () =>
      setTheme(el.getAttribute('data-theme') === 'light' ? 'light' : 'dark')
    read()
    const obs = new MutationObserver(read)
    obs.observe(el, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])
  return theme
}

/** Hex colors for three.js. Mirrors the CSS variables in rabitq.css. */
export const PALETTE = {
  dark: {
    surface: '#101317',
    fg: '#dcd6cf',
    muted: '#7d848d',
    grid: '#39414b',
    o: '#6aa8ff',
    obar: '#ffb454',
    q: '#5ad6a0',
    err: '#ff6b81',
  },
  light: {
    surface: '#fbfaf8',
    fg: '#2d2a26',
    muted: '#8a857f',
    grid: '#c9c4bd',
    o: '#2563c9',
    obar: '#c56a00',
    q: '#0c8a5a',
    err: '#d0304c',
  },
}

export function Figure({
  caption,
  children,
}: {
  caption?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <figure className="rq-figure">
      <div className="rq-frame">{children}</div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  )
}

/** Renders children only after mount (Mafs and three.js need the DOM). */
export function ClientOnly({
  height,
  children,
}: {
  height: number
  children: React.ReactNode
}) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) return <div style={{ height }} />
  return <>{children}</>
}

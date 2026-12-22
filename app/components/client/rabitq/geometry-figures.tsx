'use client'

// The RaBitQ figures from the "RaBitQ and TurboQuant, seen as geometry"
// explainer, ported to React. The sphere is three.js; the rest are 2-D canvas.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useTheme, ThemeName } from './figure'
import './rabitq.css'

/* -------------------------------------------------------------------------- */
/* Palette and small helpers                                                  */
/* -------------------------------------------------------------------------- */

const PAL = {
  light: {
    bg: '#ffffff', ink: '#14161a', soft: '#4d565b', rule: '#d5dadb',
    o: '#0b5d63', code: '#d23f1f', tint: '#edf3f2', tint2: '#dbe8e7', hot: '#fbd9cf',
  },
  dark: {
    bg: '#0d1416', ink: '#e9efef', soft: '#a9b6b8', rule: '#2b383b',
    o: '#5cc3c8', code: '#ff7f5f', tint: '#142124', tint2: '#1c2f32', hot: '#54271c',
  },
}
type Pal = (typeof PAL)['dark']
type G = CanvasRenderingContext2D

const PI = Math.PI
const R = Math.random
const gs = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * PI * R())
const rad = (d: number) => (d * PI) / 180
const deg = (r: number) => (r * 180) / PI
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))

let FONT = 'system-ui, sans-serif'

const line = (g: G, x1: number, y1: number, x2: number, y2: number, c: string, w = 1.5, dash: number[] = []) => {
  g.strokeStyle = c
  g.lineWidth = w
  g.setLineDash(dash)
  g.beginPath()
  g.moveTo(x1, y1)
  g.lineTo(x2, y2)
  g.stroke()
  g.setLineDash([])
}
const dot = (g: G, x: number, y: number, r: number, c: string) => {
  g.fillStyle = c
  g.beginPath()
  g.arc(x, y, r, 0, 2 * PI)
  g.fill()
}
const arrow = (g: G, x1: number, y1: number, x2: number, y2: number, c: string, w = 3) => {
  const a = Math.atan2(y2 - y1, x2 - x1)
  const s = 4 + w * 2.6
  line(g, x1, y1, x2 - s * 0.7 * Math.cos(a), y2 - s * 0.7 * Math.sin(a), c, w)
  g.fillStyle = c
  g.beginPath()
  g.moveTo(x2, y2)
  for (const t of [0.42, -0.42]) g.lineTo(x2 - s * Math.cos(a + t), y2 - s * Math.sin(a + t))
  g.fill()
}
type TextOpts = { b?: boolean; z?: number; a?: CanvasTextAlign; v?: CanvasTextBaseline; halo?: string }
const text = (g: G, s: string, x: number, y: number, c: string, o: TextOpts = {}) => {
  g.font = `${o.b ? 600 : 400} ${o.z || 14}px ${FONT}`
  g.textAlign = o.a || 'left'
  g.textBaseline = o.v || 'middle'
  if (o.halo) {
    g.strokeStyle = o.halo
    g.lineWidth = 5
    g.strokeText(s, x, y)
  }
  g.fillStyle = c
  g.fillText(s, x, y)
}

function prepare(c: HTMLCanvasElement): [G, number, number] | null {
  const w = c.clientWidth
  const h = c.clientHeight
  if (!w) return null
  const d = Math.min(window.devicePixelRatio || 1, 2)
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
    c.width = Math.round(w * d)
    c.height = Math.round(h * d)
  }
  const g = c.getContext('2d')!
  g.setTransform(d, 0, 0, d, 0, 0)
  g.clearRect(0, 0, w, h)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  FONT = getComputedStyle(document.body).fontFamily || FONT
  return [g, w, h]
}

/** A canvas that repaints after every render, on resize and on theme change. */
function useCanvas(draw: (g: G, w: number, h: number, C: Pal) => void) {
  const ref = useRef<HTMLCanvasElement>(null)
  const theme = useTheme()
  const drawRef = useRef(draw)
  drawRef.current = draw
  const themeRef = useRef(theme)
  themeRef.current = theme
  const paint = useCallback(() => {
    const c = ref.current
    const p = c && prepare(c)
    if (p) drawRef.current(p[0], p[1], p[2], PAL[themeRef.current])
  }, [])
  useEffect(() => {
    paint()
  })
  useEffect(() => {
    const ro = new ResizeObserver(paint)
    if (ref.current) ro.observe(ref.current)
    return () => ro.disconnect()
  }, [paint])
  return ref
}

function tween(ms: number, f: (t: number) => void) {
  if (window.matchMedia('(prefers-reduced-motion:reduce)').matches) return f(1)
  const t0 = performance.now()
  const step = (t: number) => {
    const u = clamp((t - t0) / ms, 0, 1)
    f(u < 0.5 ? 4 * u * u * u : 1 - (2 - 2 * u) ** 3 / 2)
    if (u < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

function Seg<T extends number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: [T, string][]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div>
      <span className="rqg-lab">{label}</span>
      <div className="rqg-seg" role="group" aria-label={label}>
        {options.map(([v, name]) => (
          <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

function Frame({ caption, children }: { caption?: React.ReactNode; children: React.ReactNode }) {
  return (
    <figure className="rq-figure rqg">
      <div className="rqg-frame">{children}</div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  )
}

type Caption = { caption?: React.ReactNode }

/* -------------------------------------------------------------------------- */
/* 1. The sphere cut into code cells (three.js)                               */
/* -------------------------------------------------------------------------- */

type V3 = number[]
type M3 = number[][]
const mul = (A: M3, B: M3): M3 => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]))
const app = (A: M3, v: V3): V3 => A.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2])
const T = (A: M3): M3 => [0, 1, 2].map((i) => A.map((r) => r[i]))
const dt = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const nm = (v: V3): V3 => {
  const l = Math.hypot(...v)
  return v.map((x) => x / l)
}
const rot = (k: V3, a: number): M3 => {
  const [x, y, z] = k
  const c = Math.cos(a)
  const s = Math.sin(a)
  const t = 1 - c
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ]
}
type Code = { d: V3; u: number[] }
const codesFor = (B: number): Code[] => {
  const n = 2 ** B
  const L = Array.from({ length: n }, (_, i) => i - (n - 1) / 2)
  const out: Code[] = []
  const seen = new Set<string>()
  for (const a of L)
    for (const b of L)
      for (const c of L) {
        const d = nm([a, b, c])
        const k = d.map((x) => x.toFixed(4)).join()
        if (!seen.has(k)) {
          seen.add(k)
          out.push({ d, u: [a, b, c].map((x) => x + (n - 1) / 2) })
        }
      }
  return out
}
const BOOKS: Record<number, Code[]> = { 1: codesFor(1), 2: codesFor(2), 3: codesFor(3) }

const GLOBE = {
  light: {
    a: [0.8, 0.905, 0.895], b: [0.95, 0.98, 0.975], hot: [1, 0.76, 0.68], line: [0.1, 0.42, 0.45],
    edge: (al: number) => `rgba(6,60,65,${al})`, corner: '#0b4a4f', o: '#073b3f', code: '#d23f1f',
    codeLabel: '#c23414', halo: 'rgba(255,255,255,.85)',
  },
  dark: {
    a: [0.075, 0.2, 0.215], b: [0.12, 0.29, 0.31], hot: [0.62, 0.27, 0.19], line: [0.36, 0.76, 0.78],
    edge: (al: number) => `rgba(190,235,238,${al})`, corner: '#d5f1f2', o: '#f2f7f7', code: '#ff7f5f',
    codeLabel: '#ff9a80', halo: 'rgba(13,20,22,.85)',
  },
}

const GLOBE_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vN;
uniform mat3 M;
uniform float K, px;
uniform vec3 hot, cA, cB, cHot, cLine;
vec3 lev(float i) { return vec3(mod(i, K), mod(floor(i / K), K), floor(i / (K * K))) + .5; }
void main() {
  vec3 n = normalize(vN);
  vec3 c = M * n, a = abs(c);
  float m = -1.;
  vec3 b = vec3(1.);
  for (int i = 0; i < 64; i++) {
    float f = float(i);
    if (f >= K * K * K) break;
    vec3 y = normalize(lev(f));
    float s = dot(y, a);
    if (s > m + 1e-5) { m = s; b = y; }
  }
  float d = min(a.x, min(a.y, a.z));
  for (int i = 0; i < 64; i++) {
    float f = float(i);
    if (f >= K * K * K) break;
    vec3 y = normalize(lev(f));
    float l = distance(y, b);
    if (l > .01) d = min(d, (m - dot(y, a)) / l);
  }
  vec3 sg = sign(c) * b;
  float par = step(0., c.x * c.y * c.z);
  float h = fract(sin(dot(sg, vec3(12.98, 78.23, 37.71))) * 4375.5);
  float mixv = K < 1.5 ? par : h;
  vec3 col = mix(cA, cB, mixv);
  if (distance(sg, hot) < .02) col = cHot;
  float lit = .80 + .27 * max(0., dot(n, normalize(vec3(-.45, .6, .75))));
  col *= lit;
  col *= mix(.72, 1., smoothstep(0., .55, n.z));
  float w = px * 1.3 / max(n.z, .35);
  col = mix(cLine, col, smoothstep(w * .35, w, d));
  gl_FragColor = vec4(col, 1.);
}`

type GlobeApi = { render: () => void; turn: () => void; setBits: (b: number) => void }

export function RabitqGlobe({ caption }: Caption) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const ovRef = useRef<HTMLCanvasElement>(null)
  const apiRef = useRef<GlobeApi | null>(null)
  const theme = useTheme()
  const themeRef = useRef<ThemeName>(theme)
  const [bits, setBits] = useState(1)
  const [readout, setReadout] = useState({ ang: '', code: '' })

  useEffect(() => {
    const wrap = wrapRef.current!
    const ov = ovRef.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    wrap.prepend(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
    camera.position.z = 3
    const uniforms = {
      M: { value: new THREE.Matrix3() },
      K: { value: 1 },
      px: { value: 0.005 },
      hot: { value: new THREE.Vector3() },
      cA: { value: new THREE.Vector3() },
      cB: { value: new THREE.Vector3() },
      cHot: { value: new THREE.Vector3() },
      cLine: { value: new THREE.Vector3() },
    }
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 128, 96),
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `varying vec3 vN; void main() { vN = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: GLOBE_FRAGMENT,
      })
    )
    scene.add(sphere)

    // V: view rotation. P: codebook rotation. O: the data vector (world frame).
    let V = mul(rot([1, 0, 0], 0.38), rot([0, 1, 0], -0.5))
    let P = rot(nm([0.3, 1, 0.2]), 0.35)
    let O = app(T(V), nm([-0.12, 0.62, 0.78]))
    let HB = 1
    let tip = [0, 0]
    let last = ''

    const nearest = () => {
      const c = app(T(P), O)
      let b = BOOKS[HB][0]
      let m = -2
      for (const k of BOOKS[HB]) {
        const s = dt(k.d, c)
        if (s > m) {
          m = s
          b = k
        }
      }
      return { ...b, s: m }
    }

    function render() {
      const w = wrap.clientWidth
      if (!w) return
      const col = GLOBE[themeRef.current]
      const best = nearest()
      const VP = mul(V, P)
      renderer.setSize(w, w, false)
      uniforms.M.value.set(...(T(VP).flat() as [number, number, number, number, number, number, number, number, number]))
      uniforms.K.value = 2 ** (HB - 1)
      uniforms.px.value = 2 / (renderer.domElement.width * 0.9)
      uniforms.hot.value.fromArray(best.d)
      uniforms.cA.value.fromArray(col.a)
      uniforms.cB.value.fromArray(col.b)
      uniforms.cHot.value.fromArray(col.hot)
      uniforms.cLine.value.fromArray(col.line)
      renderer.render(scene, camera)

      const p = prepare(ov)
      if (!p) return
      const [g, , h] = p
      const r = (w / 2) * 0.9
      const xy = (v: V3): [number, number] => [w / 2 + v[0] * r, h / 2 - v[1] * r]
      if (HB === 1) {
        const s = 1 / Math.sqrt(3)
        for (let i = 0; i < 8; i++)
          for (let b = 0; b < 3; b++) {
            if ((i >> b) & 1) continue
            const f = (k: number) => [0, 1, 2].map((j) => ((k >> j) & 1 ? s : -s))
            const A = app(VP, f(i))
            const B = app(VP, f(i | (1 << b)))
            const z = (A[2] + B[2]) / 2
            line(g, ...xy(A), ...xy(B), col.edge(z > 0 ? 0.62 : 0.22), z > 0 ? 1.8 : 1.2, z > 0 ? [] : [4, 4])
          }
      }
      for (const k of BOOKS[HB]) {
        const v = app(VP, k.d)
        const q = xy(v)
        if (v[2] > 0) dot(g, ...q, HB === 3 ? 2.4 : 4.5, col.corner)
        else if (HB === 1) dot(g, ...q, 3, col.edge(0.3))
      }
      const o = app(V, O)
      const c = app(VP, best.d)
      const c0: [number, number] = [w / 2, h / 2]
      dot(g, ...c0, 3.5, col.o)
      // Dotted arc on the sphere between the vector and its code.
      const ang = Math.acos(clamp(best.s, -1, 1))
      if (ang > 0.01) {
        g.strokeStyle = col.code
        g.lineWidth = 3
        g.setLineDash([2, 6])
        g.beginPath()
        for (let i = 0; i <= 30; i++) {
          const t = i / 30
          const q = xy([0, 1, 2].map((j) => (Math.sin((1 - t) * ang) * o[j] + Math.sin(t * ang) * c[j]) / Math.sin(ang)))
          i ? g.lineTo(...q) : g.moveTo(...q)
        }
        g.stroke()
        g.setLineDash([])
      }
      const co = xy(o)
      const cc = xy(c)
      arrow(g, ...c0, ...cc, col.code, 3.4)
      arrow(g, ...c0, ...co, col.o, 3.8)
      tip = co
      const lab = (s: string, a: number[], b: number[], color: string) => {
        const dx = a[0] - b[0]
        const dy = a[1] - b[1]
        const l = Math.hypot(dx, dy) || 1
        text(g, s, a[0] + (dx / l) * 17, a[1] + (dy / l) * 17, color, { b: true, z: 20, a: 'center', halo: col.halo })
      }
      lab('o', co, cc, col.o)
      lab('ō', cc, co, col.codeLabel)

      const angText = deg(ang).toFixed(0) + '°'
      const codeText =
        HB === 1 ? best.u.join(' ') : best.u.map((x) => x.toString(2).padStart(HB, '0')).join(' ')
      if (angText + codeText !== last) {
        last = angText + codeText
        setReadout({ ang: angText, code: codeText })
      }
    }

    let drag: { x: number; y: number; o: boolean } | null = null
    const down = (e: PointerEvent) => {
      const b = wrap.getBoundingClientRect()
      const x = e.clientX - b.left
      const y = e.clientY - b.top
      drag = { x, y, o: app(V, O)[2] > -0.1 && Math.hypot(x - tip[0], y - tip[1]) < 30 }
      wrap.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!drag) return
      const b = wrap.getBoundingClientRect()
      const x = e.clientX - b.left
      const y = e.clientY - b.top
      const r = (b.width / 2) * 0.9
      if (drag.o) {
        let u = (x - b.width / 2) / r
        let v = (b.height / 2 - y) / r
        const l = Math.hypot(u, v)
        if (l > 0.995) {
          u *= 0.995 / l
          v *= 0.995 / l
        }
        O = app(T(V), nm([u, v, Math.sqrt(1 - u * u - v * v)]))
      } else {
        V = mul(mul(rot([1, 0, 0], (y - drag.y) / r), rot([0, 1, 0], (x - drag.x) / r)), V)
      }
      drag.x = x
      drag.y = y
      render()
    }
    const up = () => (drag = null)
    wrap.addEventListener('pointerdown', down)
    wrap.addEventListener('pointermove', move)
    wrap.addEventListener('pointerup', up)
    wrap.addEventListener('pointercancel', up)

    const ro = new ResizeObserver(render)
    ro.observe(wrap)
    apiRef.current = {
      render,
      turn() {
        const P0 = P
        const k = nm([gs(), gs(), gs()])
        const a = 1.2 + R() * 1.9
        tween(1100, (t) => {
          P = mul(rot(k, a * t), P0)
          render()
        })
      },
      setBits(b) {
        HB = b
        render()
      },
    }
    render()
    return () => {
      apiRef.current = null
      ro.disconnect()
      wrap.removeEventListener('pointerdown', down)
      wrap.removeEventListener('pointermove', move)
      wrap.removeEventListener('pointerup', up)
      wrap.removeEventListener('pointercancel', up)
      sphere.geometry.dispose()
      ;(sphere.material as THREE.Material).dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  useEffect(() => {
    themeRef.current = theme
    apiRef.current?.render()
  }, [theme])

  return (
    <Frame caption={caption}>
      <div className="rqg-globe" ref={wrapRef}>
        <canvas
          ref={ovRef}
          role="img"
          aria-label="A sphere divided into cells, one per code. A vector o points into one cell and is replaced by that cell's code vector."
        />
      </div>
      <div className="rqg-ctl">
        <Seg
          label="Bits per dimension"
          options={[[1, '1'], [2, '2'], [3, '3']]}
          value={bits}
          onChange={(b) => {
            setBits(b)
            apiRef.current?.setBits(b)
          }}
        />
        <button className="rqg-btn" onClick={() => apiRef.current?.turn()}>
          Turn the codebook
        </button>
      </div>
      <div className="rqg-num">
        <div className="rqg-c">
          <b>{readout.ang}</b>angle from vector to code
        </div>
        <div>
          <b>{readout.code}</b>stored code
        </div>
      </div>
    </Frame>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. What the random rotation does to one vector's coordinates               */
/* -------------------------------------------------------------------------- */

const N = 64
const rotateVec = (x: number[]) => {
  const A: number[][] = []
  for (let i = 0; i < N; i++) {
    const r = Array.from({ length: N }, gs)
    for (let k = 0; k < 2; k++)
      for (const q of A) {
        let s = 0
        for (let j = 0; j < N; j++) s += q[j] * r[j]
        for (let j = 0; j < N; j++) r[j] -= s * q[j]
      }
    const l = Math.hypot(...r)
    A.push(r.map((y) => y / l))
  }
  return A.map((q) => q.reduce((s, y, j) => s + y * x[j], 0))
}
const angCode = (x: number[]) =>
  deg(Math.acos(clamp(x.reduce((s, y) => s + Math.abs(y), 0) / Math.sqrt(N), -1, 1)))
const signed = (v: number) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(3)
const PRESETS: ((i: number) => number)[] = [
  (i) => (i === 11 ? 1 : 0),
  (i) => (i % 8 === 3 ? (i % 16 === 3 ? 1 : -1) : 0),
  (i) => (i % 3 === 1 ? -1 : 1) * 0.88 ** i,
]
const presetVec = (k: number) => {
  const r = Array.from({ length: N }, (_, i) => PRESETS[k](i))
  const l = Math.hypot(...r)
  return r.map((x) => x / l)
}

function Bars({ x, all, title }: { x: number[]; all: number[]; title: string }) {
  const [k, setK] = useState(11)
  const L = 36
  const ref = useCanvas((g, w, h, C) => {
    const hi = Math.max(0.2, ...all) * 1.04
    const lo = Math.min(-0.2, ...all) * 1.04
    const top = 30
    const bot = h - 42
    const y = (t: number) => top + ((hi - t) / (hi - lo)) * (bot - top)
    const bw = (w - L - 9) / N
    text(g, title, 0, 9, C.ink, { b: true })
    for (const t of hi < 0.55 ? [-0.4, -0.2, 0, 0.2, 0.4] : [-0.5, 0, 0.5, 1])
      if (t >= lo && t <= hi) {
        line(g, L, y(t), w, y(t), t ? C.rule : C.soft, 1)
        text(g, (t < 0 ? '−' : '') + Math.abs(t), L - 8, y(t), C.soft, { a: 'right', z: 13 })
      }
    g.fillStyle = C.tint2
    g.fillRect(L + k * bw, top, bw, bot - top)
    x.forEach((t, i) => {
      const X = L + i * bw
      const p = Math.max(0.6, bw * 0.14)
      g.fillStyle = C.o
      g.fillRect(X + p, Math.min(y(0), y(t)), bw - 2 * p, Math.abs(y(t) - y(0)))
      g.fillStyle = C.code
      g.fillRect(X + p * 0.4, y(t < 0 ? -1 / 8 : 1 / 8) - 1.3, bw - p * 0.8, 2.6)
    })
    for (const d of [1, 16, 32, 48, 64]) text(g, d + '', L + (d - 0.5) * bw, bot + 13, C.soft, { a: 'center', z: 13 })
    text(g, 'dimension', L + (w - L) / 2, bot + 31, C.soft, { a: 'center', z: 13 })
  })
  const pick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    setK(clamp(Math.floor(((e.clientX - b.left - L) / (b.width - L - 9)) * N), 0, N - 1))
  }
  return (
    <div>
      <canvas ref={ref} style={{ height: 270 }} onPointerMove={pick} onPointerDown={pick} />
      <div className="rqg-note">
        Dimension {k + 1}: coordinate {signed(x[k])}, code {x[k] < 0 ? '−' : '+'}0.125. Point at a bar to read it.
      </div>
    </div>
  )
}

export function RabitqRotationBars({ caption }: Caption) {
  const [pre, setPre] = useState(0)
  const v0 = useMemo(() => presetVec(pre), [pre])
  const [v1, setV1] = useState<number[] | null>(null)
  useEffect(() => setV1(rotateVec(v0)), [v0])
  const after = v1 || v0
  const all = [...v0, ...after]
  return (
    <Frame caption={caption}>
      <div className="rqg-ctl">
        <Seg
          label="Start from"
          options={[[0, 'One spike'], [1, 'Eight big'], [2, 'Decaying']]}
          value={pre}
          onChange={setPre}
        />
        <button className="rqg-btn" onClick={() => setV1(rotateVec(v0))}>
          Rotate again
        </button>
      </div>
      <div className="rqg-two">
        <div>
          <Bars x={v0} all={all} title="Before: one bar per dimension" />
          <div className="rqg-num">
            <div>
              <b>{angCode(v0).toFixed(0)}°</b>angle to its 1-bit code, before
            </div>
          </div>
        </div>
        <div>
          <Bars x={after} all={all} title="After: same vector, new coordinates" />
          <div className="rqg-num">
            <div className="rqg-c">
              <b>{v1 ? angCode(v1).toFixed(0) + '°' : ''}</b>angle to its 1-bit code, after
            </div>
          </div>
        </div>
      </div>
    </Frame>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. The slice through o and q: raw code vs. code ÷ ⟨ō, o⟩                   */
/* -------------------------------------------------------------------------- */

const M_SAMPLES = 450
const sampleCodes = (Dm: number) => {
  const S: [number, number][] = []
  for (let k = 0; k < M_SAMPLES; k++) {
    let s1 = 0
    let s2 = 0
    for (let i = 0; i < Dm; i++) {
      const z = gs()
      s1 += Math.abs(z)
      s2 += z * z
    }
    const a = s1 / Math.sqrt(Dm * s2)
    let c2 = 0
    for (let i = 0; i < Dm - 2; i++) {
      const z = gs()
      c2 += z * z
    }
    const g = gs()
    S.push([(Math.sqrt(1 - a * a) * g) / Math.sqrt(g * g + c2), a])
  }
  return S
}

export function RabitqTangentSlice({ caption }: Caption) {
  const [mode, setMode] = useState(0)
  const [st, setSt] = useState(0) // 0 = raw code, 1 = stretched to the tangent plane
  const [dimExp, setDimExp] = useState(6)
  const [th, setTh] = useState(50)
  const [S, setS] = useState<[number, number][]>([])
  const Dm = 2 ** dimExp
  useEffect(() => setS(sampleCodes(Dm)), [Dm])

  const t = rad(th)
  const c = Math.cos(t)
  const s = Math.sin(t)
  const E = S.map(([x, a]) => {
    const k = 1 + st * (1 / a - 1)
    return { x: x * k, y: a * k, e: k * (a * c + x * s) }
  })
  const es = E.map((p) => p.e)
  const mean = es.length ? es.reduce((a, x) => a + x, 0) / es.length : NaN
  const sd = es.length ? Math.sqrt(es.reduce((a, x) => a + (x - mean) ** 2, 0) / es.length) : NaN

  const cone = useCanvas((g, w, h, C) => {
    const u = Math.min(w / 1.85, h / 1.2)
    const x0 = w * 0.43
    const y0 = h - u * 0.05 - 4
    const X = (x: number) => x0 + x * u
    const Y = (y: number) => y0 - y * u
    g.strokeStyle = C.soft
    g.lineWidth = 1.2
    g.beginPath()
    g.arc(X(0), Y(0), u, -PI, 0)
    g.stroke()
    line(g, X(-0.75), Y(1), X(0.75), Y(1), C.soft, 1.2, [5, 5])
    text(g, 'tangent plane', X(-0.76), Y(1) - 12, C.soft, { z: 13 })
    line(g, X(0), Y(0), X(s * 1.04), Y(c * 1.04), C.ink, 2.5)
    g.globalAlpha = 0.16
    for (const p of E.slice(0, 60)) line(g, X(p.x), Y(p.y), X(p.e * s), Y(p.e * c), C.code, 1)
    g.globalAlpha = 0.5
    for (const p of E) dot(g, X(p.x), Y(p.y), 2.6, C.code)
    g.globalAlpha = 0.55
    for (const p of E)
      line(g, X(p.e * s - c * 0.016), Y(p.e * c + s * 0.016), X(p.e * s + c * 0.016), Y(p.e * c - s * 0.016), C.code, 1)
    g.globalAlpha = 1
    arrow(g, X(0), Y(0), X(0), Y(1), C.o, 3.6)
    arrow(g, X(0), Y(0), X(s), Y(c), C.ink, 3)
    line(g, X(0), Y(1), X(c * s), Y(c * c), C.o, 2, [6, 4])
    dot(g, X(c * s), Y(c * c), 5.5, C.o)
    text(g, 'o', X(0) - 9, Y(1) - 15, C.o, { b: true, z: 18, a: 'right' })
    text(g, 'q', X(s * 1.1) + 4, Y(c * 1.1), C.ink, { b: true, z: 18 })
    if (th > 14) text(g, 'true ⟨o, q⟩', X(c * s) + 10, Y(c * c) + 16, C.o, { b: true, z: 13, halo: C.bg })
  })

  const hist = useCanvas((g, w, h, C) => {
    const lo = -0.4
    const hi = 1.5
    const n = 76
    const b = Array(n).fill(0)
    const X = (x: number) => ((x - lo) / (hi - lo)) * w
    for (const x of es) {
      const i = Math.floor(((x - lo) / (hi - lo)) * n)
      if (i >= 0 && i < n) b[i]++
    }
    const m = Math.max(1, ...b)
    const y0 = h - 26
    const H = h - 60
    g.fillStyle = C.code
    b.forEach((k, i) => k && g.fillRect((i * w) / n + 0.5, y0 - (k / m) * H, w / n - 1, (k / m) * H))
    line(g, 0, y0, w, y0, C.soft, 1)
    for (const x of [0, 0.5, 1]) text(g, x + '', X(x), h - 11, C.soft, { a: 'center', z: 13 })
    line(g, X(c), 18, X(c), y0, C.o, 2.5)
    text(g, 'true value', X(c) + (c > 0.8 ? -7 : 7), 10, C.o, { b: true, z: 14, a: c > 0.8 ? 'right' : 'left' })
  })

  const pickMode = (v: number) => {
    setMode(v)
    const a = st
    tween(900, (u) => setSt(a + (v - a) * u))
  }

  return (
    <Frame caption={caption}>
      <div className="rqg-ctl">
        <Seg
          label="Estimate with"
          options={[[0, 'Raw code ō'], [1, 'ō ÷ ⟨ō, o⟩']]}
          value={mode}
          onChange={pickMode}
        />
        <label>
          <span className="rqg-lab">
            Dimensions: <b>{Dm.toLocaleString()}</b>
          </span>
          <input type="range" min={3} max={11} step={1} value={dimExp} onChange={(e) => setDimExp(+e.target.value)} />
        </label>
        <label>
          <span className="rqg-lab">
            Angle of q: <b>{th}°</b>
          </span>
          <input type="range" min={0} max={85} step={1} value={th} onChange={(e) => setTh(+e.target.value)} />
        </label>
      </div>
      <div className="rqg-two rqg-wide">
        <canvas ref={cone} style={{ aspectRatio: '1.55' }} />
        <div>
          <canvas ref={hist} style={{ height: 250 }} />
          <div className="rqg-num">
            <div>
              <b>{c.toFixed(2)}</b>true ⟨o, q⟩
            </div>
            <div className="rqg-c">
              <b>{es.length ? mean.toFixed(2) : ''}</b>average estimate
            </div>
            <div>
              <b>{es.length ? sd.toFixed(3) : ''}</b>typical error
            </div>
          </div>
        </div>
      </div>
    </Frame>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. More bits: grid points pushed onto the circle                           */
/* -------------------------------------------------------------------------- */

type Dir = { t: number; p: number[][] }
const dirs = (B: number): Dir[] => {
  const n = 2 ** B
  const L = Array.from({ length: n }, (_, i) => i - (n - 1) / 2)
  const m: Record<string, Dir> = {}
  for (const a of L)
    for (const b of L) {
      const t = Math.atan2(b, a)
      const key = t.toFixed(5)
      ;(m[key] = m[key] || { t, p: [] }).p.push([a, b])
    }
  return Object.values(m).sort((a, b) => a.t - b.t)
}

export function RabitqGridCircle({ caption }: Caption) {
  const [CB, setCB] = useState(2)
  const [pos, setPos] = useState(66)
  const dragging = useRef(false)

  const ref = useCanvas((g, w, _h, C) => {
    const u = w / 2.7
    const X = (x: number) => w / 2 + x * u
    const Y = (y: number) => w / 2 - y * u
    const D = dirs(CB)
    const A = rad(pos)
    const n = D.length
    const s = 1.18 / ((2 ** CB - 1) / 2)
    const df = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
    const k = D.reduce((a, d) => (df(d.t, A) < df(a.t, A) ? d : a))
    D.forEach((d, i) => {
      const p = D[(i + n - 1) % n].t - (i ? 0 : 2 * PI)
      const q = D[(i + 1) % n].t + (i === n - 1 ? 2 * PI : 0)
      g.fillStyle = d === k ? C.hot : i % 2 ? C.tint2 : C.bg
      g.beginPath()
      g.moveTo(X(0), Y(0))
      g.arc(X(0), Y(0), u, -(d.t + p) / 2, -(d.t + q) / 2, true)
      g.fill()
    })
    g.strokeStyle = C.soft
    g.lineWidth = 1.3
    g.beginPath()
    g.arc(X(0), Y(0), u, 0, 2 * PI)
    g.stroke()
    for (const d of D) {
      for (const p of d.p) dot(g, X(p[0] * s), Y(p[1] * s), CB === 3 ? 2.6 : 4, C.soft)
      const e = Math.max(...d.p.map((p) => Math.hypot(p[0], p[1]) * s))
      g.globalAlpha = d === k ? 0.9 : 0.35
      line(g, X(0), Y(0), X(Math.cos(d.t) * Math.max(1, e)), Y(Math.sin(d.t) * Math.max(1, e)), d === k ? C.code : C.soft, 1, [3, 4])
      g.globalAlpha = 1
      dot(g, X(Math.cos(d.t)), Y(Math.sin(d.t)), d === k ? 6 : 3.8, C.code)
    }
    const o = [Math.cos(A), Math.sin(A)]
    arrow(g, X(0), Y(0), X(o[0]), Y(o[1]), C.o, 3.6)
    const sgn = Math.sin(k.t - A) > 0 ? -1 : 1
    text(g, 'o', X(o[0] * 1.12) + 10 * sgn * -Math.sin(A), Y(o[1] * 1.12) - 10 * sgn * Math.cos(A), C.o, {
      b: true, z: 18, a: 'center', halo: C.bg,
    })
    arrow(g, X(0), Y(0), X(Math.cos(k.t)), Y(Math.sin(k.t)), C.code, 3)
  })

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging.current) return
    const b = e.currentTarget.getBoundingClientRect()
    setPos(Math.round((deg(Math.atan2(b.top + b.height / 2 - e.clientY, e.clientX - b.left - b.width / 2)) + 360) % 360))
  }

  return (
    <Frame caption={caption}>
      <div className="rqg-ctl">
        <Seg label="Bits per dimension" options={[[1, '1'], [2, '2'], [3, '3']]} value={CB} onChange={setCB} />
        <label>
          <span className="rqg-lab">
            Position of o: <b>{pos}°</b>
          </span>
          <input type="range" min={0} max={359} step={1} value={pos} onChange={(e) => setPos(+e.target.value)} />
        </label>
      </div>
      <div className="rqg-square">
        <canvas
          ref={ref}
          style={{ aspectRatio: '1', cursor: 'grab' }}
          onPointerDown={(e) => {
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            move(e)
          }}
          onPointerMove={move}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        />
      </div>
    </Frame>
  )
}

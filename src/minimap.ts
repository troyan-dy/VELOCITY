// Course radar for the flight HUD and a compact route preview for the menu.
// Geometry is read from the course guide curve only, so this module works
// with any track exposing finish, gates and at(). World X is east, -Z north.

export interface RouteGate { x: number; z: number; s: number; yaw: number; radius: number }
export interface RoutePoint { x: number; z: number; yaw: number }
export interface Route {
  finish: number
  gates: readonly RouteGate[]
  at: (s: number, side?: number) => RoutePoint
}
export interface RadarState {
  x: number; z: number; s: number; yaw: number
  /** Zero-based index of the next gate; gates.length once finished. */
  next: number
  /** Direction of travel, preferred over the nose heading for wrong-way checks. */
  course?: number
}
/** A bend between two near-straight stretches. A positive angle turns right. */
export interface Turn { start: number; apex: number; end: number; angle: number }

/** Radar disc radius in view units. */
export const RADIUS = 56
/** The craft sits below the disc centre to show more of the route ahead. */
export const CRAFT_Y = 18
/** View units per metre: about 740 m ahead and 380 m behind are visible. */
export const SCALE = 0.1
/** Distance from the guide curve, in metres, shown as off route. */
export const OFF_ROUTE = 80
/** Travelling more than ~110 degrees away from the route reads as wrong way. */
export const WRONG_WAY = 1.9

const SVG = 'http://www.w3.org/2000/svg'
const TURN_EDGE_RANGE = 1000
// Geometry invariants, enforced by tests/minimap.test.mjs:
// - The craft origin (0, CRAFT_Y) lies strictly inside every rim limit passed
//   to pin() (tether R-3, gate R-5, turn R-6), so every off-screen cue sits on
//   the bearing from the craft.
// - Cues on the rim keep CUE_GAP between centres. Inside the disc a turn
//   chevron may come within INNER_GAP of the gate, which still clears the
//   gate halo (4.6) plus the chevron half-height (3.2).
const CUE_GAP = 10
const INNER_GAP = 8
// Start and finish closer than this fraction of the smaller preview side
// count as a closed loop when aiming the route gradient.
const LOOP_GAP = 0.15
let uid = 0

export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const deg = (r: number) => r * 180 / Math.PI
const fmt = (v: number) => String(Math.round(v * 100) / 100)
const station = (track: Route, s: number) =>
  Math.min(track.finish, Math.max(0, Number.isFinite(s) ? s : 0))

// Heading-up projection: x to the right of the craft, y down the screen.
export function project(x: number, z: number, ox: number, oz: number, yaw: number, scale = SCALE) {
  const dx = x - ox, dz = z - oz, sin = Math.sin(yaw), cos = Math.cos(yaw)
  return { x: (dx * cos + dz * sin) * scale, y: (dz * cos - dx * sin) * scale }
}

// The SVG transform equivalent to project() for coordinates baked by SCALE,
// shifted so the craft sits at (0, CRAFT_Y).
export function radarTransform(x: number, z: number, yaw: number) {
  return `translate(0 ${CRAFT_Y}) rotate(${fmt(-deg(yaw))}) translate(${fmt(-x * SCALE)} ${fmt(-z * SCALE)})`
}

// Intersect the ray from (0, originY) through the icon with the circular rim.
// The craft sits below the centre, so a radial clamp would point sideways
// targets down. The origin must lie strictly inside a positive radius or the
// ray could miss the rim; such calls throw instead of returning NaN.
export function pin(x: number, y: number, limit: number, originY = 0) {
  if (!(limit > 0) || !Number.isFinite(limit) || !(Math.abs(originY) < limit)) {
    throw new RangeError(`pin origin ${originY} must lie inside radius ${limit}`)
  }
  if (x*x + y*y <= limit*limit) return { x, y, edge: false }
  const d = Math.hypot(x, y - originY)
  const dx = x/d, dy = (y - originY)/d
  const reach = Math.sqrt(limit*limit - (originY*dx)**2) - originY*dy
  return { x: dx*reach, y: originY + dy*reach, edge: true }
}

// Evenly spaced stations along the guide curve, both ends included.
export function sample(track: Route, from = 0, to = track.finish, step = 20) {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / step)), out: RoutePoint[] = []
  for (let i = 0; i <= n; i++) out.push(track.at(from + (to - from) * i / n))
  return out
}

// Splits the route into bends wherever the heading changes faster than
// minRate (rad/m) in one direction; bends below minAngle are ignored.
export function findTurns(track: Route, step = 10, minAngle = 0.2, minRate = 0.0004): Turn[] {
  const turns: Turn[] = []
  let seg: { s: number; ds: number; d: number }[] = []
  let sign = 0, total = 0, start = 0
  const close = () => {
    if (sign && Math.abs(total) >= minAngle) {
      // The apex is where half of the heading change has been made.
      const half = Math.abs(total) / 2
      let acc = 0, apex = seg[seg.length - 1].s
      for (const p of seg) {
        const turned = Math.abs(p.d)
        if (acc + turned >= half) {
          apex = p.s - p.ds * (1 - (half - acc) / turned)
          break
        }
        acc += turned
      }
      turns.push({ start, apex, end: seg[seg.length - 1].s, angle: total })
    }
    seg = []
    sign = 0
    total = 0
  }
  const n = Math.max(1, Math.ceil(track.finish / step))
  let prevS = 0, prevYaw = track.at(0).yaw
  for (let i = 1; i <= n; i++) {
    const s = track.finish * i / n, yaw = track.at(s).yaw, ds = s - prevS
    const d = wrap(yaw - prevYaw)
    const dir = Math.abs(d) > minRate * ds ? Math.sign(d) : 0
    if (dir !== sign) {
      close()
      sign = dir
      start = prevS
    }
    if (dir) {
      seg.push({ s, ds, d })
      total += d
    }
    prevS = s
    prevYaw = yaw
  }
  close()
  return turns
}

// Indices of the next turns whose apex is still ahead of station s.
export function upcoming(turns: readonly Turn[], s: number, count = 2) {
  const at = Number.isFinite(s) ? Math.max(0, s) : 0
  const out: number[] = []
  for (let i = 0; i < turns.length && out.length < count; i++) {
    if (turns[i].apex > at) out.push(i)
  }
  return out
}

// Offset from the guide point at the craft's station and whether it is off route.
export function routeStatus(track: Route, f: RadarState, limit = OFF_ROUTE) {
  const p = track.at(station(track, f.s))
  const dx = f.x - p.x, dz = f.z - p.z, sin = Math.sin(p.yaw), cos = Math.cos(p.yaw)
  const heading = typeof f.course === 'number' && Number.isFinite(f.course) ? f.course : f.yaw
  const distance = Math.hypot(dx, dz)
  return {
    x: p.x, z: p.z, distance,
    side: dx * cos + dz * sin,
    forward: dx * sin - dz * cos,
    off: distance > limit || Math.abs(wrap(heading - p.yaw)) > WRONG_WAY,
  }
}

// Route fraction and the one-based number of the gate being approached.
export function progress(track: Route, s: number, next: number) {
  const total = track.gates.length
  const passed = Math.min(total, Math.max(0, Math.floor(next) || 0))
  const done = passed >= total
  const fraction = done ? 1 : track.finish > 0 ? station(track, s) / track.finish : 0
  const current = done ? total : passed + 1
  return { fraction, done, current, total, label: current + '/' + total }
}

// Rotates a planform so start→finish points right, then scales it uniformly
// into a width×height box. Rotation without mirroring keeps geometry exact.
export function fit(points: readonly { x: number; z: number }[], width: number, height: number, pad = 4) {
  const a = points[0], b = points[points.length - 1]
  const dx = b.x - a.x, dz = b.z - a.z
  const spin = Math.hypot(dx, dz) > 1e-6 ? -Math.atan2(dz, dx) : 0
  const sin = Math.sin(spin), cos = Math.cos(spin)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of points) {
    const x = p.x * cos - p.z * sin, y = p.x * sin + p.z * cos
    minX = Math.min(minX, x); maxX = Math.max(maxX, x)
    minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  const scale = Math.min(
    (width - 2 * pad) / Math.max(maxX - minX, 1e-9),
    (height - 2 * pad) / Math.max(maxY - minY, 1e-9))
  const ox = (width - (minX + maxX) * scale) / 2, oy = (height - (minY + maxY) * scale) / 2
  const place = (x: number, z: number) =>
    ({ x: (x * cos - z * sin) * scale + ox, y: (x * sin + z * cos) * scale + oy })
  return { scale, spin, place, points: points.map(p => place(p.x, p.z)) }
}

function node<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K,
  attrs: Record<string, string | number> = {}, parent?: Element) {
  const e = doc.createElementNS(SVG, tag)
  for (const k in attrs) e.setAttribute(k, String(attrs[k]))
  parent?.append(e)
  return e
}

function flag(el: Element, name: string, on: boolean) {
  if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on)
}

function line(points: readonly { x: number; y: number }[]) {
  return 'M' + points.map(p => fmt(p.x) + ' ' + fmt(p.y)).join('L')
}

// A gate drawn across the route at its true width, in baked radar units.
function tick(g: RouteGate) {
  const c = Math.cos(g.yaw) * g.radius, s = Math.sin(g.yaw) * g.radius
  return `M${fmt((g.x - c) * SCALE)} ${fmt((g.z - s) * SCALE)}` +
    `L${fmt((g.x + c) * SCALE)} ${fmt((g.z + s) * SCALE)}`
}

export class Minimap {
  readonly element: SVGSVGElement
  readonly track: Route
  readonly turns: Turn[]
  readonly apexes: RoutePoint[]
  readonly map: SVGGElement
  readonly ahead: SVGPathElement
  readonly ticks: SVGPathElement
  readonly arcs: SVGPathElement[]
  readonly gate: SVGGElement
  readonly bar: SVGPathElement
  readonly marks: SVGGElement[]
  readonly north: SVGGElement
  readonly arc: SVGCircleElement
  readonly count: SVGTextElement
  readonly tether: SVGLineElement
  private last = { next: -2, pct: -1, turns: '-' }

  constructor(host: HTMLElement, track: Route) {
    const doc = host.ownerDocument, id = 'vmm' + ++uid, R = RADIUS
    const bake = (p: RoutePoint) => ({ x: p.x * SCALE, y: p.z * SCALE })
    this.track = track
    this.turns = findTurns(track)
    this.apexes = this.turns.map(t => track.at(t.apex))

    const svg = node(doc, 'svg', {
      class: 'vmm-radar', viewBox: `${-R - 4} ${-R - 4} ${2 * R + 8} ${2 * R + 20}`,
      fill: 'none', role: 'img', 'aria-label': 'Карта трассы',
    })
    this.element = svg
    const defs = node(doc, 'defs', {}, svg)
    const glow = node(doc, 'radialGradient', { id: id + '-bg' }, defs)
    node(doc, 'stop', { offset: 0, 'stop-color': '#04151b', 'stop-opacity': 0.7 }, glow)
    node(doc, 'stop', { offset: 0.85, 'stop-color': '#071a20', 'stop-opacity': 0.55 }, glow)
    node(doc, 'stop', { offset: 1, 'stop-color': '#0a2027', 'stop-opacity': 0 }, glow)
    const fade = node(doc, 'radialGradient', { id: id + '-fade' }, defs)
    node(doc, 'stop', { offset: 0.72, 'stop-color': '#fff' }, fade)
    node(doc, 'stop', { offset: 1, 'stop-color': '#000' }, fade)
    const mask = node(doc, 'mask', {
      id: id + '-mask', maskUnits: 'userSpaceOnUse', x: -R, y: -R, width: 2 * R, height: 2 * R,
    }, defs)
    node(doc, 'circle', { r: R, fill: `url(#${id}-fade)` }, mask)
    node(doc, 'circle', { class: 'vmm-disc', r: R + 3, fill: `url(#${id}-bg)` }, svg)

    // The route is baked once; each frame only moves this group. The mask
    // sits on an untransformed parent so it stays fixed to the disc.
    const masked = node(doc, 'g', { mask: `url(#${id}-mask)` }, svg)
    this.map = node(doc, 'g', {}, masked)
    const d = line(sample(track).map(bake))
    node(doc, 'path', { class: 'vmm-casing', d }, this.map)
    node(doc, 'path', { class: 'vmm-behind', d }, this.map)
    this.ahead = node(doc, 'path', {
      class: 'vmm-ahead', d, pathLength: track.finish,
      'stroke-dasharray': `${track.finish} ${track.finish}`,
    }, this.map)
    this.arcs = this.turns.map(t =>
      node(doc, 'path', { class: 'vmm-turn', d: line(sample(track, t.start, t.end, 10).map(bake)) }, this.map))
    this.ticks = node(doc, 'path', { class: 'vmm-gates' }, this.map)
    const end = track.gates[track.gates.length - 1]
    if (end) node(doc, 'path', { class: 'vmm-finish', d: tick(end) }, this.map)

    node(doc, 'circle', { class: 'vmm-ring', r: R }, svg)
    this.arc = node(doc, 'circle', {
      class: 'vmm-progress', r: R, pathLength: 100, transform: 'rotate(-90)', 'stroke-dasharray': '0 100',
    }, svg)
    this.north = node(doc, 'g', { class: 'vmm-north' }, svg)
    node(doc, 'path', { d: `M0 ${-R + 1}V${-R + 5}` }, this.north)
    this.tether = node(doc, 'line', { class: 'vmm-tether', x1: 0, y1: CRAFT_Y, x2: 0, y2: CRAFT_Y }, svg)
    this.marks = [0, 1].map(i => {
      const mark = node(doc, 'g', { class: 'vmm-mark', 'data-rank': i + 1 }, svg)
      node(doc, 'path', { d: 'M-1.6 -3.2 1.8 0-1.6 3.2' }, mark)
      return mark
    })
    this.gate = node(doc, 'g', { class: 'vmm-gate' }, svg)
    node(doc, 'circle', { class: 'vmm-halo', r: 4.6 }, this.gate)
    this.bar = node(doc, 'path', { class: 'vmm-bar' }, this.gate)
    node(doc, 'path', { class: 'vmm-tip', d: 'M0 -3.6 3 1.8H-3Z' }, this.gate)
    node(doc, 'path', { class: 'vmm-craft', d: 'M0 -5 3.6 3.4 0 1.7-3.6 3.4Z', transform: `translate(0 ${CRAFT_Y})` }, svg)
    this.count = node(doc, 'text', { class: 'vmm-count', x: 0, y: R + 12, 'text-anchor': 'middle' }, svg)

    host.replaceChildren(svg)
    const start = track.at(0)
    this.update({ x: start.x, z: start.z, s: 0, yaw: start.yaw, next: 0 })
  }

  update(f: RadarState) {
    if (!Number.isFinite(f.x) || !Number.isFinite(f.z) || !Number.isFinite(f.yaw)) return
    const { track, last } = this, R = RADIUS
    const s = station(track, f.s)
    const p = progress(track, s, f.next)
    const next = p.done ? -1 : p.current - 1

    this.map.setAttribute('transform', radarTransform(f.x, f.z, f.yaw))
    this.north.setAttribute('transform', `rotate(${fmt(-deg(f.yaw))})`)
    this.ahead.setAttribute('stroke-dashoffset', fmt(p.done ? -track.finish : -s))

    if (next !== last.next) {
      last.next = next
      this.retick(next)
      this.count.textContent = p.label
      this.element.setAttribute('aria-label', p.done ? 'Финиш' : `Ворота ${p.current} из ${p.total}`)
      flag(this.element, 'data-done', p.done)
    }
    const pct = Math.round(p.fraction * 1000) / 10
    if (pct !== last.pct) {
      last.pct = pct
      this.arc.setAttribute('stroke-dasharray', pct + ' 100')
    }

    const status = routeStatus(track, f)
    const off = next >= 0 && status.off
    flag(this.element, 'data-off', off)
    if (off) {
      const q = project(status.x, status.z, f.x, f.z, f.yaw), m = pin(q.x, q.y + CRAFT_Y, R - 3, CRAFT_Y)
      this.tether.setAttribute('x2', fmt(m.x))
      this.tether.setAttribute('y2', fmt(m.y))
    }

    let gatePos: ReturnType<typeof pin> | undefined
    if (next >= 0) {
      // Inside the disc the gate is a bar across its true heading; beyond
      // the edge it becomes a tip pointing towards it.
      const g = track.gates[next], q = project(g.x, g.z, f.x, f.z, f.yaw)
      const m = pin(q.x, q.y + CRAFT_Y, R - 5, CRAFT_Y)
      const turn = m.edge ? deg(Math.atan2(q.x, -q.y)) : deg(g.yaw - f.yaw)
      this.gate.setAttribute('transform', `translate(${fmt(m.x)} ${fmt(m.y)}) rotate(${fmt(turn)})`)
      flag(this.gate, 'data-edge', m.edge)
      gatePos = m
    }

    const ids = next >= 0 ? upcoming(this.turns, s) : []
    const key = ids.join()
    if (key !== last.turns) {
      last.turns = key
      this.arcs.forEach((arc, i) => {
        const rank = ids.indexOf(i)
        if (rank < 0) arc.removeAttribute('data-rank')
        else arc.setAttribute('data-rank', String(rank + 1))
      })
    }
    let prevMark: { x: number; y: number } | undefined
    this.marks.forEach((mark, i) => {
      const t = i < ids.length ? this.turns[ids[i]] : undefined
      let m: ReturnType<typeof pin> | undefined
      let rel = 0, side = 0
      if (t) {
        // A chevron on the inside of the bend points the way it turns.
        const a = this.apexes[ids[i]]
        rel = a.yaw - f.yaw
        side = Math.sign(t.angle)
        const q = project(a.x, a.z, f.x, f.z, f.yaw)
        const pos = pin(q.x + side * 5 * Math.cos(rel), q.y + CRAFT_Y + side * 5 * Math.sin(rel), R - 6, CRAFT_Y)
        // Inside the disc both upcoming chevrons sit on their bends; outside
        // it only an imminent primary turn ahead on-course may pin to the rim,
        // keeping far or wrong-way turns from stacking on the edge.
        const distM = Math.hypot(q.x, q.y) / SCALE
        const nearTurn = i === 0 && !off && q.y < 0
          && t.apex - s <= TURN_EDGE_RANGE && distM <= TURN_EDGE_RANGE
        const overlapsTurn = prevMark && Math.hypot(pos.x - prevMark.x, pos.y - prevMark.y) < CUE_GAP
        const gateGap = pos.edge || gatePos?.edge ? CUE_GAP : INNER_GAP
        const overlapsGate = gatePos && Math.hypot(pos.x - gatePos.x, pos.y - gatePos.y) < gateGap
        if ((!pos.edge || nearTurn) && !overlapsTurn && !overlapsGate) m = pos
      }
      flag(mark, 'data-idle', !m)
      flag(mark, 'data-edge', Boolean(m?.edge))
      if (!m) return
      prevMark = m
      mark.setAttribute('transform',
        `translate(${fmt(m.x)} ${fmt(m.y)}) rotate(${fmt(deg(rel) + (side > 0 ? 0 : 180))})`)
    })
  }

  // Upcoming gates after the emphasised one; passed gates are dropped.
  private retick(next: number) {
    const { gates } = this.track
    let d = ''
    for (let i = Math.max(0, next + 1); next >= 0 && i < gates.length - 1; i++) d += tick(gates[i])
    if (d) this.ticks.setAttribute('d', d)
    else this.ticks.removeAttribute('d')
    const g = next >= 0 ? gates[next] : undefined
    if (g) {
      const w = Math.max(g.radius * SCALE, 3.2)
      this.bar.setAttribute('d', `M${fmt(-w)} 0H${fmt(w)}`)
    }
  }
}

// Whole-course planform for the menu, turned to fill a landscape slot and
// shaded from an amber start to a cyan finish.
export function previewRoute(host: HTMLElement, track: Route, width = 170, height = 55) {
  const doc = host.ownerDocument, id = 'vmm' + ++uid
  const view = fit(sample(track, 0, track.finish, 25), width, height, 5)
  const pts = view.points, a = pts[0], b = pts[pts.length - 1]
  let gx2 = b.x, gy2 = b.y
  // Closed or nearly closed loops put start and finish close together; aim
  // the gradient across the widest span from start so it stays visible.
  if (Math.hypot(gx2 - a.x, gy2 - a.y) < LOOP_GAP * Math.min(width, height)) {
    let best = 0
    for (const p of pts) {
      const dist = Math.hypot(p.x - a.x, p.y - a.y)
      if (dist > best) { best = dist; gx2 = p.x; gy2 = p.y }
    }
    if (best < 1) { gx2 = a.x + Math.max(width, 1); gy2 = a.y }
  }
  const km = (track.finish / 1000).toFixed(2).replace('.', ',')
  const svg = node(doc, 'svg', {
    class: 'vmm-preview', viewBox: `0 0 ${width} ${height}`, fill: 'none',
    role: 'img', 'aria-label': `Схема трассы: ${km} км, ворот: ${track.gates.length}`,
  })
  const grad = node(doc, 'linearGradient', {
    id: id + '-route', gradientUnits: 'userSpaceOnUse',
    x1: fmt(a.x), y1: fmt(a.y), x2: fmt(gx2), y2: fmt(gy2),
  }, node(doc, 'defs', {}, svg))
  node(doc, 'stop', { offset: 0, 'stop-color': '#ffae4e' }, grad)
  node(doc, 'stop', { offset: 1, 'stop-color': '#8eefff' }, grad)
  const d = line(pts)
  node(doc, 'path', { class: 'vmm-casing', d }, svg)
  node(doc, 'path', { class: 'vmm-line', d, stroke: `url(#${id}-route)` }, svg)
  const { gates } = track
  let dots = ''
  for (let i = 0; i < gates.length - 1; i++) {
    const p = view.place(gates[i].x, gates[i].z)
    dots += `M${fmt(p.x)} ${fmt(p.y)}h0`
  }
  if (dots) node(doc, 'path', { class: 'vmm-dots', d: dots }, svg)
  const end = gates[gates.length - 1]
  if (end) {
    const half = 3.6 / view.scale, c = Math.cos(end.yaw) * half, s = Math.sin(end.yaw) * half
    const p = view.place(end.x - c, end.z - s), q = view.place(end.x + c, end.z + s)
    node(doc, 'path', { class: 'vmm-finish', d: `M${fmt(p.x)} ${fmt(p.y)}L${fmt(q.x)} ${fmt(q.y)}` }, svg)
  }
  node(doc, 'circle', { class: 'vmm-start', cx: fmt(a.x), cy: fmt(a.y), r: 2.4 }, svg)
  host.replaceChildren(svg)
  return svg
}

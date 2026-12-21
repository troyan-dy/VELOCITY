import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CRAFT_Y, Minimap, OFF_ROUTE, findTurns, fit, pin, previewRoute, progress,
  project, radarTransform, routeStatus, sample, upcoming,
} from '../src/minimap.ts'

const near = (actual, expected, eps = 1e-6, label = '') =>
  assert.ok(Math.abs(actual - expected) <= eps, `${label} expected ${expected}, got ${actual}`)

// Same integration scheme as the game course: 1 m steps along a heading.
function makeTrack(yawAt, finish = 2000) {
  const pts = [{ x: 0, z: 0, yaw: yawAt(0) }]
  for (let s = 1; s <= finish + 50; s++) {
    const yaw = yawAt(s), p = pts[s - 1], mid = (yaw + p.yaw) / 2
    pts.push({ x: p.x + Math.sin(mid), z: p.z - Math.cos(mid), yaw })
  }
  const at = (s, side = 0) => {
    const i = Math.max(0, Math.min(pts.length - 2, Math.floor(s))), t = s - i
    const a = pts[i], b = pts[i + 1], yaw = a.yaw + (b.yaw - a.yaw) * t
    return {
      x: a.x + (b.x - a.x) * t + side * Math.cos(yaw),
      z: a.z + (b.z - a.z) * t + side * Math.sin(yaw),
      yaw,
    }
  }
  const gates = []
  for (let s = 250; s <= finish; s += 250) gates.push({ s, radius: s === finish ? 23 : 17, ...at(s) })
  return { finish, gates, at }
}
const ramp = (s, a, b) => Math.min(1, Math.max(0, (s - a) / (b - a)))
// North, a 90° right bend at 500–700 m, then a 45° left bend at 1200–1400 m.
const bends = makeTrack(s => ramp(s, 500, 700) * Math.PI / 2 - ramp(s, 1200, 1400) * Math.PI / 4)
const straight = makeTrack(() => 0)

test('projection is heading-up with right positive and behind downwards', () => {
  let p = project(0, -100, 0, 0, 0, 1)
  near(p.x, 0); near(p.y, -100)
  p = project(0, 50, 0, 0, 0, 1)
  near(p.y, 50)
  p = project(100, 0, 0, 0, Math.PI / 2, 1)
  near(p.x, 0); near(p.y, -100)
  p = project(0, 100, 0, 0, Math.PI / 2, 1)
  near(p.x, 100); near(p.y, 0)
  p = project(10, -90, 10, 10, 0, 0.1)
  near(p.x, 0); near(p.y, -10)
})

test('SVG radar transform matches the projection', () => {
  const states = [[0, 0, 0], [120, -800, 0.6], [-40, -3000, -2.4], [300, -5000, 3.1]]
  for (const [x, z, yaw] of states) {
    const m = radarTransform(x, z, yaw).match(
      /translate\(0 ([-\d.]+)\) rotate\(([-\d.]+)\) translate\(([-\d.]+) ([-\d.]+)\)/)
    assert.ok(m)
    const [cy, r, tx, ty] = m.slice(1).map(Number), a = r * Math.PI / 180
    for (const [px, pz] of [[x + 200, z - 300], [x - 150, z + 90], [x, z - 500]]) {
      const bx = px * 0.1 + tx, by = pz * 0.1 + ty
      const sx = bx * Math.cos(a) - by * Math.sin(a), sy = bx * Math.sin(a) + by * Math.cos(a) + cy
      const q = project(px, pz, x, z, yaw)
      near(sx, q.x, 0.05, 'x'); near(sy, q.y + CRAFT_Y, 0.05, 'y')
    }
  }
})

test('pin keeps inner points and clamps outer ones along their direction', () => {
  assert.deepEqual(pin(3, 4, 10), { x: 3, y: 4, edge: false })
  const p = pin(30, 40, 10)
  near(p.x, 6); near(p.y, 8); assert.equal(p.edge, true)
})

test('sample spans the whole route evenly', () => {
  const pts = sample(straight, 0, 2000, 20)
  assert.equal(pts.length, 101)
  near(pts[0].z, 0); near(pts.at(-1).z, -2000, 1e-6)
  near(pts[1].z - pts[0].z, -20, 1e-6)
})

test('turns are found with direction, size and apex', () => {
  const turns = findTurns(bends)
  assert.equal(turns.length, 2)
  near(turns[0].angle, Math.PI / 2, 0.02, 'right angle')
  near(turns[0].apex, 600, 10, 'right apex')
  near(turns[0].start, 500, 10); near(turns[0].end, 700, 10)
  near(turns[1].angle, -Math.PI / 4, 0.02, 'left angle')
  near(turns[1].apex, 1300, 10, 'left apex')
  assert.equal(findTurns(straight).length, 0)
  const wiggle = makeTrack(s => 0.05 * Math.sin(s / 50))
  assert.equal(findTurns(wiggle).length, 0)
})

test('upcoming returns the next two turns ahead of the craft', () => {
  const turns = [{ apex: 100 }, { apex: 400 }, { apex: 900 }]
  assert.deepEqual(upcoming(turns, 0), [0, 1])
  assert.deepEqual(upcoming(turns, 150), [1, 2])
  assert.deepEqual(upcoming(turns, 500), [2])
  assert.deepEqual(upcoming(turns, 1000), [])
})

test('off route by distance and by wrong-way travel', () => {
  const base = { x: 0, z: -300, s: 300, yaw: 0, next: 1 }
  let r = routeStatus(straight, base)
  assert.equal(r.off, false); near(r.side, 0)
  r = routeStatus(straight, { ...base, x: 50 })
  assert.equal(r.off, false); near(r.side, 50)
  r = routeStatus(straight, { ...base, x: -(OFF_ROUTE + 40) })
  assert.equal(r.off, true); near(r.side, -(OFF_ROUTE + 40))
  assert.equal(routeStatus(straight, { ...base, yaw: Math.PI }).off, true)
  assert.equal(routeStatus(straight, { ...base, yaw: Math.PI, course: 0 }).off, false)
  assert.equal(routeStatus(straight, { ...base, course: Math.PI }).off, true)
})

test('progress counts gates and reaches the finish', () => {
  assert.deepEqual(progress(bends, 0, 0), { fraction: 0, done: false, current: 1, total: 8, label: '1/8' })
  const mid = progress(bends, 1000, 3)
  near(mid.fraction, 0.5); assert.equal(mid.label, '4/8')
  const last = progress(bends, 2000, 7)
  assert.equal(last.done, false); assert.equal(last.current, 8); near(last.fraction, 1)
  const done = progress(bends, 2010, 8)
  assert.equal(done.done, true); assert.equal(done.label, '8/8'); near(done.fraction, 1)
  assert.equal(progress(bends, 500, 12).done, true)
  near(progress(bends, -5, 0).fraction, 0)
  near(progress(bends, NaN, 0).fraction, 0)
})

test('preview fit turns a north route landscape without distortion', () => {
  let view = fit(sample(straight), 170, 55, 5)
  near(view.points[0].x, 5, 1e-6); near(view.points.at(-1).x, 165, 1e-6)
  for (const p of view.points) near(p.y, 27.5, 1e-6)

  const world = sample(bends)
  view = fit(world, 170, 55, 5)
  const pts = view.points, a = pts[0], b = pts.at(-1)
  assert.ok(a.x < b.x)
  near(a.y, b.y, 1e-6)
  for (const p of pts) {
    assert.ok(p.x >= 5 - 1e-6 && p.x <= 165 + 1e-6 && p.y >= 5 - 1e-6 && p.y <= 50 + 1e-6)
  }
  for (const [i, j] of [[0, 40], [10, 90], [25, 100]]) {
    const ws = Math.hypot(world[i].x - world[j].x, world[i].z - world[j].z)
    near(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) / ws, view.scale, 1e-9)
  }
  const m = 50, cross = (p, q, r, y) => (q.x - p.x) * (r[y] - p[y]) - (q[y] - p[y]) * (r.x - p.x)
  assert.equal(Math.sign(cross(world[0], world[m], world.at(-1), 'z')), Math.sign(cross(a, pts[m], b, 'y')))
})

// Minimal DOM stand-in covering only the APIs the module uses.
class FakeNode {
  constructor(tag) { this.tag = tag; this.attrs = new Map(); this.children = []; this.textContent = '' }
  setAttribute(k, v) { this.attrs.set(k, String(v)) }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null }
  hasAttribute(k) { return this.attrs.has(k) }
  removeAttribute(k) { this.attrs.delete(k) }
  toggleAttribute(k, on) { if (on) this.attrs.set(k, ''); else this.attrs.delete(k); return on }
  append(...c) { this.children.push(...c) }
  replaceChildren(...c) { this.children = c }
}
const fakeHost = () => Object.assign(new FakeNode('div'), {
  ownerDocument: { createElementNS: (_ns, tag) => new FakeNode(tag) },
})
const all = n => [n, ...n.children.flatMap(all)]
const byClass = (root, cls) => all(root).filter(n => n.getAttribute('class') === cls)

test('Minimap mounts, tracks turns, flags off route and finishes', () => {
  const host = fakeHost()
  host.append(new FakeNode('span'))
  const radar = new Minimap(host, bends)
  assert.equal(host.children.length, 1)
  const svg = host.children[0]
  assert.equal(svg.getAttribute('class'), 'vmm-radar')
  assert.equal(byClass(svg, 'vmm-count')[0].textContent, '1/8')
  const arcs = byClass(svg, 'vmm-turn')
  assert.deepEqual(arcs.map(a => a.getAttribute('data-rank')), ['1', '2'])

  const p = bends.at(650)
  radar.update({ x: p.x, z: p.z, s: 650, yaw: p.yaw, next: 2 })
  assert.deepEqual(arcs.map(a => a.getAttribute('data-rank')), [null, '1'])
  assert.equal(byClass(svg, 'vmm-mark')[1].hasAttribute('data-idle'), true)
  assert.equal(svg.hasAttribute('data-off'), false)

  radar.update({ x: 200, z: -300, s: 300, yaw: 0, next: 1 })
  assert.equal(svg.hasAttribute('data-off'), true)

  radar.update({ x: 0, z: -10, s: 10, yaw: 0, next: 6 })
  assert.equal(byClass(svg, 'vmm-gate')[0].hasAttribute('data-edge'), true)
  assert.equal(svg.hasAttribute('data-off'), false)

  const last = bends.at(1950)
  radar.update({ ...last, s: 1950, next: 7 })
  assert.equal(svg.getAttribute('aria-label'), 'Ворота 8 из 8')
  const end = bends.at(2000)
  radar.update({ x: end.x, z: end.z, s: 2000, yaw: end.yaw, next: 8 })
  assert.equal(svg.hasAttribute('data-done'), true)
  assert.equal(byClass(svg, 'vmm-count')[0].textContent, '8/8')
  assert.equal(svg.getAttribute('aria-label'), 'Финиш')
  radar.update({ ...last, s: 1950, next: 7 })
  assert.equal(svg.hasAttribute('data-done'), false)
  assert.equal(svg.getAttribute('aria-label'), 'Ворота 8 из 8')
})

test('previewRoute replaces host content with a scoped gradient route', () => {
  const host = fakeHost()
  const first = previewRoute(host, bends)
  const second = previewRoute(host, straight)
  assert.deepEqual(host.children, [second])
  assert.equal(second.getAttribute('class'), 'vmm-preview')
  assert.match(second.getAttribute('aria-label'), /2,00 км, ворот: 8/)
  const stroke = s => byClass(s, 'vmm-line')[0].getAttribute('stroke')
  assert.match(stroke(second), /^url\(#vmm\d+-route\)$/)
  assert.notEqual(stroke(first), stroke(second))
})

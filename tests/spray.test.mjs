import test from 'node:test'
import assert from 'node:assert/strict'
import { courses } from '../src/course.ts'
import { paint } from '../src/render/maps.ts'
import { applyAtmosphere, toneNames } from '../src/render/atmosphere.ts'
import { hullMaterial, lit, retone, tideTone } from '../src/render/enamel.ts'
import { nozzleMaterial } from '../src/render/nozzle.ts'
import { Wake, carryLimit, sideslipCarry, sway } from '../src/render/wake.ts'
import { Flight } from '../src/flight.ts'

const key = [.517, .308, .187]  // hull sun key as tuned under tide
const sky = [.846, .741, .739]  // hull sky ambient as tuned under tide
const luma = c => .2126*c[0] + .7152*c[1] + .0722*c[2]
const near = (a, b) => Math.abs(a - b) < 1e-12

function materialsOf(u) {
  const hull = hullMaterial(u)
  const nozzle = nozzleMaterial({...u, power: {value: 0}, spool: {value: 0}, rotationPhase: {value: 0},
    boost: {value: 0}, drift: {value: 0}, flank: {value: 1}})
  const wake = new Wake(u)
  return {hull, nozzle, wake, wakes: wake.group.children.map(c => c.material)}
}

test('hull, nozzle, spray and foam read the one live course palette', () => {
  const u = paint()
  const {hull, nozzle, wakes} = materialsOf(u)
  for (const m of [hull, nozzle, ...wakes]) {
    assert.equal(m.uniforms.tone, u.tone)
    assert.equal(m.uniforms.mood, u.mood)
  }
  const declared = s => (s.match(/uniform vec3 tone\[/g) ?? []).length
  assert.equal(declared(hull.fragmentShader), 1)
  assert.equal(declared(nozzle.fragmentShader), 1)
  assert.equal(declared(wakes[0].fragmentShader), 1)
  assert.equal(declared(wakes[2].vertexShader), 1)
  assert.ok(hull.fragmentShader.includes('SUN_RIM-vec3('))
  assert.ok(nozzle.fragmentShader.includes('SKY_LOW-vec3('))
  assert.equal(new Set(wakes.map(m => m.uniforms.carry)).size, 1, 'droplets and foam share one carry')
})

test('scene light on the hull follows each course and returns exactly to tide', () => {
  const u = paint()
  const hull = hullMaterial(u)
  const live = name => hull.uniforms.tone.value[toneNames.indexOf(name)].toArray()
  const light = () => ({
    key: retone(key, live('SUN_RIM'), tideTone('SUN_RIM')),
    sky: retone(sky, live('HAZE'), tideTone('HAZE')),
  })
  assert.deepEqual(light(), {key, sky})
  const seen = {}
  for (const course of courses) {
    applyAtmosphere(u, course.id)
    seen[course.id] = light()
    for (const [base, c] of [[key, seen[course.id].key], [sky, seen[course.id].sky]])
      c.forEach((x, i) => assert.ok(x >= base[i]*.12 - 1e-12, `${course.id} keeps the livery channel ${i}`))
  }
  const polar = seen.polar, lagoon = seen.lagoon
  assert.ok(polar.key[2]/polar.key[0] > 2*key[2]/key[0], 'moonlight is cooler than the sunset key')
  assert.ok(polar.sky[2] > polar.sky[0], 'no sunset orange under the polar night')
  assert.ok(luma(polar.sky) < luma(sky) && luma(lagoon.sky) > luma(sky))
  assert.ok(new Set(courses.map(c => seen[c.id].sky.map(x => x.toFixed(3)).join())).size === courses.length)
  applyAtmosphere(u, 'tide')
  assert.deepEqual(light(), {key, sky})
})

test('lit emits typed GLSL that cancels exactly under the tide palette', () => {
  const expr = lit([1, .875, .852], 'MIST_HOT')
  const ref = tideTone('MIST_HOT').map(x => Number.isInteger(x) ? x.toFixed(1) : String(x)).join(',')
  assert.ok(expr.includes(`MIST_HOT-vec3(${ref})`))
  for (const n of expr.replaceAll('vec3', '').match(/\d[\d.e-]*/g)) assert.match(n, /[.e]/, `float literal ${n}`)
  const base = [.39, .149, .063]
  assert.deepEqual(retone(base, tideTone('SPARKLE'), tideTone('SPARKLE')), base)
})

test('spray carry follows the slide and mirrors for either drift direction', () => {
  for (const slip of [.02, .1, .25, .6])
    for (const bank of [-.5, 0, .3])
      for (const [boost, brake] of [[0, 0], [1, 0], [0, 1]]) {
        const c = sideslipCarry(slip, 70, bank, boost, brake)
        assert.ok(c < 0, 'nose right of travel slides, and flings water, to the left')
        assert.ok(near(sideslipCarry(-slip, 70, -bank, boost, brake), -c))
        assert.ok(near(sideslipCarry(-slip, 70, bank, boost, brake), -c))
      }
})

test('spray carry is zero in straight flight and at rest, bounded at boost speed', () => {
  for (const speed of [0, 30, 76, 120]) assert.equal(Math.abs(sideslipCarry(0, speed, .4, 1, 1)), 0)
  for (const slip of [-.4, .1, .4]) assert.equal(Math.abs(sideslipCarry(slip, 0, .4, 1, 1)), 0)
  let last = 0
  for (const speed of [10, 40, 76, 110, 250, 1e4]) {
    const c = Math.abs(sideslipCarry(.3, speed, .5, 1, 1))
    assert.ok(c > last && c < carryLimit, `bounded and growing at ${speed} m/s`)
    last = c
  }
  const cruise = Math.abs(sideslipCarry(.15, 60, .2, 0, 0))
  assert.ok(Math.abs(sideslipCarry(.15, 60, .2, 1, 0)) > cruise)
  assert.ok(Math.abs(sideslipCarry(.15, 60, .2, 0, 1)) > cruise)
})

test('carried sheets leave the wingtips in place and never cross the keel line', () => {
  assert.equal(sway(carryLimit, 0), 0)
  let last = 0, step = Infinity
  for (let age = .25; age <= 8; age += .25) {
    const shift = sway(carryLimit, age)
    assert.ok(shift > last && shift - last < step, 'drag spends the momentum')
    step = shift - last
    last = shift
    // Inner edge of the trailing foam sheet: froth reach at across = -1.
    assert.ok(.92 + .21*age - shift > .5, `trails stay distinct at age ${age}`)
  }
})

function flightAt(slip) {
  const history = Array.from({length: 24}, (_, i) =>
    ({x: 0, y: 1.1, z: -i*.6, yaw: 0, bank: 0, pitch: 0, time: i/120}))
  const now = history[history.length - 1]
  return {flight: {...now, speed: 72, slip, bank: .2, boost: 1, brake: 0, travel: 40}, history}
}

test('wake update measures sideslip without touching the trail or quality scaling', () => {
  const wake = new Wake(paint())
  const points = wake.group.children[2]
  const u = points.material.uniforms
  const rows = () => u.trail.value.map(v => v.toArray())
  const straight = flightAt(0)
  wake.update(straight.flight, straight.history, 800, .5)
  const path = rows()
  assert.equal(Math.abs(u.carry.value), 0)
  assert.equal(points.geometry.drawRange.count, Math.round(points.geometry.attributes.position.count*.5))
  const drift = flightAt(.2)
  wake.update(drift.flight, drift.history, 800, .5)
  assert.deepEqual(rows(), path, 'history rows are not bent a second time')
  assert.equal(u.carry.value, sideslipCarry(.2, 72, .2, 1, 0))
  assert.ok(u.carry.value < 0)
  wake.update(drift.flight, drift.history, 800, .5)
  assert.equal(u.carry.value, sideslipCarry(.2, 72, .2, 1, 0), 'deterministic')
})

// A real glider: 1.5 s from rest, then 0.3 s of full lock into a banked turn.
function bankedTurn(axis) {
  const flight = new Flight()
  flight.start()
  for (let i = 0; i < 180; i++) flight.tick({axis: 0, boost: false})
  for (let i = 0; i < 36; i++) flight.tick({axis, boost: false})
  const wake = new Wake(paint())
  const u = wake.group.children[2].material.uniforms
  wake.update(flight.sample(1), flight.history, 800, 1)
  // Droplets are thrown along trail[0].zw, the hull's right axis.
  const [, , rightX, rightZ] = u.trail.value[0].toArray()
  const [before, now] = flight.history.slice(-2)
  const lateral = (now.x - before.x)*rightX + (now.z - before.z)*rightZ
  return {flight, now, lateral, rightX, rightZ, carry: u.carry.value}
}

test('a real banked turn carries the spray the way the hull actually slides', () => {
  const left = bankedTurn(-1), right = bankedTurn(1)
  for (const run of [left, right]) {
    assert.equal(run.flight.phase, 'flying')
    assert.equal(run.flight.hits, 0, 'open water, no contact')
    assert.ok(run.flight.speed > 5)
    assert.ok(Math.abs(run.now.bank) > .02, 'the hull is banked')
    assert.ok(Math.abs(run.rightX - Math.cos(run.now.yaw)) < 1e-12)
    assert.ok(Math.abs(run.rightZ - Math.sin(run.now.yaw)) < 1e-12)
    assert.ok(Math.abs(run.lateral) > 1e-5, 'measurable sideways travel')
    assert.equal(Math.sign(run.carry), Math.sign(run.lateral), 'spray follows the actual slide')
  }
  assert.ok(right.lateral < 0 && right.carry < 0, 'a right turn slides, and throws water, to the left')
  assert.ok(left.now.bank*right.now.bank < 0, 'opposite banks')
  assert.ok(Math.abs(left.lateral + right.lateral) < 1e-9)
  assert.ok(Math.abs(left.carry + right.carry) < 1e-9)
})

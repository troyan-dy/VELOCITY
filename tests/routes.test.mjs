import test from 'node:test'
import assert from 'node:assert/strict'
import {
  at, bearing, clamp, collision, contact, courses, finish, gates, locate, slabs,
} from '../src/course.ts'

const deg = 180 / Math.PI
const [tide, ...fresh] = courses
const byId = Object.fromEntries(courses.map(c => [c.id, c]))
const median = list => [...list].sort((a, b) => a - b)[list.length >> 1]
const turning = c => {
  let sum = 0
  for (let s = 10; s <= c.finish; s += 10) sum += Math.abs(c.at(s).yaw - c.at(s - 10).yaw)
  return sum * deg / (c.finish / 1000)
}

test('four courses are charted in menu order with the full API', () => {
  assert.deepEqual(courses.map(c => c.id), ['tide', 'lagoon', 'canyon', 'polar'])
  assert.deepEqual(courses.map(c => c.name),
    ['Закатный пролив', 'Лазурные рифы', 'Стеклянный каньон', 'Полярный фронт'])
  for (const c of courses) {
    assert.ok(c.gates.length && c.slabs.length)
    assert.match(c.trait, /[а-яё]/i)
    for (const key of ['at', 'locate', 'collision', 'contact']) assert.equal(typeof c[key], 'function')
    assert.equal(c.gates.at(-1).s, c.finish)
    assert.ok(c.gates[0].s > 200, c.id + ' first gate inside the learning straight')
    for (let i = 1; i < c.gates.length; ++i) {
      assert.ok(c.gates[i].s - c.gates[i - 1].s >= 140, `${c.id} gates ${i - 1}/${i} too close`)
    }
    for (const g of c.gates) {
      // Four original slalom gates intentionally exclude the guide line.
      if (c !== tide) assert.ok(Math.abs(g.side) < g.radius)
      assert.ok(g.radius >= 13 && Number.isFinite(g.side))
      const p = c.at(g.s, g.side)
      assert.deepEqual([g.x, g.z, g.yaw], [p.x, p.z, p.yaw])
    }
  }
})

test('the original strait stays the default with its legacy aliases', () => {
  assert.equal(finish, 6430)
  assert.equal(tide.finish, finish)
  assert.equal(tide.gates, gates)
  assert.equal(tide.slabs, slabs)
  assert.equal(tide.at, at)
  assert.equal(tide.locate, locate)
  assert.equal(tide.collision, collision)
  assert.equal(tide.contact, contact)
  assert.equal(gates.length, 36)
  assert.deepEqual([gates[0].s, gates[0].side, gates[0].radius], [229, -9.6, 19.8])
  assert.deepEqual(at(100), { x: 0, z: -100, yaw: 0 })
  assert.deepEqual(slabs[0],
    { x: -74, z: -259, y: -2, w: 27, d: 38, h: 122, yaw: .055, lean: .457, pitch: -.04, seed: 47 })
  const last = slabs.at(-1)
  assert.deepEqual([last.w, last.d, last.h, last.y, last.grade], [5, 8, 4, 19, .25])
  slabs.forEach((rock, i) => assert.equal(rock.seed, i + 47))
})

test('layouts differ in length, gate count, turning and forgiveness', () => {
  assert.equal(new Set(courses.map(c => c.finish)).size, 4)
  assert.equal(new Set(courses.map(c => c.gates.length)).size, 4)
  const { lagoon, canyon, polar } = byId
  assert.ok(lagoon.finish >= 3000 && lagoon.finish <= 4000)
  assert.ok(canyon.finish >= 4000 && canyon.finish <= 5000)
  assert.ok(polar.finish >= 7000 && polar.finish <= 8000)
  assert.ok(courses.every(c => c === canyon || turning(c) < turning(canyon)))
  const radius = c => c.gates.reduce((sum, g) => sum + g.radius, 0) / c.gates.length
  assert.ok(courses.every(c => c === lagoon || radius(c) < radius(lagoon)))
})

test('new layouts stay flyable at racing speed without a guide', () => {
  for (const c of fresh) {
    for (let s = 0; s <= 200; s += 5) assert.equal(c.at(s).yaw, 0, `${c.id} bends at ${s}`)
    for (let s = 0; s <= c.finish + 300; s += 5) {
      assert.ok(Math.abs(c.at(s).yaw) * deg <= 75, `${c.id} heading at ${s}`)
      if (s > c.finish) continue
      const turn = Math.abs(c.at(s + 170).yaw - c.at(s).yaw) * deg
      assert.ok(turn < 38, `${c.id} turns ${turn.toFixed(1)}° after ${s}`)
    }
  }
})

test('course methods work when destructured and locate inverts at', () => {
  for (const c of courses) {
    const { at: chart, locate: find, contact: touch, collision: hit } = c
    assert.deepEqual(chart(120), { x: 0, z: -120, yaw: 0 })
    assert.equal(touch(0, 0, 0), 0)
    assert.equal(hit(0, 0), null)
    for (let s = 40; s < c.finish - 40; s += 97) {
      for (const side of [-10, 0, 10]) {
        const p = chart(s, side), r = find(p.x, p.z, s + 12)
        assert.ok(Math.abs(r.s - s) < .1 && Math.abs(r.side - side) < .1, `${c.id} locate at ${s}`)
      }
    }
  }
})

test('main lines and gate centres are clear on every course', () => {
  for (const c of courses) {
    for (let s = 0; s <= c.finish + 80; s += 2) {
      const p = c.at(s)
      assert.equal(c.contact(p.x, p.z, p.yaw), 0, `${c.id} line blocked at ${s}`)
    }
    let previous = c.at(0)
    for (const g of c.gates) {
      const dx = g.x - previous.x, dz = g.z - previous.z
      const length = Math.hypot(dx, dz), heading = bearing(dx, dz)
      for (let d = 0; d < length; d += .8) {
        const x = previous.x + dx * d / length, z = previous.z + dz * d / length
        assert.equal(c.contact(x, z, heading), 0, `${c.id} chord approaching ${g.s} at ${d}`)
      }
      assert.equal(c.contact(g.x, g.z, g.yaw), 0, `${c.id} gate ${g.s}`)
      previous = g
    }
  }
})

test('new courses keep corridors, apertures and relaunch runs open', () => {
  for (const c of fresh) {
    for (let s = 0; s <= c.finish + 80; s += 4) {
      for (const side of [-12, -6, 6, 12]) {
        const p = c.at(s, side)
        assert.equal(c.contact(p.x, p.z, p.yaw), 0, `${c.id} corridor ${s}/${side}`)
      }
    }
    for (const g of c.gates) {
      for (let o = 2 - g.radius; o <= g.radius - 2; o += 2) {
        const p = c.at(g.s, g.side + o)
        assert.equal(c.contact(p.x, p.z, g.yaw), 0, `${c.id} gate ${g.s} aperture ${o}`)
      }
    }
    // Mirrors Flight.relaunch: a centreline station aimed at the next gate.
    let last = 0
    for (const g of c.gates) {
      for (let s = last; s <= g.s; s += 10) {
        const p = c.at(clamp(s - 9, last, g.s - 86)), yaw = bearing(g.x - p.x, g.z - p.z)
        for (let d = 0; d <= 60; d += 2) {
          assert.equal(c.contact(p.x + Math.sin(yaw) * d, p.z - Math.cos(yaw) * d, yaw), 0,
            `${c.id} relaunch toward gate ${g.s}`)
        }
      }
      last = g.s + 2
    }
  }
})

test('new courses carry their own hazards and landmarks', () => {
  for (const c of fresh) {
    const low = c.slabs.filter(r => r.y <= 0)
    assert.ok(low.length >= 40, c.id + ' hazards')
    assert.deepEqual(c.slabs.map(r => r.seed), c.slabs.map((_, i) => i + 47))
    for (const r of c.slabs) {
      for (const v of [r.x, r.z, r.y, r.w, r.d, r.h, r.yaw, r.lean, r.pitch]) assert.ok(Number.isFinite(v))
      assert.ok(r.w > 0 && r.d > 0 && r.h > 0)
      assert.ok(r.y === -2 || r.y >= 20, `${c.id} stone ${r.seed} hangs too low`)
    }
    for (const r of low) assert.ok(c.contact(r.x, r.z), `${c.id} stone ${r.seed} is not solid`)
  }
  const high = c => c.slabs.filter(r => r.y > 0).length
  const heights = c => c.slabs.filter(r => r.y <= 0).map(r => r.h)
  assert.ok(high(byId.lagoon) >= 1)
  assert.ok(high(byId.canyon) >= 6)
  assert.ok(high(byId.polar) >= 20)
  assert.ok(median(heights(byId.lagoon)) < 30, 'lagoon skerries should stay low')
  assert.ok(median(heights(byId.canyon)) > 60, 'canyon walls should tower')
})

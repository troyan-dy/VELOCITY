import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { courses } from '../src/course.ts'
import { makeStones } from '../src/render/stone.ts'
import { makeRings } from '../src/render/rings.ts'
import { paint } from '../src/render/maps.ts'
import { applyAtmosphere, toneNames } from '../src/render/atmosphere.ts'
import { sunCamera } from '../src/render/sunlight.ts'
import { atmosphere } from '../src/render/sky.ts'

const shared = paint()
const cache = new Map()
const stonesOf = course => {
  if (!cache.has(course.id)) cache.set(course.id, makeStones({}, course.slabs))
  return cache.get(course.id)
}
const tone = (u, name) => u.tone.value[toneNames.indexOf(name)].toArray()
const same = (a, b) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9)

test('stone meshes on all courses keep suspended spans above 10 m and submerged rocks solid', () => {
  for (const course of courses) {
    const ranges = new Map(course.slabs.map(rock => [rock.seed, {min: Infinity, max: -Infinity}]))
    for (const sector of stonesOf(course).children) {
      const {position, detail} = sector.geometry.attributes
      for (let i = 0; i < position.count; ++i) {
        const r = ranges.get(detail.getY(i)), y = position.getY(i)
        r.min = Math.min(r.min, y)
        r.max = Math.max(r.max, y)
      }
    }
    for (const rock of course.slabs) {
      const r = ranges.get(rock.seed), where = `${course.id} stone ${rock.seed}`
      assert.ok(Number.isFinite(r.min) && Number.isFinite(r.max), 'missing mesh for ' + where)
      if (rock.y > 0) {
        assert.ok(r.min > 10, 'low suspended edge on ' + where)
      } else {
        assert.ok(r.min < 0 && r.max > 4, 'submerged rock must break the surface: ' + where)
        assert.ok(course.contact(rock.x, rock.z), 'missing collision for ' + where)
      }
    }
  }
})

test('tide keeps its original palette and four atmospheres are distinct', () => {
  const u = paint()
  assert.ok(same(tone(u, 'SKY_LOW'), [1, .537, .496]))
  assert.ok(same(tone(u, 'WATER_DEEP'), [.004, .068, .087]))
  assert.ok(same(tone(u, 'STONE_LIT'), [.966, .379, .201]))
  assert.ok(same(tone(u, 'GLOW'), [1, 1, 1]) && same(tone(u, 'SKY_KEY'), [1, 0, 0]))
  assert.ok(same(u.sunDir.value.toArray(), new T.Vector3(.337, .181, -1).normalize().toArray()))
  assert.deepEqual(u.mood.value.toArray(), [0, 0, 0, 0])
  const keys = new Set()
  for (const course of courses) {
    applyAtmosphere(u, course.id)
    keys.add(['SKY_LOW', 'SKY_HIGH', 'WATER_DEEP', 'STONE_LIT', 'SEA_FOG']
      .map(name => tone(u, name).map(x => x.toFixed(3)).join()).join('|'))
    assert.ok(Math.abs(u.sunDir.value.length() - 1) < 1e-9 && u.sunDir.value.y > 0)
    assert.equal(u.mood.value.x > 0, course.id === 'polar', 'aurora only over the polar front')
    assert.equal(u.mood.value.z > 0, course.id === 'lagoon', 'daylight ring contrast only over the reefs')
  }
  assert.equal(keys.size, courses.length)
  applyAtmosphere(u, 'tide')
  assert.ok(same(tone(u, 'SKY_LOW'), [1, .537, .496]))
  assert.equal((atmosphere.match(/#define [A-Z_]+ tone\[/g) ?? []).length, toneNames.length)
})

test('the sun shadow frame covers every stone vertex on each course', () => {
  const u = paint()
  const clip = new T.Matrix4(), p = new T.Vector3()
  for (const course of courses) {
    applyAtmosphere(u, course.id)
    const group = stonesOf(course)
    const camera = sunCamera(group, u.sunDir.value)
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    let worst = 0
    for (const sector of group.children) {
      const position = sector.geometry.attributes.position
      for (let i = 0; i < position.count; ++i) {
        p.fromBufferAttribute(position, i).applyMatrix4(clip)
        worst = Math.max(worst, Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))
      }
    }
    assert.ok(worst <= 1 + 1e-6, `${course.id} stones leave the shadow frame (${worst})`)
  }
})

test('rings rebuild per course, reuse materials and dispose replaced spans', () => {
  const rings = makeRings(shared)
  const materials = new Set(rings.group.children.map(ring => ring.material))
  assert.equal(materials.size, 2)
  assert.equal(rings.group.children[0].material.uniforms.clock, shared.clock)
  for (const course of courses) {
    const old = new Set(rings.group.children.map(ring => ring.geometry))
    let disposed = 0
    for (const geometry of old) geometry.addEventListener('dispose', () => disposed++)
    rings.build(course)
    assert.equal(disposed, old.size)
    const {children} = rings.group
    assert.equal(children.length, course.gates.length + 2)
    for (const ring of children) {
      assert.ok(materials.has(ring.material))
      const gate = course.gates[ring.geometry.attributes.gateIndex.getX(0)]
      assert.ok(Math.hypot(ring.position.x - gate.x, ring.position.z - gate.z) <= 4.001)
      assert.ok(ring.scale.x <= gate.radius)
    }
    assert.equal(new Set(children.map(ring => ring.geometry.attributes.gateIndex.getX(0))).size,
      course.gates.length)
  }
})

test('stage swaps chart buffers in place and keeps shared materials and uniforms', async () => {
  const { Stage } = await import('../src/render/world.ts')
  const u = paint()
  const stage = new Stage(u)
  assert.equal(stage.course.id, 'tide')
  const rock = stage.stones.children[0].material
  const mist = stage.mist.material, surf = stage.surf.material
  assert.equal(rock.uniforms.tone, u.tone)
  assert.equal(mist.uniforms.mood, u.mood)
  for (const course of [...courses.slice(1), courses[0]]) {
    const old = [...stage.stones.children.map(m => m.geometry), stage.mist.geometry, stage.surf.geometry]
    let disposed = 0
    for (const geometry of old) geometry.addEventListener('dispose', () => disposed++)
    assert.equal(stage.select(course), true)
    assert.equal(disposed, old.length)
    assert.equal(stage.course, course)
    const seeds = new Set()
    for (const sector of stage.stones.children) {
      assert.equal(sector.material, rock)
      const detail = sector.geometry.attributes.detail
      for (let i = 0; i < detail.count; i += 3) seeds.add(detail.getY(i))
    }
    const order = (a, b) => a - b
    assert.deepEqual([...seeds].sort(order), course.slabs.map(s => s.seed).sort(order))
    const wet = course.slabs.filter(s => s.y <= 0).length
    assert.equal(stage.mist.geometry.attributes.position.count, wet * 20)
    assert.ok(stage.surf.geometry.attributes.position.count > 0)
    assert.equal(stage.mist.material, mist)
    assert.equal(stage.surf.material, surf)
    assert.equal(stage.rings.group.children.length, course.gates.length + 2)
  }
  assert.ok(same(tone(u, 'SKY_LOW'), [1, .537, .496]))
  const kept = stage.mist.geometry
  assert.equal(stage.select(courses[0]), false)
  assert.equal(stage.mist.geometry, kept)
})

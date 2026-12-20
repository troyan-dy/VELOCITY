import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight, formatTime, penalty, step, topSpeed } from '../src/flight.ts'
import { at, contact, finish, gates } from '../src/course.ts'

function run(input, seconds = 140) {
  const f = new Flight()
  f.start()
  for (let i = 0; i < seconds / step && f.phase === 'flying'; i++) f.tick(input(f))
  return f
}
const idle = () => ({ axis: 0, boost: false })

test('stationary guide is clear and the race ends with every gate registered', () => {
  for (let s = 0; s <= finish; ++s) {
    const p = at(s)
    assert.equal(contact(p.x, p.z), 0)
  }
  const f = run(idle)
  assert.equal(f.next, gates.length)
  assert.equal(f.phase, 'finished')
  assert.equal(f.hits, 0)
  assert.equal(f.total, f.time + f.misses * penalty)
  assert.equal(formatTime(59.9998), '01:00,000')
})

test('normal digital controls can center all apertures and replenish boost', () => {
  const f = run(f => {
    const error = gates[f.next].side - f.side - f.lateral / 8.5
    return { axis: Math.abs(error) > 0.35 ? Math.sign(error) : 0, boost: true }
  })
  assert.equal(f.centered, gates.length)
  assert.equal(f.hits + f.misses, 0)
  assert.ok(f.energy > 0 && f.speed === topSpeed)
})

test('maximum speed crossing, miss and contact each fire once', () => {
  const f = new Flight(), events = []
  f.onCue = event => events.push(event)
  f.start()
  f.s = gates[0].s - 0.2
  f.speed = topSpeed
  f.side = 18
  for (let i = 0; i < 10; ++i) f.tick({ axis: 0, boost: true })
  assert.deepEqual(events, ['miss'])
  assert.equal(f.misses, 1)
  f.start()
  while (!f.hits && f.phase === 'flying') f.tick({ axis: 1, boost: false })
  assert.equal(f.hits, 1)
  assert.ok(f.speed < 50)
  for (let i = 0; i < 130; ++i) f.tick(idle())
  assert.equal(f.hits, 1)
  assert.ok(Math.abs(f.side) < 3)
})

test('pause is inert and restart reproduces the approach with no prior history', () => {
  const f = run(idle, 3.1)
  const pose = f.pose
  f.phase = 'paused'
  f.tick({ axis: 1, boost: true })
  assert.deepEqual(f.pose, pose)
  f.start()
  for(let i = 0; i < 372; i++) f.tick(idle())
  assert.deepEqual(f.pose, pose)
})

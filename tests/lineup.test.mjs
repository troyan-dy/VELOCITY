import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight, courses, gliders, penalty, step, topSpeed } from '../src/flight.ts'
import { plane } from '../src/course.ts'
import { Mixer } from '../src/sound.ts'
import { aim } from './pilot.mjs'

const close = (x, y, tol = 1e-5) => assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y)
function fly(f, seconds, axis = 0, boost = false, brake = false) {
  for (let i = 0; i < Math.round(seconds / step); ++i) f.tick({axis, boost, brake})
  return f
}
const launch = (glider, track) => {
  const f = new Flight(glider, track)
  f.start()
  return f
}
// What the HUD exposes. Frozen, so the pilot cannot write to the race.
const telemetry = f => Object.freeze({...f.pose, next: f.next, gliderId: f.glider.id, trackId: f.track.id})

// One digital key state is held for each 100 ms frame, as on a keyboard.
function race(f, boost, stop = () => false) {
  const keys = [], events = []
  let peak = 0
  f.onCue = e => events.push(e)
  while (f.phase === 'flying' && f.time < 110 && !stop(f)) {
    const {axis} = aim(telemetry(f))
    keys.push(axis)
    fly(f, .1, axis, boost)
    peak = Math.max(peak, f.speed)
  }
  return {keys, events, peak}
}

function clean(f, events) {
  const {gates} = f.track
  assert.equal(f.phase, 'finished')
  assert.equal(f.next, gates.length)
  assert.equal(f.misses + f.hits, 0)
  // Exactly one scoring cue per gate, in order, then the flag.
  assert.equal(events.length, gates.length + 1)
  assert.equal(events.at(-1), 'finish')
  assert.ok(events.slice(0, -1).every(e => e === 'gate' || e === 'center'), events.join())
  assert.equal(events.filter(e => e === 'center').length, f.centered)
  close(plane(gates.at(-1), f.x, f.z).forward, 0)
}

test('a flight is bound to its glider and course, and restart keeps both', () => {
  assert.deepEqual(courses.map(c => c.id), ['tide', 'lagoon', 'canyon', 'polar'])
  const legacy = new Flight()
  assert.equal(legacy.glider, gliders[0])
  assert.equal(legacy.track, courses[0])
  const a = fly(launch(gliders[1], courses[2]), 2, 0, true)
  const b = launch(gliders[2], courses[3])
  assert.equal(b.track, courses[3])
  assert.equal(b.glider, gliders[2])
  assert.equal(b.time, 0)
  a.start()
  assert.equal(a.track, courses[2])
  assert.equal(a.glider, gliders[1])
  assert.equal(a.time, 0)
})

test('the pilot keeps its legacy defaults and reads the course from telemetry', () => {
  const f = fly(launch(gliders[0], courses[0]), 2.5, 1)
  assert.deepEqual(aim(telemetry(f)), aim(f))
  assert.deepEqual(aim({...f.pose, next: f.next}), aim(f, .024, .32))
  assert.deepEqual(aim(f, .024, .32, courses[0]), aim(f))
  const c = fly(launch(gliders[2], courses[2]), 2.5, 1)
  assert.deepEqual(aim(telemetry(c)), aim(c))
  assert.deepEqual(aim(c, undefined, undefined, courses[2]), aim(c))
})

test('every course scores its own gate planes and adds the miss penalty', () => {
  for (const track of courses) {
    const g = track.gates[1], inward = -Math.sign(g.side) || 1
    for (const [offset, event] of [[0, 'center'], [inward * g.radius * .6, 'gate'], [inward * (g.radius + 2), 'miss']]) {
      const p = track.at(g.s, g.side + offset)
      const f = launch(gliders[0], track), events = []
      f.next = 1
      f.x = p.x - .17 * Math.sin(g.yaw)
      f.z = p.z + .17 * Math.cos(g.yaw)
      f.yaw = f.course = g.yaw
      f.speed = topSpeed
      f.onCue = e => events.push(e)
      fly(f, .05, 0, true)
      assert.deepEqual(events, [event], track.id)
      assert.equal(f.next, 2)
      assert.equal(f.misses, event === 'miss' ? 1 : 0)
      assert.equal(f.total, f.time + f.misses * penalty)
    }
  }
})

for (const track of courses) for (const glider of gliders) for (const boost of [false, true])
  test(`${glider.id} flies ${track.id} ${boost ? 'on boost' : 'at cruise'} from telemetry alone`, () => {
    const f = launch(glider, track)
    const {keys, events, peak} = race(f, boost)
    clean(f, events)
    if (boost) assert.ok(peak > glider.cruise + 10 && peak < glider.topSpeed + .5, String(peak))
    else assert.ok(peak < glider.cruise + .5, String(peak))

    // The key log alone replays the run exactly.
    const replay = launch(glider, track)
    for (const axis of keys) fly(replay, .1, axis, boost)
    assert.deepEqual(replay.pose, f.pose)
    assert.equal(replay.total, f.total)

    // The roll-out stays in clear water and leaves the score untouched.
    const scored = f.pose, total = f.total
    let speed = f.speed
    while (f.coasting) {
      f.coast()
      const frame = f.sample(1)
      assert.ok(frame.speed <= speed)
      speed = frame.speed
      assert.equal(track.contact(frame.x, frame.z, frame.yaw, frame.bank, frame.y), 0)
    }
    assert.deepEqual(f.pose, scored)
    assert.equal(f.total, total)

    f.start()
    assert.equal(f.glider, glider)
    assert.equal(f.track, track)
    assert.equal(f.phase, 'flying')
    assert.equal(f.time + f.next + f.misses + f.hits + f.afterFlag, 0)
    assert.equal(f.history.length, 1)
  })

for (const track of courses.slice(1))
  test(`Space on ${track.id} relaunches safely on its own chart`, () => {
    const {gates} = track
    const half = gates.length >> 1
    const mid = (gates[half - 1].s + gates[half].s) / 2
    for (const glider of gliders) {
      const f = launch(glider, track)
      const before = race(f, false, f => f.next >= half && f.s > mid)
      assert.equal(f.next, half)
      f.returnToRace()
      const time = f.time
      fly(f, .4)
      assert.equal(f.next, half)
      assert.ok(f.time > time && f.speed < 45 && Math.abs(f.side) < 4, glider.id)
      assert.equal(track.contact(f.x, f.z, f.yaw), 0)
      const after = race(f, false)
      const events = [...before.events, ...after.events]
      assert.equal(events.filter(e => e === 'return').length, 1)
      clean(f, events.filter(e => e !== 'return'))
    }
  })

// Minimal Web Audio stand-in: any unknown node property is an AudioParam.
const param = () => ({value: 0, setTargetAtTime(v) { this.value = v }, setValueAtTime(v) { this.value = v },
  linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}})
const node = () => new Proxy({connect: n => n, disconnect() {}, start() {}, stop() {}, setPeriodicWave() {}},
  {get: (o, k) => (k in o ? o[k] : (o[k] = param()))})
const audio = () => ({
  sampleRate: 8000, currentTime: 0, destination: node(),
  createGain: node, createBiquadFilter: node, createOscillator: node, createStereoPanner: node,
  createBufferSource: node, createDynamicsCompressor: node, createPeriodicWave: () => ({}),
  createBuffer: (channels, length) => ({getChannelData: () => new Float32Array(length)}),
})

test('engine audio follows each glider\'s own speed range and voice', () => {
  // White-box read of the mixer's private nodes after a single update.
  const listen = (glider, speed) => {
    const f = launch(glider, courses[0])
    f.speed = speed
    f.rpm = .6
    f.time = 1
    const mixer = new Mixer(audio())
    mixer.update(f, false, 0)
    return {air: mixer.air.gain.value, rotor: mixer.rotors[0].main.frequency.value}
  }
  const [vector, , titan] = gliders
  const own = gliders.map(g => listen(g, g.topSpeed))
  for (const sound of own) close(sound.air, own[0].air)
  assert.ok(listen(titan, vector.topSpeed).air < own[0].air - .005)
  const pitch = gliders.map(g => listen(g, vector.cruise).rotor)
  assert.ok(pitch[1] > pitch[0] && pitch[0] > pitch[2] && pitch[2] > pitch[0] * .85)
})

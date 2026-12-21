import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three'
import { at, gates } from '../src/course.ts'
import { Flight, step, topSpeed } from '../src/flight.ts'
import { Lens, cueFlash } from '../src/render/lens.ts'

const close = (x, y, tol = 1e-6) => assert.ok(Math.abs(x - y) < tol, `${x} vs ${y}`)
const closeColor = (flash, [r, g, b]) => {
  close(flash.r, r)
  close(flash.g, g)
  close(flash.b, b)
}

function flight() {
  const f = new Flight()
  f.start()
  return f
}

function fly(f, seconds, axis = 0, boost = false, brake = false) {
  for (let i = 0; i < Math.round(seconds / step); ++i) f.tick({axis, boost, brake})
  return f
}

test('cueFlash preserves exact colors, modes and decay timing for all race cues', () => {
  const radialCases = [
    ['gate', [0xff / 255, 0xae / 255, 0x4e / 255], .43],
    ['center', [0x68 / 255, 0xea / 255, 0xfa / 255], .43],
    ['miss', [0xff / 255, 0x72 / 255, 0x4b / 255], .63],
    ['graze', [0xff / 255, 0x72 / 255, 0x4b / 255], .63],
  ]
  for (const [notice, rgb, peak] of radialCases) {
    const start = cueFlash({phase: 'flying', time: 4, notice, noticeAt: 4})
    assert.equal(start.flat, false)
    close(start.alpha, peak)
    closeColor(start, rgb)

    const mid = cueFlash({phase: 'flying', time: 4.155, notice, noticeAt: 4})
    assert.equal(mid.flat, false)
    close(mid.alpha, peak * .5)

    const end = cueFlash({phase: 'flying', time: 4.31, notice, noticeAt: 4})
    assert.deepEqual(end, {r: 0, g: 0, b: 0, alpha: 0, flat: false})
  }

  const flatCases = [
    ['impact', [0xff / 255, 0xb1 / 255, 0x7c / 255]],
    ['return', [0xb5 / 255, 0xeb / 255, 0xf8 / 255]],
  ]
  for (const [notice, rgb] of flatCases) {
    const onset = cueFlash({phase: 'flying', time: 5, notice, noticeAt: 5})
    assert.equal(onset.flat, true)
    close(onset.alpha, 1.05 - .19 * 5.35)
    closeColor(onset, rgb)

    const peak = cueFlash({phase: 'flying', time: 5.19, notice, noticeAt: 5})
    assert.equal(peak.flat, true)
    close(peak.alpha, 1)
    closeColor(peak, rgb)

    const end = cueFlash({phase: 'flying', time: 5.39, notice, noticeAt: 5})
    assert.deepEqual(end, {r: 0, g: 0, b: 0, alpha: 0, flat: false})
  }

  const reused = {r: 1, g: 1, b: 1, alpha: 1, flat: true}
  const cleared = cueFlash({phase: 'paused', time: 5.19, notice: 'impact', noticeAt: 5}, reused)
  assert.equal(cleared, reused)
  assert.deepEqual(reused, {r: 0, g: 0, b: 0, alpha: 0, flat: false})
})

test('flash stays inactive when ready, paused, finished or without a flying cue', () => {
  for (const phase of ['ready', 'paused', 'finished']) {
    for (const notice of ['gate', 'center', 'miss', 'graze', 'impact', 'return', 'finish']) {
      assert.equal(cueFlash({phase, time: 3.19, notice, noticeAt: 3}).alpha, 0)
    }
  }
  assert.equal(cueFlash({phase: 'flying', time: 3, notice: null, noticeAt: 3}).alpha, 0)
  assert.equal(cueFlash({phase: 'flying', time: 3, notice: 'finish', noticeAt: 3}).alpha, 0)
  assert.equal(cueFlash({phase: 'flying', time: 2.99, notice: 'center', noticeAt: 3}).alpha, 0)
})

test('real flight cues use game time immediately, suppress on pause/finish and clear on restart', () => {
  const f = new Flight()
  assert.equal(cueFlash(f).alpha, 0)
  f.start()
  assert.equal(cueFlash(f).alpha, 0)

  // A 100 ms port correction aims at the offset centre of the first arch.
  fly(f, 1)
  fly(f, .1, -1)
  while (f.next === 0 && f.time < 5) f.tick({axis: 0, boost: false})
  assert.equal(f.next, 1)
  assert.equal(f.notice, 'center')
  // Interpolated pose time lags behind game time; cue flash must not wait for it.
  assert.ok(f.sample(.25).time < f.noticeAt)
  const center = cueFlash(f)
  assert.equal(center.flat, false)
  close(center.alpha, .43)
  closeColor(center, [0x68 / 255, 0xea / 255, 0xfa / 255])

  f.phase = 'paused'
  assert.equal(cueFlash(f).alpha, 0)
  f.phase = 'flying'
  close(cueFlash(f).alpha, .43)

  f.start()
  assert.equal(cueFlash(f).alpha, 0)

  for (const [index, offset, event, rgb, peak] of [
    [10, -10, 'gate', [0xff / 255, 0xae / 255, 0x4e / 255], .43],
    [24, 24, 'miss', [0xff / 255, 0x72 / 255, 0x4b / 255], .63],
  ]) {
    const g = gates[index], p = at(g.s, g.side + offset)
    const run = flight()
    run.next = index
    run.x = p.x - .17 * Math.sin(g.yaw)
    run.z = p.z + .17 * Math.cos(g.yaw)
    run.yaw = run.course = g.yaw
    run.speed = topSpeed
    run.s = 0
    while (run.next === index && run.time < .1) run.tick({axis: 0, boost: true, brake: false})
    assert.equal(run.notice, event)
    const flash = cueFlash(run)
    assert.equal(flash.flat, false)
    close(flash.alpha, peak)
    closeColor(flash, rgb)
    fly(run, .32)
    assert.equal(cueFlash(run).alpha, 0)
  }

  const last = gates.at(-1), endPos = at(last.s, last.side)
  const finishing = flight()
  finishing.next = gates.length - 1
  finishing.x = endPos.x - .17 * Math.sin(last.yaw)
  finishing.z = endPos.z + .17 * Math.cos(last.yaw)
  finishing.yaw = finishing.course = last.yaw
  finishing.speed = topSpeed
  finishing.s = last.s - 1
  fly(finishing, .05, 0, true)
  assert.equal(finishing.phase, 'finished')
  assert.equal(finishing.notice, 'finish')
  assert.equal(cueFlash(finishing).alpha, 0)
  finishing.coast()
  assert.equal(cueFlash(finishing).alpha, 0)
})

test('collision graze, hard impact and manual return follow their flash and recovery timelines', () => {
  const grazed = fly(flight(), 1)
  fly(grazed, .35, -1)
  fly(grazed, 2.85)
  assert.equal(grazed.hits, 0)
  fly(grazed, step)
  assert.equal(grazed.notice, 'graze')
  const grazeFlash = cueFlash(grazed)
  assert.equal(grazeFlash.flat, false)
  close(grazeFlash.alpha, .63)
  closeColor(grazeFlash, [0xff / 255, 0x72 / 255, 0x4b / 255])
  fly(grazed, .32)
  assert.equal(cueFlash(grazed).alpha, 0)

  const impacted = flight()
  while (!impacted.hits && impacted.time < 10) impacted.tick({axis: 0, boost: false, brake: false})
  assert.equal(impacted.notice, 'impact')
  const impactStart = cueFlash(impacted)
  assert.equal(impactStart.flat, true)
  close(impactStart.alpha, 1.05 - .19 * 5.35)
  closeColor(impactStart, [0xff / 255, 0xb1 / 255, 0x7c / 255])
  fly(impacted, .19)
  close(cueFlash(impacted).alpha, 1)
  fly(impacted, .25)
  assert.equal(cueFlash(impacted).alpha, 0)

  const returned = fly(flight(), 6.51)
  returned.returnToRace()
  assert.equal(returned.notice, 'return')
  const returnStart = cueFlash(returned)
  assert.equal(returnStart.flat, true)
  close(returnStart.alpha, 1.05 - .19 * 5.35)
  closeColor(returnStart, [0xb5 / 255, 0xeb / 255, 0xf8 / 255])
  fly(returned, .19)
  close(cueFlash(returned).alpha, 1)
  fly(returned, .25)
  assert.equal(cueFlash(returned).alpha, 0)

  const interrupted = fly(flight(), 6.51)
  interrupted.returnToRace()
  fly(interrupted, .19)
  close(cueFlash(interrupted).alpha, 1)
  interrupted.phase = 'paused'
  assert.equal(cueFlash(interrupted).alpha, 0)
  interrupted.start()
  assert.equal(cueFlash(interrupted).alpha, 0)
})

test('Lens updates flash uniforms in place inside the existing present pass with no extra passes', () => {
  const lens = new Lens({noiseMap: {value: null}, clock: {value: 0}})
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(58, 2, .095, 2100)
  camera.position.set(0, 4, 12)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  const ship = new T.Object3D()
  ship.updateMatrixWorld()

  let currentTarget = null
  const calls = []
  const renderer = {
    info: {render: {calls: 12}},
    setRenderTarget(target) { currentTarget = target },
    render(object) { calls.push({target: currentTarget, object}) },
  }

  const f = new Flight()
  lens.render(renderer, scene, camera, f.pose, ship, f)
  assert.equal(calls.length, 5)
  assert.equal(calls.at(-1).target, null)
  const presentMat = calls.at(-1).object.material
  const flashVec = presentMat.uniforms.flash.value
  const flashFlatUniform = presentMat.uniforms.flashFlat
  assert.deepEqual([flashVec.x, flashVec.y, flashVec.z, flashVec.w], [0, 0, 0, 0])
  assert.equal(flashFlatUniform.value, 0)

  calls.length = 0
  lens.render(renderer, scene, camera, f.pose, ship, {
    phase: 'flying', time: 3.66, notice: 'center', noticeAt: 3.66,
  })
  assert.equal(calls.length, 5)
  assert.equal(presentMat.uniforms.flash.value, flashVec)
  assert.equal(presentMat.uniforms.flashFlat, flashFlatUniform)
  close(flashVec.x, 0x68 / 255)
  close(flashVec.y, 0xea / 255)
  close(flashVec.z, 0xfa / 255)
  close(flashVec.w, .43)
  assert.equal(flashFlatUniform.value, 0)

  calls.length = 0
  lens.render(renderer, scene, camera, f.pose, ship, {
    phase: 'flying', time: 6.19, notice: 'impact', noticeAt: 6,
  })
  assert.equal(calls.length, 5)
  assert.equal(presentMat.uniforms.flash.value, flashVec)
  assert.equal(presentMat.uniforms.flashFlat, flashFlatUniform)
  close(flashVec.x, 0xff / 255)
  close(flashVec.y, 0xb1 / 255)
  close(flashVec.z, 0x7c / 255)
  close(flashVec.w, 1)
  assert.equal(flashFlatUniform.value, 1)

  calls.length = 0
  lens.render(renderer, scene, camera, f.pose, ship, {
    phase: 'paused', time: 6.19, notice: 'impact', noticeAt: 6,
  })
  assert.equal(calls.length, 5)
  assert.deepEqual([flashVec.x, flashVec.y, flashVec.z, flashVec.w], [0, 0, 0, 0])
  assert.equal(flashFlatUniform.value, 0)

  lens.releaseBuffers()
})

test('DOM and CSS no longer contain the #flash overlay and HUD remains above canvas', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  const dash = readFileSync(new URL('../src/dashboard.ts', import.meta.url), 'utf8')
  assert.equal(html.includes('id="flash"'), false)
  assert.ok(html.indexOf('id="ocean"') < html.indexOf('id="hud"'))
  assert.equal(css.includes('#flash'), false)
  assert.equal(dash.includes('#flash'), false)
  assert.equal(dash.includes('radial-gradient'), false)
})

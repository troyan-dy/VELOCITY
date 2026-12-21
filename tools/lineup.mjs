import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { courses } from '../src/course.ts'
import { formatTime } from '../src/flight.ts'
import { gliders } from '../src/gliders.ts'
import { aim } from '../tests/pilot.mjs'

const channel = process.env.BROWSER || 'chrome'
const out = resolve('checks', 'lineup-' + channel)
await mkdir(out, { recursive: true })
const file = pathToFileURL(resolve(process.argv[2] || 'VELOCITY.html')).href

const browser = await chromium.launch({
  channel,
  headless: true,
  args: process.platform === 'win32'
    ? ['--enable-gpu', '--use-angle=d3d11']
    : ['--enable-gpu'],
})

const report = {
  channel,
  version: browser.version(),
  checks: {},
  network: [],
  errors: [],
  warnings: [],
  minimap: {},
  races: [],
  persistence: {},
}
const save = () => writeFile(out + '/report.json', JSON.stringify(report, null, 2))

try {
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 800 },
    deviceScaleFactor: 1,
    offline: true,
  })
  const page = await ctx.newPage()
  page.on('pageerror', err => report.errors.push(String(err.stack || err)))
  page.on('console', m => {
    if (m.type() === 'error') report.errors.push(m.text())
    else if (m.type() === 'warning') report.warnings.push(m.text())
  })
  page.on('request', req => {
    if (/^https?:/.test(req.url())) report.network.push(req.url())
  })
  page.on('requestfailed', req => report.errors.push(req.failure().errorText + ' ' + req.url()))

  const key = code => page.keyboard.press(code)
  const flightData = () => page.evaluate(() => window.flightData)
  const stats = () => page.evaluate(() => window.velocity)
  const textOf = selector => page.locator(selector).textContent().then(t => (t ?? '').trim())

  async function advance(tenths) {
    for (const [size, k] of [[50, 'j'], [10, 'l'], [1, 'k']]) {
      while (tenths >= size) { await key(k); tenths -= size }
    }
  }

  const readSvg = selector => page.evaluate(sel => {
    const root = document.querySelector(sel)
    const svg = root?.querySelector('svg')
    const rect = svg?.getBoundingClientRect()
    return {
      svgCount: root ? root.querySelectorAll('svg').length : 0,
      childCount: svg ? svg.querySelectorAll('*').length : 0,
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      text: (root?.textContent ?? '').trim(),
      aria: svg?.getAttribute('aria-label') ?? root?.getAttribute('aria-label') ?? '',
      path: svg?.querySelector('.vmm-line, .vmm-ahead')?.getAttribute('d'),
      transform: svg?.querySelector('.vmm-ahead')?.parentElement?.getAttribute('transform'),
      off: svg?.hasAttribute('data-off'),
      hasNaN: /NaN|Infinity/.test(root?.innerHTML ?? ''),
    }
  }, selector)

  async function assertSelection(glider, track) {
    const gIndex = gliders.findIndex(item => item.id === glider.id)
    const tIndex = courses.findIndex(item => item.id === track.id)
    const s = await stats()
    assert.equal(s.gliderId, glider.id)
    assert.equal(s.trackId, track.id)
    assert.equal(s.gateCount, track.gates.length)
    assert.equal(s.finish, track.finish)
    assert.equal(await textOf('#glider-name'), glider.name)
    assert.equal(await textOf('#glider-trait'), glider.trait)
    assert.equal(await textOf('#track-name'), track.name)
    assert.equal(await textOf('#track-trait'), track.trait)
    assert.equal(await page.locator('#glider-pips').getAttribute('aria-label'), `${gIndex + 1} из ${gliders.length}`)
    assert.equal(await page.locator('#track-pips').getAttribute('aria-label'), `${tIndex + 1} из ${courses.length}`)
    assert.equal(await page.locator('#glider-pips i').count(), gliders.length)
    assert.equal(await page.locator('#glider-pips i.on').count(), 1)
    assert.equal(await page.locator('#track-pips i').count(), courses.length)
    assert.equal(await page.locator('#track-pips i.on').count(), 1)
    assert.equal(await page.locator('#glider-stats dt').count(), 3)
    assert.equal(await page.locator('#track-stats dt').count(), 2)
  }

  // 1. Fresh offline launch defaults.
  await page.goto(file + '?step')
  await page.locator('#panel').waitFor({ timeout: 8500 })
  const initial = await stats()
  assert.equal(initial.phase, 'ready')
  assert.equal(initial.sound.state, 'idle')
  assert.equal(await page.locator('canvas').count(), 1)
  assert.equal(await page.locator('#menu').isVisible(), true)
  assert.equal(await page.locator('#hangar').isVisible(), false)
  assert.equal(await page.locator('#hud').isVisible(), false)
  assert.equal(await textOf('#times'), 'Рекорда пока нет')
  await assertSelection(gliders[0], courses[0])
  report.checks.defaults = true

  // 2. Glider and track UI controls (keyboard, buttons, wrap-around, help toggle, route previews).
  await page.locator('#help').click()
  assert.equal(await page.locator('#panel').getAttribute('data-help'), 'true')
  assert.equal(await page.locator('#help').getAttribute('aria-expanded'), 'true')
  assert.equal(await textOf('#help'), 'Свернуть')
  await page.locator('#help').click()
  assert.equal(await page.locator('#panel').getAttribute('data-help'), 'false')
  assert.equal(await textOf('#help'), 'Как играть')

  for (let i = 1; i <= gliders.length; ++i) {
    await key('ArrowRight')
    await assertSelection(gliders[i % gliders.length], courses[0])
  }
  await key('ArrowLeft')
  await assertSelection(gliders[gliders.length - 1], courses[0])
  await page.locator('#glider-next').click()
  await assertSelection(gliders[0], courses[0])
  await page.locator('#glider-prev').click()
  await assertSelection(gliders[gliders.length - 1], courses[0])
  await key('d')
  await assertSelection(gliders[0], courses[0])
  await key('a')
  await assertSelection(gliders[gliders.length - 1], courses[0])
  await key('ArrowRight')
  await assertSelection(gliders[0], courses[0])

  const previews = new Set()
  for (let i = 0; i < courses.length; ++i) {
    await assertSelection(gliders[0], courses[i])
    const preview = await readSvg('#route-preview')
    assert.equal(preview.svgCount, 1)
    assert.ok(preview.childCount >= 1 && preview.width > 20 && preview.height > 20 && !preview.hasNaN)
    assert.ok(preview.path)
    previews.add(preview.path)
    await key('ArrowDown')
  }
  assert.equal(previews.size, courses.length)
  await assertSelection(gliders[0], courses[0])
  await key('ArrowUp')
  await assertSelection(gliders[0], courses[courses.length - 1])
  await page.locator('#track-next').click()
  await assertSelection(gliders[0], courses[0])
  await page.locator('#track-prev').click()
  await assertSelection(gliders[0], courses[courses.length - 1])
  await key('s')
  await assertSelection(gliders[0], courses[0])
  await key('w')
  await assertSelection(gliders[0], courses[courses.length - 1])
  await key('ArrowDown')
  await assertSelection(gliders[0], courses[0])
  await page.screenshot({ path: out + '/menu.png' })
  report.checks.menuControls = true

  // 3. Switching, pause, resume, restart and hangar returns (H, Backspace, button).
  await key('ArrowRight')
  await key('ArrowDown')
  await key('ArrowDown')
  await assertSelection(gliders[1], courses[2])
  await page.locator('#primary').click()
  assert.equal((await stats()).phase, 'flying')
  assert.equal(await page.locator('#hud').getAttribute('data-track'), courses[2].id)
  const canyonMap = await readSvg('#minimap')
  assert.equal(canyonMap.svgCount, 1)
  assert.ok(canyonMap.width > 40 && canyonMap.height > 40 && !canyonMap.hasNaN)
  await advance(5)

  await key('Escape')
  const paused = await stats()
  assert.equal(paused.phase, 'paused')
  assert.equal(await page.locator('#hangar').isVisible(), true)
  assert.equal(await textOf('#primary'), 'Продолжить')
  const eyebrow = await textOf('#eyebrow')
  assert.ok(eyebrow.includes(courses[2].name) && eyebrow.includes(gliders[1].name))
  await advance(10)
  assert.equal((await stats()).time, paused.time)

  await page.locator('#primary').click()
  assert.equal((await stats()).phase, 'flying')
  await key('r')
  const restarted = await stats()
  assert.equal(restarted.phase, 'flying')
  assert.equal(restarted.time, 0)
  assert.equal(restarted.next, 0)
  assert.equal(restarted.gliderId, gliders[1].id)
  assert.equal(restarted.trackId, courses[2].id)
  assert.equal(restarted.sound.engines, 2)
  assert.equal(await page.locator('canvas').count(), 1)

  for (const exit of ['h', 'Backspace', '#hangar']) {
    await advance(5)
    await key('Escape')
    assert.equal((await stats()).phase, 'paused')
    if (exit === '#hangar') await page.locator('#hangar').click()
    else await key(exit)
    assert.equal((await stats()).phase, 'ready')
    assert.equal(await page.locator('#menu').isVisible(), true)
    await assertSelection(gliders[1], courses[2])
    if (exit !== '#hangar') await key('Enter')
  }
  report.checks.pauseRestartHangar = true

  // 4. Minimap live updates, off-course state and Space recovery on default pair.
  await key('ArrowLeft')
  await key('ArrowUp')
  await key('ArrowUp')
  await assertSelection(gliders[0], courses[0])
  await key('Enter')
  const mapStart = await readSvg('#minimap')
  assert.equal(mapStart.svgCount, 1)
  assert.ok(mapStart.width > 40 && mapStart.height > 40 && !mapStart.hasNaN)
  assert.ok(canyonMap.path && mapStart.path)
  assert.notEqual(mapStart.path, canyonMap.path)
  assert.equal(mapStart.off, false)
  assert.equal(mapStart.text, '1/36')

  await advance(40)
  const afterGate = await flightData()
  assert.equal(afterGate.next, 1)
  assert.equal(afterGate.misses + afterGate.hits, 0)
  const mapAfterGate = await readSvg('#minimap')
  assert.equal(mapAfterGate.svgCount, 1)
  assert.equal(mapAfterGate.hasNaN, false)
  assert.notEqual(mapAfterGate.transform, mapStart.transform)
  assert.equal(mapAfterGate.text, '2/36')

  await advance(25)
  const offCourse = await flightData()
  assert.ok(Math.abs(offCourse.side) > 94, `expected off-course side, got ${offCourse.side}`)
  assert.equal(offCourse.hits, 0)
  assert.equal(await page.locator('#recover').isVisible(), true)
  const mapOffCourse = await readSvg('#minimap')
  assert.equal(mapOffCourse.svgCount, 1)
  assert.equal(mapOffCourse.hasNaN, false)
  assert.equal(mapOffCourse.off, true)
  assert.notEqual(mapOffCourse.transform, mapStart.transform)
  await page.screenshot({ path: out + '/offcourse.png' })

  await key('Space')
  await advance(12)
  const recovered = await flightData()
  assert.equal(recovered.hits, 0)
  assert.ok(Math.abs(recovered.side) < 20)
  assert.equal(await page.locator('#recover').isVisible(), false)
  const mapRecovered = await readSvg('#minimap')
  assert.equal(mapRecovered.svgCount, 1)
  assert.equal(mapRecovered.hasNaN, false)
  assert.equal(mapRecovered.off, false)
  assert.notEqual(mapRecovered.transform, mapOffCourse.transform)

  await key('Escape')
  await key('h')
  assert.equal((await stats()).phase, 'ready')
  report.checks.minimapAndOffCourse = true

  // 5. All 12 full keyboard races (3 gliders x 4 courses, alternating cruise and full boost).
  const expectedRecords = {}
  const trackMapSvgs = new Set()

  async function flyRace(glider, track, boost, captureMidShot) {
    const startMap = await readSvg('#minimap')
    assert.equal(startMap.svgCount, 1)
    assert.ok(startMap.width > 40 && startMap.height > 40 && !startMap.hasNaN)

    let held = ''
    let peak = 0
    let midMap = null
    let shotTaken = false
    try {
      if (boost) await page.keyboard.down('Shift')
      for (let i = 0; i < 1150; ++i) {
        const current = await flightData()
        if (current.phase !== 'flying') break
        peak = Math.max(peak, current.speed)
        if (!midMap && current.next >= 1) midMap = await readSvg('#minimap')
        if (captureMidShot && !shotTaken && current.s >= track.finish * .45) {
          await page.screenshot({ path: `${out}/race-${track.id}-${glider.id}.png` })
          shotTaken = true
        }
        const { axis } = aim(current)
        const desired = axis < 0 ? 'ArrowLeft' : axis > 0 ? 'ArrowRight' : ''
        if (held !== desired) {
          if (held) await page.keyboard.up(held)
          if (desired) await page.keyboard.down(desired)
          held = desired
        }
        await key('k')
      }
    } finally {
      if (held) await page.keyboard.up(held)
      if (boost) await page.keyboard.up('Shift')
    }
    const end = await stats()
    peak = Math.max(peak, end.speed)
    return { end, peak, startMap, midMap }
  }

  for (let t = 0; t < courses.length; ++t) {
    const track = courses[t]
    for (let g = 0; g < gliders.length; ++g) {
      const glider = gliders[g]
      const index = t * gliders.length + g
      const boost = (t + g) % 2 === 1
      await assertSelection(glider, track)
      assert.equal(await textOf('#times'), 'Рекорда пока нет')

      if (index % 2 === 0) await key('Enter')
      else await page.locator('#primary').click()
      assert.equal((await flightData()).phase, 'flying')
      assert.equal(await page.locator('#hud').getAttribute('data-track'), track.id)

      const { end, peak, startMap, midMap } = await flyRace(glider, track, boost, g === t % gliders.length)
      assert.equal(end.phase, 'finished', `${glider.id} on ${track.id} did not finish`)
      assert.equal(end.gliderId, glider.id)
      assert.equal(end.trackId, track.id)
      assert.equal(end.next, track.gates.length)
      assert.equal(end.misses, 0, `${glider.id} on ${track.id} had misses`)
      assert.equal(end.hits, 0, `${glider.id} on ${track.id} had hits`)
      assert.ok(Math.abs(end.total - end.time) < .001)
      if (boost) assert.ok(peak > glider.cruise + 10 && peak < glider.topSpeed + .5, String(peak))
      else assert.ok(Math.abs(peak - glider.cruise) < .5, String(peak))
      assert.equal(end.sound.engines, 2)
      assert.equal(await page.locator('canvas').count(), 1)

      if (g === 0) {
        assert.ok(midMap && midMap.svgCount === 1 && !midMap.hasNaN)
        assert.notEqual(midMap.transform, startMap.transform)
        const startLabel = startMap.text || startMap.aria
        const midLabel = midMap.text || midMap.aria
        assert.equal(startLabel, '1/' + track.gates.length)
        assert.equal(midLabel, '2/' + track.gates.length)
        assert.ok(startMap.path)
        trackMapSvgs.add(startMap.path)
        report.minimap[track.id] = {
          svgCount: startMap.svgCount,
          childCount: startMap.childCount,
          width: Math.round(startMap.width),
          height: Math.round(startMap.height),
          startText: startLabel,
          midText: midLabel,
        }
      }

      const formatted = formatTime(end.total)
      assert.equal(await textOf('#total'), formatted)
      const recordText = await textOf('#record')
      assert.ok(recordText.includes('Новый личный рекорд') && recordText.includes(formatted) &&
        !recordText.includes('в этом окне'), recordText)
      const perfText = await textOf('#performance')
      assert.ok(perfText.includes(`Ворота ${track.gates.length} из ${track.gates.length}`) &&
        perfText.includes('Удары 0'), perfText)

      expectedRecords[`${glider.id}.${track.id}`] = end.total
      report.races.push({
        glider: glider.id,
        track: track.id,
        mode: boost ? 'boost' : 'cruise',
        time: Number(end.total.toFixed(3)),
        gates: end.next,
        centered: end.centered,
        misses: end.misses,
        hits: end.hits,
        peakKmh: Number((peak * 3.6).toFixed(1)),
      })
      console.log(track.id, glider.id, boost ? 'boost' : 'cruise', formatted,
        'center', end.centered + '/' + end.next, 'peak', (peak * 3.6).toFixed(1), 'km/h')

      if (index === 0) {
        // Verify coasting keeps the finish total fixed and finish-screen restart preserves selection.
        await advance(28)
        // The fixed-step clock can outrun Web Audio. Finish notes stop
        // on the audio clock even while game time is paused at the flag.
        await page.waitForFunction(() => window.velocity.sound.voices === 0, null, {timeout: 5000})
        const coasted = await stats()
        assert.equal(coasted.total, end.total)
        assert.equal(coasted.sound.voices, 0)
        await key('r')
        const relaunched = await stats()
        assert.equal(relaunched.phase, 'flying')
        assert.equal(relaunched.time, 0)
        assert.equal(relaunched.gliderId, glider.id)
        assert.equal(relaunched.trackId, track.id)
        await key('Escape')
        await key('h')
      } else {
        const exit = ['h', 'Backspace', '#hangar'][index % 3]
        if (exit === '#hangar') await page.locator('#hangar').click()
        else await key(exit)
      }

      assert.equal((await stats()).phase, 'ready')
      assert.equal(await page.locator('#menu').isVisible(), true)
      const menuTimes = await textOf('#times')
      assert.ok(menuTimes.includes('Личный рекорд') && menuTimes.includes(formatted) &&
        !menuTimes.includes('в этом окне'), menuTimes)

      if (g < gliders.length - 1) {
        if ((t + g) % 2 === 0) await key('ArrowRight')
        else await page.locator('#glider-next').click()
      } else if (t < courses.length - 1) {
        await key('ArrowRight')
        if (t % 2 === 0) await key('ArrowDown')
        else await page.locator('#track-next').click()
      }
      await save()
    }
  }

  assert.equal(report.races.length, gliders.length * courses.length)
  assert.equal(trackMapSvgs.size, courses.length)
  report.checks.all12Races = true

  // 6. Reload persistence for non-default selection (titan + polar) and all 12 records.
  await page.reload()
  await page.locator('#panel').waitFor({ timeout: 8500 })
  const lastGlider = gliders[gliders.length - 1]
  const lastTrack = courses[courses.length - 1]
  await assertSelection(lastGlider, lastTrack)
  await page.screenshot({ path: out + '/menu-persisted.png' })

  const stored = await page.evaluate(() => ({
    glider: localStorage.getItem('velocity.v1.1.glider'),
    track: localStorage.getItem('velocity.v1.1.track'),
    keys: Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('velocity.v1.1.best.'))),
  }))
  assert.equal(stored.glider, lastGlider.id)
  assert.equal(stored.track, lastTrack.id)
  assert.equal(Object.keys(stored.keys).length, gliders.length * courses.length)

  const seenPairs = new Set()
  for (let t = 0; t < courses.length; ++t) {
    for (let g = 0; g < gliders.length; ++g) {
      const s = await stats()
      const pair = `${s.gliderId}.${s.trackId}`
      seenPairs.add(pair)
      const expected = expectedRecords[pair]
      assert.ok(Number.isFinite(expected), 'missing expected record for ' + pair)
      assert.ok(Math.abs(Number(stored.keys['velocity.v1.1.best.' + pair]) - expected) < 1e-6)
      const menuTimes = await textOf('#times')
      assert.ok(menuTimes.includes('Личный рекорд') && menuTimes.includes(formatTime(expected)) &&
        !menuTimes.includes('в этом окне'), `persisted time mismatch for ${pair}: ${menuTimes}`)
      await key('ArrowRight')
    }
    await key('ArrowDown')
  }
  assert.equal(seenPairs.size, gliders.length * courses.length)
  report.persistence = { glider: stored.glider, track: stored.track, verifiedPairs: seenPairs.size }
  report.checks.persistence = true

  assert.deepEqual(report.network, [])
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.warnings, [])
  report.checks.cleanRuntime = true
} finally {
  await save()
  await browser.close()
}

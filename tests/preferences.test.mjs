import assert from 'node:assert/strict'
import test from 'node:test'
import { courses } from '../src/course.ts'
import { gliders } from '../src/gliders.ts'
import { createPreferences } from '../src/preferences.ts'
import { cycle, gliderStats, kilometres, menuMove, trackStats } from '../src/menu.ts'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
  }
}

function withWindow(descriptor, run) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, ...descriptor })
  try {
    run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  }
}

test('exposes exact public API and defaults on empty storage', () => {
  const prefs = createPreferences(memoryStorage())
  assert.deepEqual(Object.keys(prefs).sort(), ['best', 'choose', 'record', 'selection'])

  const initial = prefs.selection()
  assert.equal(initial.glider, gliders[0])
  assert.equal(initial.track, courses[0])
  assert.equal(prefs.best(gliders[0], courses[0]), Infinity)

  // Mutating the returned selection object does not corrupt stored choice.
  initial.glider = gliders[1]
  assert.equal(prefs.selection().glider, gliders[0])
})

test('persists and validates glider and track choices across reloads', () => {
  assert.ok(gliders.length >= 2)
  assert.ok(courses.length >= 2)
  const store = memoryStorage()
  const first = createPreferences(store)
  first.choose(gliders[1], courses[1])

  assert.deepEqual(first.selection(), { glider: gliders[1], track: courses[1] })

  const reloaded = createPreferences(store)
  assert.deepEqual(reloaded.selection(), { glider: gliders[1], track: courses[1] })

  // Invalid or prototype-like IDs fall back independently to defaults.
  store.setItem('velocity.v1.1.glider', '__proto__')
  const invalidGlider = createPreferences(store)
  assert.deepEqual(invalidGlider.selection(), { glider: gliders[0], track: courses[1] })

  store.setItem('velocity.v1.1.glider', gliders[2].id)
  store.setItem('velocity.v1.1.track', 'toString')
  const invalidTrack = createPreferences(store)
  assert.deepEqual(invalidTrack.selection(), { glider: gliders[2], track: courses[0] })
})

test('tracks independent per-pair personal bests and avoids false records after reload', () => {
  assert.ok(gliders.length >= 2)
  assert.ok(courses.length >= 2)
  const store = memoryStorage()
  const prefs = createPreferences(store)

  const exact = 64.123456789
  assert.deepEqual(prefs.record(gliders[0], courses[0], exact), {
    best: exact, improved: true, saved: true,
  })
  assert.deepEqual(prefs.record(gliders[1], courses[0], 71.5), {
    best: 71.5, improved: true, saved: true,
  })
  assert.deepEqual(prefs.record(gliders[0], courses[1], 88.25), {
    best: 88.25, improved: true, saved: true,
  })

  // Reloading keeps exact precision and rejects ties or slower runs.
  const reloaded = createPreferences(store)
  assert.equal(reloaded.best(gliders[0], courses[0]), exact)
  assert.equal(reloaded.best(gliders[1], courses[0]), 71.5)
  assert.equal(reloaded.best(gliders[0], courses[1]), 88.25)
  assert.equal(reloaded.best(gliders[1], courses[1]), Infinity)

  assert.deepEqual(reloaded.record(gliders[0], courses[0], exact), {
    best: exact, improved: false, saved: true,
  })
  assert.deepEqual(reloaded.record(gliders[0], courses[0], exact + 0.00000001), {
    best: exact, improved: false, saved: true,
  })
  assert.deepEqual(reloaded.record(gliders[0], courses[0], exact - 0.001), {
    best: exact - 0.001, improved: true, saved: true,
  })
})

test('ignores invalid or non-positive times and recovers from corrupt stored values', () => {
  const key = `velocity.v1.1.best.${gliders[0].id}.${courses[0].id}`
  for (const bad of ['', '   ', '0', '-4.5', 'NaN', 'Infinity', 'abc', '1e308']) {
    const store = memoryStorage({ [key]: bad })
    const prefs = createPreferences(store)
    assert.equal(prefs.best(gliders[0], courses[0]), Infinity)
  }

  let writes = 0
  const store = memoryStorage()
  const tracked = {
    getItem: k => store.getItem(k),
    setItem(k, v) { writes++; store.setItem(k, v) },
  }
  const prefs = createPreferences(tracked)

  for (const invalid of [0, -0, -10, Number.NaN, Infinity, -Infinity]) {
    assert.deepEqual(prefs.record(gliders[0], courses[0], invalid), {
      best: Infinity, improved: false, saved: false,
    })
  }
  assert.equal(writes, 0)

  assert.deepEqual(prefs.record(gliders[0], courses[0], 62.4), {
    best: 62.4, improved: true, saved: true,
  })
  assert.equal(writes, 1)

  assert.deepEqual(prefs.record(gliders[0], courses[0], -1), {
    best: 62.4, improved: false, saved: false,
  })
  assert.equal(writes, 1)
})

test('picks up faster results from other tabs on reads and prevents clobbering on save', () => {
  const shared = memoryStorage()
  const tabA = createPreferences(shared)
  const tabB = createPreferences(shared)

  assert.deepEqual(tabA.record(gliders[0], courses[0], 80), {
    best: 80, improved: true, saved: true,
  })
  assert.deepEqual(tabB.record(gliders[0], courses[0], 70), {
    best: 70, improved: true, saved: true,
  })
  assert.equal(tabA.best(gliders[0], courses[0]), 70)

  // Tab B sets an even faster record before Tab A calls record().
  assert.deepEqual(tabB.record(gliders[0], courses[0], 65), {
    best: 65, improved: true, saved: true,
  })
  assert.deepEqual(tabA.record(gliders[0], courses[0], 68), {
    best: 65, improved: false, saved: true,
  })
  assert.equal(tabB.best(gliders[0], courses[0]), 65)

  assert.deepEqual(tabA.record(gliders[0], courses[0], 62), {
    best: 62, improved: true, saved: true,
  })
  assert.equal(tabB.best(gliders[0], courses[0]), 62)
})

test('works in memory when storage is null, missing, forbidden, or throwing', () => {
  // Null explicitly opts into session-only mode without touching window.localStorage.
  let getterCalled = false
  withWindow({
    value: {
      get localStorage() {
        getterCalled = true
        throw new Error('SecurityError')
      },
    },
  }, () => {
    const session = createPreferences(null)
    assert.equal(getterCalled, false)
    session.choose(gliders[1], courses[0])
    assert.equal(session.selection().glider, gliders[1])
    assert.deepEqual(session.record(gliders[1], courses[0], 59.5), {
      best: 59.5, improved: true, saved: false,
    })
    assert.deepEqual(session.record(gliders[1], courses[0], 61), {
      best: 59.5, improved: false, saved: false,
    })

    // Default resolution catches SecurityError thrown by window.localStorage getter.
    const forbidden = createPreferences()
    assert.equal(getterCalled, true)
    assert.deepEqual(forbidden.record(gliders[0], courses[0], 66), {
      best: 66, improved: true, saved: false,
    })
    assert.equal(forbidden.best(gliders[0], courses[0]), 66)
  })

  // Default resolution uses window.localStorage when accessible.
  const winStore = memoryStorage()
  withWindow({ value: { localStorage: winStore } }, () => {
    const prefs = createPreferences()
    prefs.choose(gliders[2], courses[0])
    assert.equal(winStore.getItem('velocity.v1.1.glider'), gliders[2].id)
  })

  // Always-throwing storage still remembers choices and bests in memory.
  const broken = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('quota') },
  }
  const inMemory = createPreferences(broken)
  inMemory.choose(gliders[1], courses[0])
  assert.equal(inMemory.selection().glider, gliders[1])
  assert.deepEqual(inMemory.record(gliders[1], courses[0], 63), {
    best: 63, improved: true, saved: false,
  })
  assert.equal(inMemory.best(gliders[1], courses[0]), 63)

  // Never loses a better in-memory result when writes fail against an older stored time.
  const backing = memoryStorage({ [`velocity.v1.1.best.${gliders[0].id}.${courses[0].id}`]: '70' })
  let failWrites = true
  const flaky = {
    getItem: k => backing.getItem(k),
    setItem(k, v) {
      if (failWrites) throw new Error('quota')
      backing.setItem(k, v)
    },
  }
  const prefs = createPreferences(flaky)
  assert.equal(prefs.best(gliders[0], courses[0]), 70)
  assert.deepEqual(prefs.record(gliders[0], courses[0], 60), {
    best: 60, improved: true, saved: false,
  })
  assert.equal(prefs.best(gliders[0], courses[0]), 60)
  assert.deepEqual(prefs.record(gliders[0], courses[0], 65), {
    best: 60, improved: false, saved: false,
  })
  assert.deepEqual(prefs.record(gliders[0], courses[0], 55), {
    best: 55, improved: true, saved: false,
  })
  assert.equal(prefs.best(gliders[0], courses[0]), 55)

  failWrites = false
  // Retry saving a session-only best even if the latest run was slower.
  assert.deepEqual(prefs.record(gliders[0], courses[0], 59), {
    best: 55, improved: false, saved: true,
  })
  assert.equal(createPreferences(backing).best(gliders[0], courses[0]), 55)
  assert.deepEqual(prefs.record(gliders[0], courses[0], 50), {
    best: 50, improved: true, saved: true,
  })
  assert.equal(backing.getItem(`velocity.v1.1.best.${gliders[0].id}.${courses[0].id}`), '50')
})

test('a transient read failure cannot overwrite a faster time on disk', () => {
  const store = memoryStorage()
  const g = gliders[1], track = courses[2]
  createPreferences(store).record(g, track, 50)
  let blocked = true
  const prefs = createPreferences({
    getItem(key) {
      if (blocked) throw new Error('read blocked')
      return store.getItem(key)
    },
    setItem: store.setItem,
  })
  assert.equal(prefs.record(g, track, 60).saved, false)
  assert.equal(prefs.best(g, track), 60)
  blocked = false
  assert.equal(prefs.best(g, track), 50)
  assert.equal(createPreferences(store).best(g, track), 50)
})

test('preserves legacy v1.0 keys and writes only velocity.v1.1.* keys', () => {
  const store = memoryStorage({
    'velocity.tide.best.free': '41.25',
    'velocity.mute': '1',
  })
  const prefs = createPreferences(store)

  assert.equal(prefs.best(gliders[0], courses[0]), Infinity)
  prefs.choose(gliders[1], courses[0])
  assert.deepEqual(prefs.record(gliders[0], courses[0], 67.5), {
    best: 67.5, improved: true, saved: true,
  })

  assert.equal(store.getItem('velocity.tide.best.free'), '41.25')
  assert.equal(store.getItem('velocity.mute'), '1')
  for (const key of store.data.keys()) {
    if (key === 'velocity.tide.best.free' || key === 'velocity.mute') continue
    assert.ok(key.startsWith('velocity.v1.1.'), `unexpected key: ${key}`)
  }
})

test('cycle wraps both ways and recovers from unknown ids', () => {
  assert.equal(cycle(gliders, gliders[0], -1), gliders.at(-1))
  assert.equal(cycle(gliders, gliders.at(-1), 1), gliders[0])
  assert.equal(cycle(courses, { id: 'missing' }, 1), courses[1 % courses.length])
})

test('menu keys follow physical codes and ignore others', () => {
  assert.deepEqual(menuMove('ArrowLeft'), { kind: 'glider', step: -1 })
  assert.deepEqual(menuMove('KeyD'), { kind: 'glider', step: 1 })
  assert.deepEqual(menuMove('ArrowUp'), { kind: 'track', step: -1 })
  assert.deepEqual(menuMove('KeyS'), { kind: 'track', step: 1 })
  for (const code of ['Enter', 'Space', 'KeyR', 'constructor']) assert.equal(menuMove(code), undefined)
})

test('glider stats are meaningful and bounded', () => {
  const [vector, swift, titan] = ['vector', 'swift', 'titan'].map(id => gliders.find(g => g.id === id))
  assert.deepEqual(gliderStats(vector).map(s => s.value), ['478 км/ч', '480 кг', '1,12 с'])
  assert.equal(gliderStats(swift)[2].value, '0,95 с')
  assert.equal(gliderStats(titan)[2].value, '1,32 с')
  for (const g of gliders) for (const s of gliderStats(g)) assert.ok(s.level > 0 && s.level <= 1)
})

test('track stats show Russian kilometres and gate count', () => {
  assert.equal(kilometres(6430), '6,43 км')
  assert.deepEqual(trackStats(courses[0]).map(s => s.value), ['6,43 км', '36'])
  for (const c of courses) for (const s of trackStats(c)) assert.ok(s.level > 0 && s.level <= 1)
})

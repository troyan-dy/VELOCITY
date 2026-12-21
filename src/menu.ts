// Start screen selectors for the glider and the course.
import { Flight } from './flight.ts'
import { courses } from './course.ts'
import type { Course } from './course.ts'
import { gliders } from './gliders.ts'
import type { Glider } from './gliders.ts'
import { previewRoute } from './minimap.ts'

export type MenuKind = 'glider' | 'track'
export interface MenuMove { kind: MenuKind; step: number }
export interface Stat { label: string; value: string; level: number }

// Physical key codes, so a Russian layout behaves like a Latin one.
const moves = new Map<string, MenuMove>([
  ['ArrowLeft', { kind: 'glider', step: -1 }], ['KeyA', { kind: 'glider', step: -1 }],
  ['ArrowRight', { kind: 'glider', step: 1 }], ['KeyD', { kind: 'glider', step: 1 }],
  ['ArrowUp', { kind: 'track', step: -1 }], ['KeyW', { kind: 'track', step: -1 }],
  ['ArrowDown', { kind: 'track', step: 1 }], ['KeyS', { kind: 'track', step: 1 }],
])

export const menuMove = (code: string) => moves.get(code)

// Neighbour in a looping list. An unknown item counts as the first one.
export function cycle<T extends { id: string }>(list: readonly T[], current: { id: string }, step: number): T {
  const n = list.length
  const index = Math.max(0, list.findIndex(item => item.id === current.id))
  return list[((index + step) % n + n) % n]
}

export const kilometres = (metres: number) => (metres / 1000).toFixed(2).replace('.', ',') + ' км'

// Use the very same fixed-timestep launches as the game. The benchmark
// ends well before the first gate, without input, audio or saved results.
function launchTime(glider: Glider) {
  const trial = new Flight(glider)
  trial.start()
  const coast = { axis: 0, boost: false }
  while (trial.speed * 3.6 < 200 && trial.time < 10) trial.tick(coast)
  return trial.time
}

const launches = new Map(gliders.map(g => [g.id, launchTime(g)]))
const quickest = Math.min(...launches.values())

export function gliderStats(glider: Glider): Stat[] {
  const time = launches.get(glider.id)!
  return [
    { label: 'Форсаж', value: Math.round(glider.topSpeed * 3.6) + ' км/ч',
      level: glider.topSpeed / Math.max(...gliders.map(g => g.topSpeed)) },
    { label: 'Масса', value: Math.round(glider.mass) + ' кг',
      level: glider.mass / Math.max(...gliders.map(g => g.mass)) },
    { label: '0–200 км/ч', value: time.toFixed(2).replace('.', ',') + ' с', level: quickest / time },
  ]
}

export function trackStats(track: Course): Stat[] {
  return [
    { label: 'Длина', value: kilometres(track.finish), level: track.finish / Math.max(...courses.map(c => c.finish)) },
    { label: 'Ворота', value: String(track.gates.length), level: track.gates.length / Math.max(...courses.map(c => c.gates.length)) },
  ]
}

export class Menu {
  private doc: Document
  private pick: (glider: Glider, track: Course) => void
  private glider: Glider = gliders[0]
  private track: Course = courses[0]
  private preview = ''

  constructor(doc: Document, pick: (glider: Glider, track: Course) => void) {
    this.doc = doc
    this.pick = pick
    const bind = (id: string, kind: MenuKind, step: number) =>
      this.get(id).addEventListener('click', () => this.move(kind, step))
    bind('glider-prev', 'glider', -1)
    bind('glider-next', 'glider', 1)
    bind('track-prev', 'track', -1)
    bind('track-next', 'track', 1)
  }

  // Asks the game for the neighbouring option; the game answers with show().
  move(kind: MenuKind, step: number) {
    this.pick(
      kind === 'glider' ? cycle(gliders, this.glider, step) : this.glider,
      kind === 'track' ? cycle(courses, this.track, step) : this.track)
  }

  show(glider: Glider, track: Course) {
    this.glider = glider
    this.track = track
    this.fill('glider', glider.name, glider.trait,
      gliders.findIndex(g => g.id === glider.id), gliders.length, gliderStats(glider))
    this.fill('track', track.name, track.trait,
      courses.findIndex(c => c.id === track.id), courses.length, trackStats(track))
    if (track.id !== this.preview) {
      previewRoute(this.get('route-preview'), track)
      this.preview = track.id
    }
  }

  private get(id: string) {
    const element = this.doc.getElementById(id)
    if (!element) throw new Error('Missing #' + id)
    return element
  }

  private fill(kind: MenuKind, name: string, trait: string, index: number, total: number, stats: Stat[]) {
    const doc = this.doc
    this.get(kind + '-name').textContent = name
    this.get(kind + '-trait').textContent = trait
    const pips = this.get(kind + '-pips')
    pips.setAttribute('aria-label', (index + 1) + ' из ' + total)
    pips.replaceChildren(...Array.from({ length: total }, (_, i) => {
      const pip = doc.createElement('i')
      if (i === index) pip.className = 'on'
      return pip
    }))
    this.get(kind + '-stats').replaceChildren(...stats.map(stat => {
      const row = doc.createElement('div')
      const term = doc.createElement('dt')
      const value = doc.createElement('dd')
      const bar = doc.createElement('i')
      term.textContent = stat.label
      value.textContent = stat.value
      bar.style.setProperty('--level', stat.level.toFixed(3))
      value.append(bar)
      row.append(term, value)
      return row
    }))
  }
}

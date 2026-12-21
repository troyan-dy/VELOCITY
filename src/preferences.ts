import { courses } from './course.ts'
import type { Course } from './course.ts'
import { gliders } from './gliders.ts'
import type { Glider } from './gliders.ts'

export type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>
export interface Selection { glider: Glider; track: Course }
export interface RecordResult { best: number; improved: boolean; saved: boolean }
export interface Preferences {
  selection: () => Selection
  choose: (glider: Glider, track: Course) => void
  best: (glider: Glider, track: Course) => number
  record: (glider: Glider, track: Course, total: number) => RecordResult
}

const prefix = 'velocity.v1.1.'
const gliderKey = prefix + 'glider'
const trackKey = prefix + 'track'

const findGlider = (id: string | null | undefined) =>
  gliders.find(g => g.id === id) ?? gliders[0]
const findCourse = (id: string | null | undefined) =>
  courses.find(c => c.id === id) ?? courses[0]
const validTime = (value: number) =>
  Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER / 1000

function parseTime(raw: string | null | undefined) {
  if (typeof raw !== 'string' || !raw.trim()) return Infinity
  const value = Number(raw)
  return validTime(value) ? value : Infinity
}

function resolveStorage(storage?: PreferenceStorage | null): PreferenceStorage | null {
  if (storage !== undefined) return storage
  try {
    return typeof window === 'undefined' ? null : window.localStorage ?? null
  } catch {
    return null
  }
}

export function createPreferences(storage?: PreferenceStorage | null): Preferences {
  const store = resolveStorage(storage)
  const bests = new Map<string, number>()
  let selected: Selection | null = null

  function read(key: string) {
    // A missing key (null) is safe to populate. A failed read (undefined)
    // may conceal a faster run in storage, so never overwrite it.
    try { return store?.getItem(key) }
    catch { return undefined }
  }

  function write(key: string, value: string) {
    if (!store) return false
    try { store.setItem(key, value); return true }
    catch { return false }
  }

  const bestKey = (glider: Glider, track: Course) => `${prefix}best.${glider.id}.${track.id}`

  function selection(): Selection {
    if (selected) return { glider: selected.glider, track: selected.track }
    return {
      glider: findGlider(read(gliderKey)),
      track: findCourse(read(trackKey)),
    }
  }

  function choose(glider: Glider, track: Course): void {
    selected = { glider: findGlider(glider?.id), track: findCourse(track?.id) }
    write(gliderKey, selected.glider.id)
    write(trackKey, selected.track.id)
  }

  function scores(key: string) {
    const raw = read(key)
    const stored = parseTime(raw)
    const current = Math.min(bests.get(key) ?? Infinity, stored)
    if (Number.isFinite(current)) bests.set(key, current)
    return { current, stored, readable: raw !== undefined }
  }

  function best(glider: Glider, track: Course): number {
    return scores(bestKey(glider, track)).current
  }

  function record(glider: Glider, track: Course, total: number): RecordResult {
    const key = bestKey(glider, track)
    const { current, stored, readable } = scores(key)
    if (!validTime(total)) return { best: current, improved: false, saved: false }
    const fastest = Math.min(current, total)
    bests.set(key, fastest)
    // A previous record may still be session-only after a quota failure.
    const saved = readable && (fastest === stored || write(key, String(fastest)))
    return { best: fastest, improved: total < current, saved }
  }

  return { selection, choose, best, record }
}

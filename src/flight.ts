import { at, clamp, contact, damp, finish, gates, mix } from './course.ts'

export const step = 1 / 120
export const cruise = 318 / 3.6
export const topSpeed = 478 / 3.6
export const penalty = 2
export type Phase = 'ready' | 'flying' | 'paused' | 'finished'
export type Cue = 'gate' | 'center' | 'miss' | 'impact' | 'finish'
export interface Input { axis: number; boost: boolean }
export interface Pose { x: number; y: number; z: number; yaw: number; bank: number; time: number }

export function formatTime(t: number) {
  const ms = Math.round(t * 1000)
  return [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':') +
    ',' + String(ms % 1000).padStart(3, '0')
}

export class Flight {
  phase: Phase = 'ready'
  s = 0
  side = 0
  lateral = 0
  speed = 0
  time = 0
  energy = 0.68
  boost = 0
  bank = 0
  slip = 0
  next = 0
  centered = 0
  misses = 0
  hits = 0
  recovery = 0
  camSide = 0
  camYaw = 0
  notice: Cue | null = null
  noticeAt = -2
  history: Pose[] = []
  onCue?: (event: Cue) => void
  private lastContact = 0
  private exhausted = false

  get total() { return this.time + this.misses * penalty }
  get pose(): Pose {
    const p = at(this.s, this.side)
    // Bank lifts the keel so that even the tip of the inside wing skims clear.
    const y = 1.03 + 0.038 * Math.sin(this.time * 4.1) +
      0.027 * Math.sin(p.x * 0.22 + p.z * 0.095 + this.time * 1.8) +
      Math.abs(this.bank)*.97 + this.bank*this.bank*2.65
    return { x: p.x, y, z: p.z, yaw: p.yaw + this.slip, bank: this.bank, time: this.time }
  }

  start() {
    const eventHandler = this.onCue
    Object.assign(this, new Flight())
    this.onCue = eventHandler
    this.phase = 'flying'
    this.history.push(this.pose)
  }

  private notify(event: Cue) {
    this.notice = event
    this.noticeAt = this.time
    this.onCue?.(event)
  }

  tick(input: Input) {
    if (this.phase !== 'flying') return
    const dt = step, previous = this.s, oldSide = this.side
    if (!input.boost) this.exhausted = false
    const burn = input.boost && this.energy > 0 && !this.exhausted && this.recovery <= 0
    if (burn) {
      this.energy = Math.max(0, this.energy - dt * 0.219)
      if (!this.energy) this.exhausted = true
    }
    this.boost = damp(this.boost, burn ? 1 : 0, burn ? 5 : 3.8, dt)
    const target = burn ? topSpeed : cruise
    this.speed += clamp(target - this.speed, -38 * dt, (burn ? 65 : 42) * dt)

    const steering = input.axis * clamp(1 - this.recovery * 2.2)
    const velocity = steering * (30 + this.boost * 8) * clamp(this.speed / 34)
    this.lateral = damp(this.lateral, velocity, steering ? 5.9 : 8.5, dt)
    this.side = clamp(this.side + this.lateral * dt, -46, 46)
    if (this.recovery > 0) {
      this.side = damp(this.side, 0, Math.min(7, this.recovery * 9), dt)
      this.recovery = Math.max(0, this.recovery - dt)
    }
    const p = at(this.s)
    const curvature = (at(this.s + 1).yaw - p.yaw)
    const forward = Math.sqrt(Math.max(0, this.speed ** 2 - this.lateral ** 2))
    this.s += dt * forward / (1 - this.side * curvature)
    this.time += dt

    // Sweep each crossed plane exactly once, interpolating lateral motion even
    // when an input changes in the tick that enters the aperture.
    while (this.next < gates.length && this.s >= gates[this.next].s) {
      const g = gates[this.next++]
      const f = clamp((g.s - previous) / (this.s - previous))
      const error = Math.abs(mix(oldSide, this.side, f) - g.side)
      if (error > g.radius - 0.6) {
        this.misses++
        this.notify('miss')
      } else if (error < g.radius * 0.26) {
        this.energy = Math.min(1, this.energy + 0.34)
        this.centered++
        this.exhausted = false
        this.notify('center')
      } else {
        this.notify('gate')
      }
    }

    const here = at(this.s, this.side)
    const hit = contact(here.x, here.z)
    if (hit && hit !== this.lastContact && this.recovery <= 0) {
      this.hits++
      this.recovery = 0.91
      this.lateral = 0
      this.speed *= 0.41
      this.boost = 0
      this.notify('impact')
    }
    this.lastContact = hit

    const turn = clamp(curvature * this.speed * 0.51, -0.22, 0.22)
    this.bank = damp(this.bank, clamp(this.lateral * 0.014 + turn, -0.54, 0.54), 8.2, dt)
    this.slip = damp(this.slip, this.lateral * 0.0044, 8, dt)
    this.camSide = damp(this.camSide, this.side, this.recovery > 0 ? 32 : 14, dt)
    this.camYaw = damp(this.camYaw, mix(here.yaw, at(this.s + 36).yaw, 0.34), 9, dt)
    if (this.s >= finish) {
      this.time -= dt * (this.s - finish) / (this.s - previous)
      this.s = finish
      this.phase = 'finished'
      this.notify('finish')
    }
    this.history.push(this.pose)
    if (this.history.length > 150) this.history.shift()
  }
}

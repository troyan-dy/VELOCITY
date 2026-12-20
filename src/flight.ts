import { angle, at, bearing, clamp, collision, gates, locate, mix, plane } from './course.ts'
import type { Collision } from './course.ts'
import { interpolate, Skimmer, step } from './skimmer.ts'
import type { AirframeState, Input } from './skimmer.ts'

export { step, cruise, topSpeed } from './skimmer.ts'
export type { Input, Pose } from './skimmer.ts'
export const penalty = 2
export type Phase = 'ready' | 'flying' | 'paused' | 'finished'
export type Cue = 'gate' | 'center' | 'miss' | 'impact' | 'graze' | 'return' | 'finish'
export interface Strike extends Collision {
  when: number; vx: number; vz: number; impulse: number
}

export function formatTime(t: number) {
  const ms = Math.round(t * 1000)
  return [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':') +
    ',' + String(ms % 1000).padStart(3, '0')
}

export class Flight extends Skimmer {
  phase: Phase = 'ready'
  s = 0
  side = 0
  energy = 0.68
  next = 0
  centered = 0
  misses = 0
  hits = 0
  recovery = 0
  notice: Cue | null = null
  noticeAt = -2
  history: AirframeState[] = []
  strike: Strike | null = null
  onCue?: (event: Cue) => void
  private exhausted = false
  private interrupted = false

  get total() { return this.time + this.misses * penalty }

  sample(fraction: number) {
    const n = this.history.length
    if(n<2 || fraction>=1 || this.interrupted) return this.pose
    return interpolate(this.history[n-2],this.history[n-1],fraction)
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

  returnToRace() {
    if (this.phase !== 'flying' || this.recovery>0) return
    this.recovery = .93
    this.speed = Math.min(this.speed,32)
    this.boost = 0
    this.interrupted = true
    this.notify('return')
  }

  private relaunch() {
    const g = gates[this.next]
    const last = this.next ? gates[this.next-1].s+2 : 0
    const station = clamp(this.s-9,last,g.s-86)
    const p = at(station)
    this.place(p.x,p.z,bearing(g.x-p.x,g.z-p.z),this.speed)
    this.s = station
    this.side = 0
    this.history.length = 0
    this.history.push(this.pose)
    this.interrupted = false
  }

  private resolveContact(hit: Collision) {
    const vx = Math.sin(this.course), vz = -Math.cos(this.course)
    const into = Math.max(0,-vx*hit.nx-vz*hit.nz)
    this.x += (hit.depth+.068)*hit.nx
    this.z += (hit.depth+.068)*hit.nz
    const repeated = this.strike?.id===hit.id && this.recovery>0
    // The swept wing can still overlap the face for a tick as the nose
    // swings out. Separate the shapes without applying a second impulse.
    if (repeated && !into) return
    if (!repeated) {
      this.strike = {...hit,when:this.time,vx,vz,impulse:into}
      this.hits++
      this.boost = 0
      this.power *= .39
    }

    if (into<.46 && Math.abs(this.side)<120) {
      // Remove only the inward velocity. A light scrape should leave the
      // pilot in charge of the racing line, not teleport to the centre.
      const kick = into*1.35+.134
      const out = bearing(vx+hit.nx*kick,vz+hit.nz*kick)
      this.course += angle(out-this.course)
      this.yaw += angle(this.course-this.yaw)*.87
      this.rate *= .14
      this.recovery = .42
      if (!repeated) {
        this.speed *= .831-.23*into
        this.notify('graze')
      }
    } else {
      this.recovery = .93
      this.interrupted = true
      if (!repeated) this.speed *= .41
      this.notify('impact')
    }
  }

  private crossing(oldX: number, oldZ: number) {
    const g = gates[this.next]
    const a = plane(g,oldX,oldZ), b = plane(g,this.x,this.z)
    // Signed distances detect crossings even if both endpoints are outside
    // the thin gate mesh. Only the next forward-facing plane can score.
    if (a.forward >= 0 || b.forward < 0) return
    const fraction = -a.forward/(b.forward-a.forward)
    const error = Math.abs(mix(a.right,b.right,fraction))
    // A ship that has left the course cannot finish by crossing infinitely
    // extended planes out at sea. The pilot can turn back or press Space.
    if (error>155) return
    this.next++
    if (error > g.radius-.6) {
      this.misses++
      this.notify('miss')
    } else if (error <= g.radius*.26) {
      this.energy = Math.min(1,this.energy+.34)
      this.centered++
      this.exhausted = false
      this.notify('center')
    } else {
      this.notify('gate')
    }

    if (this.next === gates.length) {
      this.x = mix(oldX,this.x,fraction)
      this.z = mix(oldZ,this.z,fraction)
      this.time -= step*(1-fraction)
      this.phase = 'finished'
      this.notify('finish')
    }
  }

  tick(input: Input) {
    if (this.phase !== 'flying') return
    this.recovery = Math.max(0,this.recovery-step)
    if (this.interrupted) {
      this.time += step
      this.power *= .89
      this.rpm *= .963
      if (this.recovery <= .74) this.relaunch()
      return
    }

    const oldX = this.x, oldZ = this.z
    if (!input.boost) this.exhausted = false
    const burn = input.boost && !input.brake && this.energy>0 && !this.exhausted && this.recovery<=0
    if (burn) {
      this.energy = Math.max(0,this.energy-step*.219)
      if (!this.energy) this.exhausted = true
    }
    this.move(input,burn)
    this.crossing(oldX,oldZ)
    const position = locate(this.x,this.z,this.s)
    this.s = position.s
    this.side = position.side
    const hit = collision(this.x,this.z,this.yaw,this.bank,this.height)
    if (this.phase === 'flying' && hit) this.resolveContact(hit)
    this.history.push(this.pose)
    if (this.history.length>150) this.history.shift()
  }
}

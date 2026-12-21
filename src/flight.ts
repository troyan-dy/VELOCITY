import { angle, bearing, clamp, courses, mix, plane } from './course.ts'
import type { Collision, Course } from './course.ts'
import { gliders } from './gliders.ts'
import type { Glider } from './gliders.ts'
import { interpolate, Skimmer, step, swell } from './skimmer.ts'
import type { AirframeState, Input } from './skimmer.ts'

export { step, cruise, topSpeed } from './skimmer.ts'
export type { Input, Pose } from './skimmer.ts'
export { gliders } from './gliders.ts'
export type { Glider, GliderId } from './gliders.ts'
export { courses } from './course.ts'
export type { Course } from './course.ts'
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
  private atFlag: AirframeState | null = null
  private deceleration = 0
  private coastTicks = 0
  // Every race rule reads gates, chart and rocks from this course.
  readonly track: Course

  constructor(glider: Glider = gliders[0], track: Course = courses[0]) {
    super(glider)
    this.track = track
  }

  get total() { return this.time + this.misses * penalty }
  get afterFlag() { return this.coastTicks*step }
  get coasting() { return this.phase==='finished' && this.afterFlag<2.6 }

  sample(fraction: number) {
    const n = this.history.length
    if(n<2 || fraction>=1 || this.interrupted) return this.coastTicks ? this.history[n-1] : this.pose
    return interpolate(this.history[n-2],this.history[n-1],fraction)
  }

  // The stopwatch and gate results are latched at the plane. Integrate the
  // visual run-out separately so the ship can clear the final three rings.
  coast() {
    const p = this.atFlag
    if (!p || !this.coasting) return
    this.coastTicks++
    const t = this.afterFlag
    const drag = Math.exp(-this.deceleration*t)
    const distance = p.speed*(1-drag)/this.deceleration
    const x = p.x + Math.sin(p.course)*distance
    const z = p.z - Math.cos(p.course)*distance
    const time = p.time+t, roll = Math.exp(-4.3*t)
    const y = mix(1.05+.28*swell(x,z,time),p.y,roll)
    const next = {
      ...p,x,y,z,time,travel:p.travel+distance,speed:p.speed*drag,
      yaw:mix(p.course,p.yaw,roll),bank:p.bank*roll,slip:p.slip*roll,rate:p.rate*roll,
      camYaw:mix(p.course,p.camYaw,Math.exp(-2.87*t)),camRoll:p.camRoll*roll,
      camLead:p.camLead*roll,camHeight:mix(3.54,p.camHeight,roll),
      pitch:p.pitch*roll-.048*Math.sin(Math.min(t*2.37,Math.PI)),
      boost:p.boost*roll,brake:Math.sin(Math.min(t*2.19,Math.PI))*.65,
      rpm:mix(.21,p.rpm,drag),rotorPhase:p.rotorPhase+2.81*t+19*(1-drag),
      left:mix(.151,p.left,roll),right:mix(.151,p.right,roll),
    }
    this.history.push(next)
    if (this.history.length>150) this.history.shift()
  }

  start() {
    const eventHandler = this.onCue
    // A fresh run keeps the glider and course chosen before the race.
    Object.assign(this, new Flight(this.glider, this.track))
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
    const { gates, at } = this.track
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
    const { gates, collision } = this.track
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
      this.atFlag = this.pose
      // An off-centre finish can point at a rock. Limit the roll-out to the
      // available clear water instead of flying through it behind the score.
      let clear = 0
      while(clear<78 && !collision(this.x+Math.sin(this.course)*clear,
        this.z-Math.cos(this.course)*clear,this.course)) clear++
      this.deceleration = Math.max(1.83,this.speed/Math.max(1,clear-4))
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
    const position = this.track.locate(this.x,this.z,this.s)
    this.s = position.s
    this.side = position.side
    const hit = this.track.collision(this.x,this.z,this.yaw,this.bank,this.height)
    if (this.phase === 'flying' && hit) this.resolveContact(hit)
    this.history.push(this.pose)
    if (this.history.length>150) this.history.shift()
  }
}

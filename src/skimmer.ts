import { angle, clamp, damp, mix, smooth } from './course.ts'

export const step = 1 / 120
export const cruise = 318 / 3.6
export const topSpeed = 478 / 3.6
export const approachSpeed = 166 / 3.6

export interface Input { axis: number; boost: boolean; brake?: boolean }
export interface Pose {
  x: number; y: number; z: number
  yaw: number; bank: number; pitch: number; time: number
}
export interface AirframeState extends Pose {
  camHeight: number; camYaw: number; camRoll: number; camLead: number
  course: number; speed: number; rate: number; slip: number; travel: number
  boost: number; brake: number; rpm: number; rotorPhase: number; left: number; right: number
}

export function interpolate(a: AirframeState, b: AirframeState, fraction: number) {
  if (fraction>=1 || b.time-a.time>step*1.5) return b
  // Headings are integrated continuously, so crossing north or south does
  // not introduce a discontinuity when the camera samples between two ticks.
  const result = {...b}
  for (const key of Object.keys(b) as (keyof AirframeState)[]) {
    result[key] = mix(a[key],b[key],fraction)
  }
  return result
}

// Match the large waves in the sea vertex shader. Fine capillary ripples
// affect reflection only and do not shake the vehicle.
export function swell(x: number, z: number, t: number) {
  return .083*Math.sin(x*.24 + z*.33 + 1.31*t)
       + .067*Math.sin(x*-.35 + z*.17 - 1.15*t)
       + .042*Math.sin(x*.09 + z*.66 + 1.63*t)
}

// Free world-space motion. No curve, gate, road tangent or steering target is
// passed into the integrator. Yaw is the attitude of the hull and course is
// the direction of actual travel. Their difference is the transient sideslip.
export class Skimmer {
  x = 0
  z = 0
  height = 1.03
  yaw = 0
  course = 0
  speed = 0
  rate = 0
  boost = 0
  brake = 0
  pitch = 0
  bank = 0
  rpm = .21
  rotorPhase = 0
  power = .075
  travel = 0
  time = 0

  camYaw = 0
  camHeight = 3.54
  camRoll = 0
  camLead = 0
  private panVelocity = 0
  private steering = 0
  private held = 0
  private rollSpeed = 0
  private vertical = 0

  get slip() { return angle(this.yaw-this.course) }
  get lateral() { return Math.sin(this.slip)*this.speed }
  // Differential thrust initiates a turn. Throttle and spool speed have
  // different time constants, so the exhaust responds before the rotors.
  thrust(flank: number) {
    const balance = clamp(this.rate*.73 + this.rollSpeed*.044,-1,1)
    return clamp(this.power*(1-flank*.165*balance),0,1.08)
  }
  get pose(): AirframeState {
    return {
      x:this.x, y:this.height, z:this.z, yaw:this.yaw, bank:this.bank, pitch:this.pitch, time:this.time,
      speed:this.speed, course:this.course, rate:this.rate, travel:this.travel, slip:this.slip,
      camYaw:this.camYaw, camHeight:this.camHeight, camRoll:this.camRoll, camLead:this.camLead,
      boost:this.boost, brake:this.brake, rpm:this.rpm, rotorPhase:this.rotorPhase,
      left:this.thrust(-1), right:this.thrust(1),
    }
  }

  protected place(x: number, z: number, yaw: number, speed: number) {
    this.x = x
    this.z = z
    this.yaw = this.course = this.camYaw = yaw
    this.speed = speed
    this.steering = this.held = this.rollSpeed = this.rate = this.vertical = 0
    this.bank = this.camRoll = this.pitch = this.boost = this.brake = 0
    this.camLead = this.panVelocity = 0
    this.rpm = .42
    this.power = .19
    this.height = 1.03
    this.camHeight = 3.54
  }

  protected move(input: Input, burn: boolean) {
    const dt = step
    const braking = !!input.brake
    this.boost = damp(this.boost,burn ? 1 : 0,burn ? 6.4 : 4.9,dt)
    this.brake = damp(this.brake,braking ? 1 : 0,10,dt)

    // The first fraction of a key press acts like a small stick input.
    // Longer presses smoothly bring the steering up to full lock.
    const axis = clamp(input.axis,-1,1)
    this.held = axis && this.steering === axis ? this.held+dt : 0
    this.steering = axis
    // At boost a tap still changes the heading by about the same amount.
    // Sustained input gets extra authority to keep the turning radius usable.
    const tap = .345 - this.boost*.068
    const lock = mix(tap,1,smooth((this.held-.075)/(.285+this.boost*.043)))
    const authority = (1.32 + this.boost*.279 + this.brake*.29) * mix(.65,1,clamp(this.speed/31))
    const desired = axis * lock * authority
    const response = this.rate*axis<0 ? 18 : (!axis ? 14.3 : 12.35) + this.boost*1.53
    this.rate = damp(this.rate,desired,response,dt)
    this.yaw += this.rate*dt

    // Momentum initially carries the ship along its previous heading. When
    // the pilot lets go, the hull holds its heading and the drift washes out.
    const grip = 6.3 + this.brake*1.84 + this.boost*3.153
    const lastDirection = this.course
    this.course += this.slip*(1-Math.exp(-grip*dt))
    const loaded = Math.min(1,Math.abs(this.slip)*4.7)
    const target = braking ? approachSpeed : (burn ? topSpeed : cruise)*(1-.061*loaded*loaded)
    const previousSpeed = this.speed
    this.speed += clamp(target-this.speed,-(braking ? 93 : 38)*dt,(burn ? 65 : 42)*dt)
    const distance = this.speed*dt, direction = (lastDirection+this.course)*.5
    this.x += Math.sin(direction)*distance
    this.z -= Math.cos(direction)*distance
    this.travel += distance
    this.time += dt

    const roll = clamp(.31*this.rate+.69*this.slip,-.536,.536)
    this.rollSpeed += ((roll-this.bank)*195 - this.rollSpeed*21.2)*dt
    this.bank += this.rollSpeed*dt
    const b = Math.abs(this.bank)
    const forwardX = Math.sin(this.yaw), forwardZ = -Math.cos(this.yaw)
    const front = swell(this.x+forwardX*3,this.z+forwardZ*3,this.time)
    const aft = swell(this.x-forwardX*2,this.z-forwardZ*2,this.time)
    const climb = (this.speed-previousSpeed)/dt
    const throttle = braking ? .08 : burn ? 1 :
      clamp(.52+.128*this.speed/cruise+climb*.0057+.039*loaded,.15,.86)
    this.power = damp(this.power,throttle,braking ? 12 : 7.1,dt)
    this.rpm = damp(this.rpm,.2+.43*this.speed/topSpeed+.37*this.power,3.8,dt)
    const spin = this.rpm-.21
    this.rotorPhase += dt*(2.81+18*spin**2+152*spin**4)
    this.pitch = damp(this.pitch,(front-aft)*.122+climb*.00058+this.boost*.014,9.1,dt)

    // Lift on the inside wing rises ahead of the roll. A damped suspension
    // tracks the water and prevents the wingtip from clipping a wave crest.
    const hover = 1.09 + .48*(front+aft) + .038*Math.sin(this.time*3.35)
    const lift = b*.85 + 2.7*b*b + Math.max(0,Math.sign(this.bank)*this.rollSpeed)*.27
    this.vertical += ((hover+lift-this.height)*161 - 19.8*this.vertical)*dt
    this.height += this.vertical*dt
    const tip = 3.375*Math.sin(b) + .353*Math.cos(b) + 3.31*Math.sin(this.pitch)
    this.height = Math.max(this.height,tip+.245)
    this.camHeight = damp(this.camHeight,3.54+(this.height-1.09)*.65,7,dt)
    const look = this.course + this.slip*(.41+.016*this.boost)+this.rate*.065
    this.camYaw += angle(look-this.camYaw)*(1-Math.exp(-10*dt))
    this.camRoll = damp(this.camRoll,this.bank*.114,5.9,dt)
    // Keep an inside view of the turn, but filter rapid changes of lock
    // separately from the hull. The camera never steers the vehicle.
    const pan = this.rate*.041
    this.panVelocity += ((pan-this.camLead)*625 - 46*this.panVelocity)*dt
    this.camLead += this.panVelocity*dt
  }
}

import { angle, clamp, damp, mix, smooth } from './course.ts'
import { gliders } from './gliders.ts'
import type { Glider } from './gliders.ts'

export const step = 1 / 120
// Speed limits of the default glider, Vector.
export const cruise = gliders[0].cruise
export const topSpeed = gliders[0].topSpeed
export const approachSpeed = 166 / 3.6
// Sea-level air density, kg/m³.
const air = 1.225

// Rotor pitch speed at which thrust balances the drag of the given area at
// a steady speed. Above its pitch speed a rotor windmills and brakes the hull.
function pitchSpeed(glider: Glider, speed: number, area: number) {
  return speed + .5*air*area*speed*speed/glider.rotor
}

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
  readonly glider: Glider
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

  constructor(glider: Glider = gliders[0]) {
    this.glider = glider
  }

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
    // A brief tap changes heading by about the same amount under boost.
    const tap = .345 - this.boost*.068
    const lock = mix(tap,1,smooth((this.held-.075)/(.285+this.boost*.043)))
    const g = this.glider
    const authority = (1.32 + this.boost*.279 + this.brake*.29) * mix(.65,1,clamp(this.speed/31)) * g.turn
    // At higher speed, hold back the rudder before the keel saturates.
    // a = v·ω, so the minimum radius rises with v². Small taps retain
    // their authority. Braking buys a tighter turn without steering assists.
    const v = Math.max(this.speed,1)
    const limitYaw = g.sideForce/(g.mass*v)
    const desired = axis * Math.min(lock*authority,.98*limitYaw)
    // Yaw inertia: a heavier hull answers the same key press more slowly.
    const response = (this.rate*axis<0 ? 18 : (!axis ? 14.3 : 12.35) + this.boost*1.53) * g.agility
    this.rate = damp(this.rate,desired,response,dt)
    this.yaw += this.rate*dt

    // Forces in newtons. Rotor thrust acts along the hull and falls linearly
    // towards the pitch speed set by cruise, boost or brake. The pitch speeds
    // balance drag exactly at cruise, top and approach speed, so the glider
    // settles there by itself. Nothing steers it towards a target.
    const area = g.dragArea*(1+g.airbrake*this.brake)
    const drive = mix(pitchSpeed(g,g.cruise,g.dragArea),pitchSpeed(g,g.topSpeed,g.dragArea),this.boost)
    const setting = mix(drive,pitchSpeed(g,approachSpeed,g.dragArea*(1+g.airbrake)),this.brake)
    const thrust = g.rotor*(setting-this.speed)
    const drag = .5*air*area*this.speed*this.speed

    // Momentum carries the ship along its previous course. The keel bends the
    // velocity towards the hull, but only up to the lateral load it can hold.
    // Beyond that the hull slides. When the pilot lets go, the hull holds its
    // heading and the drift washes out.
    const slip = this.slip
    const grip = g.keel/g.mass*(1 + this.brake*.292)
    const limit = limitYaw*dt
    const keel = clamp(slip*(1-Math.exp(-grip*dt)),-limit,limit)
    const turn = clamp(keel + thrust*Math.sin(slip)/(g.mass*v)*dt,-limit,limit)
    const lastDirection = this.course
    this.course += slip>0 ? clamp(turn,0,slip) : clamp(turn,slip,0)
    // The keel force leans back by the slip angle and drags the hull.
    const scrub = g.scrub*Math.abs(keel*v/dt*Math.sin(slip))
    const loaded = Math.min(1,Math.abs(this.slip)*4.7)
    const previousSpeed = this.speed
    this.speed = Math.max(0,this.speed+((thrust*Math.cos(slip)-drag)/g.mass-scrub)*dt)
    const distance = this.speed*dt, direction = (lastDirection+this.course)*.5
    this.x += Math.sin(direction)*distance
    this.z -= Math.cos(direction)*distance
    this.travel += distance
    this.time += dt

    // Anticipate the turn with the rudder and lean into the measured load.
    const sideAccel = (this.course-lastDirection)*v/dt
    const roll = clamp(.16*this.rate+.0039*sideAccel+.26*this.slip,-.536,.536)
    this.rollSpeed += ((roll-this.bank)*195 - this.rollSpeed*21.2)*dt
    this.bank += this.rollSpeed*dt
    const b = Math.abs(this.bank)
    const forwardX = Math.sin(this.yaw), forwardZ = -Math.cos(this.yaw)
    const front = swell(this.x+forwardX*3,this.z+forwardZ*3,this.time)
    const aft = swell(this.x-forwardX*2,this.z-forwardZ*2,this.time)
    const climb = (this.speed-previousSpeed)/dt
    const throttle = braking ? .08 : burn ? 1 :
      clamp(.52+.128*this.speed/g.cruise+climb*.0057+.039*loaded,.15,.86)
    this.power = damp(this.power,throttle,braking ? 12 : 7.1,dt)
    this.rpm = damp(this.rpm,.2+.43*this.speed/g.topSpeed+.37*this.power,3.8,dt)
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

import * as T from 'three'
import { clamp, gates } from '../course.ts'
import type { Flight } from '../flight.ts'
import { Airframe } from './hull.ts'
import { makeMist, makeSurf } from './coast.ts'
import { paint } from './maps.ts'
import { Ocean } from './ocean.ts'
import { Lens } from './lens.ts'
import { Impact } from './impact.ts'
import { Propulsion } from './propulsion.ts'
import { makeRings } from './rings.ts'
import { cloudField, makeSky } from './sky.ts'
import { makeStones } from './stone.ts'
import { castShadows } from './sunlight.ts'
import { Wake } from './wake.ts'

export class World {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(58,2,.095,2100)
  private materials = paint()
  private ship = new Airframe(this.materials)
  private engines = new Propulsion(this.materials)
  private wake = new Wake(this.materials)
  private ocean = new Ocean(this.materials)
  private lens = new Lens()
  private impact = new Impact()
  private rings = makeRings(this.materials)
  private height = 0
  private quality = 1
  private slow = 0

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas, antialias:false, alpha:false, powerPreference:'high-performance',
    })
    this.renderer.setClearColor(0xe88781)
    this.materials.clouds.value = cloudField(this.renderer,this.materials.noiseMap.value)
    const stones = makeStones(this.materials)
    castShadows(this.renderer,stones,this.materials)
    this.scene.add(makeSky(this.materials),stones,this.rings.group,makeMist(this.materials))
    this.ship.add(this.engines.metal,this.engines.fire)
    // Only the environment goes into the mirror. Both passes share the same scene.
    for (const part of [this.ship,this.wake.group,this.ocean.mesh,makeSurf(this.materials),this.impact.mesh]) {
      part.traverse(child => child.layers.set(1))
      this.scene.add(part)
    }
    this.ship.traverse(child=>child.layers.enable(0))
    this.engines.fire.traverse(child=>child.layers.set(1))
    this.camera.layers.enable(1)
    this.resize()
  }

  resize() {
    const w = Math.max(1,window.innerWidth), h = Math.max(1,window.innerHeight)
    const density = Math.min(window.devicePixelRatio || 1, 1.65, 2304/w, 1440/h)
    const width = Math.max(1,Math.round(w*density))
    this.height = Math.max(1,Math.round(h*density))
    this.renderer.setSize(width,this.height,false)
    this.lens.resize(width,this.height,this.quality)
    this.ocean.resize(width,this.height,.6875*this.quality)
    this.camera.aspect = w/h
  }

  sampleFrame(seconds: number) {
    if (seconds > .2 || this.quality < .55) return
    this.slow = clamp(this.slow + (seconds > .021 ? 1 : -.25), 0, 68)
    if (this.slow >= 68) {
      this.quality = this.quality === 1 ? .75 : .50
      this.slow = 0
      this.resize()
    }
  }

  get stats() {
    const gl = this.renderer.getContext()
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      size: [gl.drawingBufferWidth,gl.drawingBufferHeight], quality: this.quality,
      drawCalls: this.lens.draws,
    }
  }

  draw(flight: Flight, fraction = 1) {
    const f = flight.sample(fraction)
    this.materials.clock.value = f.time
    this.rings.update(flight.next,f.time)
    let nearest = gates[Math.min(gates.length-1,flight.next)]
    const last = gates[flight.next-1]
    if (last && Math.hypot(last.x-f.x,last.z-f.z)<Math.hypot(nearest.x-f.x,nearest.z-f.z))
      nearest = last
    this.materials.archPose.value.set(nearest.x,nearest.z,Math.cos(nearest.yaw),Math.sin(nearest.yaw))
    this.materials.archRadius.value = nearest.radius
    const a = f.camYaw
    this.ship.position.set(f.x,f.y,f.z)
    this.ship.rotation.set(f.pitch,-f.yaw,-f.bank,'YXZ')
    const camera = this.camera
    // Keep the angular width of the craft on 16:9 screens and clear the wingtips.
    const aspect = clamp(camera.aspect,1.29,2.25)
    const lens = .5543 * Math.pow(2/aspect,.82)
    camera.fov = T.MathUtils.radToDeg(2*Math.atan(lens)) + f.boost*6.4 - f.brake*1.6
    camera.updateProjectionMatrix()
    const follow = 11.6 + f.boost*.24
    camera.position.set(f.x - Math.sin(a)*follow, f.camHeight, f.z + Math.cos(a)*follow)
    camera.rotation.set(-.042, -a-f.rate*.041, -f.camRoll, 'YXZ')
    const strike = flight.strike
    this.impact.update(strike,f.time)
    if(strike && f.time>=strike.when && f.time-strike.when<.36) {
      const age = f.time-strike.when
      const kick = Math.sin(age*35)*Math.exp(-age*10)*(.7+.9*strike.impulse)
      const direction = strike.nx*Math.cos(a)+strike.nz*Math.sin(a)
      camera.position.y += .093*kick
      camera.rotation.z += .026*kick*direction
    }
    const pixels = this.height*.5 / Math.tan(camera.fov*Math.PI/360)
    this.ship.update(f)
    this.engines.update(f)
    this.wake.update(f,flight.history,pixels,this.quality)
    this.ocean.reflect(this.renderer,this.scene,camera,this.ship,f.course)
    this.lens.render(this.renderer,this.scene,camera,f)
  }
}

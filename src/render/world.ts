import * as T from 'three'
import { clamp, gates, smooth } from '../course.ts'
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
  private lens = new Lens(this.materials)
  private impact = new Impact()
  private rings = makeRings(this.materials)
  private stones = makeStones(this.materials)
  private height = 0
  private quality = 1
  private slow = 0
  private idleClock = 0

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas, antialias:false, alpha:false, powerPreference:'high-performance',
    })
    this.renderer.setClearColor(0xe88781)
    this.rebuildSky()
    this.scene.add(makeSky(this.materials),this.rings.group,makeMist(this.materials))
    this.ship.add(this.engines.metal,this.engines.fire)
    // The sea reflects the scenery and the solid airframe. Spray and
    // luminous exhaust have their own treatment at the surface.
    for (const part of [this.ship,this.wake.group,this.ocean.mesh,makeSurf(this.materials),this.impact.mesh]) {
      part.traverse(child => child.layers.set(1))
      this.scene.add(part)
    }
    this.ship.traverse(child=>child.layers.enable(0))
    this.engines.fire.traverse(child=>child.layers.set(1))
    this.camera.layers.enable(1)
    this.resize()
  }

  // A restored WebGL context has no pixels in its offscreen render targets.
  // Recreate just the two static passes without touching the ongoing race.
  rebuildSky() {
    const paint = this.materials
    paint.clouds.value?.dispose()
    paint.sunDepth.value?.dispose()
    paint.clouds.value = cloudField(this.renderer,paint.noiseMap.value)
    castShadows(this.renderer,this.stones,paint)
    this.scene.add(this.stones)
  }

  resize() {
    const w = Math.max(1,window.innerWidth), h = Math.max(1,window.innerHeight)
    // Keep 2560×1440 at native resolution on desktop. For larger surfaces
    // cap total samples as well as either dimension, preserving aspect ratio.
    const density = Math.min(window.devicePixelRatio || 1, 2, 3072/w, 1728/h,
      Math.sqrt(4_145_000/(w*h))) * (this.quality<.55 ? .84 : 1)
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

  draw(flight: Flight, fraction = 1, idleTime = 0) {
    if (flight.phase==='ready') this.idleClock=idleTime
    const f = flight.sample(fraction)
    const start = 1-smooth(f.time/1.26)
    const end = smooth(flight.afterFlag/2.57)
    const drift = Math.sin(this.idleClock*.38)
    this.materials.clock.value = f.time+Math.sin(this.idleClock*.287)*start*2.7
    if(flight.phase==='ready') {
      f.y += .041*Math.sin(idleTime*1.781)
      f.bank = .018*Math.sin(idleTime*1.198)
      f.pitch = .01*Math.sin(idleTime*1.041)
      f.rotorPhase = idleTime*2.81
      f.left = .186+.015*Math.sin(idleTime*2.624)
      f.right = .186+.015*Math.sin(idleTime*2.577+.565)
    }
    this.rings.update(flight.next,f.time)
    let nearest = gates[Math.min(gates.length-1,flight.next)]
    const last = gates[flight.next-1]
    if (last && Math.hypot(last.x-f.x,last.z-f.z)<Math.hypot(nearest.x-f.x,nearest.z-f.z))
      nearest = last
    this.materials.archPose.value.set(nearest.x,nearest.z,Math.cos(nearest.yaw),Math.sin(nearest.yaw))
    this.materials.archRadius.value = nearest.radius
    const a = f.camYaw+start*(.166+.048*drift)+end*.215
    this.ship.position.set(f.x,f.y,f.z)
    this.ship.rotation.set(f.pitch,-f.yaw,-f.bank,'YXZ')
    const camera = this.camera
    // Keep the angular width of the craft on 16:9 screens and clear the wingtips.
    const aspect = clamp(camera.aspect,1.29,2.25)
    const lens = .5543 * Math.pow(2/aspect,.82)
    camera.fov = T.MathUtils.radToDeg(2*Math.atan(lens)) + f.boost*6.4 - f.brake*1.6
    camera.updateProjectionMatrix()
    const follow = 11.6 + f.boost*.24 - start*.822 - 1.21*end
    camera.position.set(f.x - Math.sin(a)*follow, f.camHeight-.305*start-.44*end, f.z + Math.cos(a)*follow)
    camera.rotation.set(-.042, -a-f.camLead+start*.315+end*.265, -f.camRoll, 'YXZ')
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
    this.lens.render(this.renderer,this.scene,camera,f,this.ship)
  }
}

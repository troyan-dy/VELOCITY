import * as T from 'three'
import { clamp, courses, mix, smooth } from '../course.ts'
import type { Course } from '../course.ts'
import type { Flight } from '../flight.ts'
import type { AirframeState } from '../skimmer.ts'
import { applyAtmosphere, clearColor } from './atmosphere.ts'
import { Airframe } from './hull.ts'
import { makeMist, makeSurf, mistGeometry, surfGeometry } from './coast.ts'
import { paint } from './maps.ts'
import type { Paint } from './maps.ts'
import { Ocean } from './ocean.ts'
import { Lens } from './lens.ts'
import { Impact } from './impact.ts'
import { Propulsion } from './propulsion.ts'
import { makeRings } from './rings.ts'
import { cloudField, makeSky } from './sky.ts'
import { makeStones, stoneMaterial, stoneSectors } from './stone.ts'
import { castShadows } from './sunlight.ts'
import type { AirframeId } from './variants.ts'
import { Wake } from './wake.ts'

// Replaces a buffer in place, keeping the mesh, its material and its layers.
function swap(mesh: T.Mesh, geometry: T.BufferGeometry) {
  mesh.geometry.dispose()
  mesh.geometry = geometry
}

// Lens and composition for a viewport aspect. From 1.29 up this is exactly
// the original tuning, which keeps the angular width of the craft on 16:9
// screens. Narrower windows ease the horizontal half-angle down to a fixed
// minimum instead of cropping the wingtips, centre the menu pan and drop the
// craft into the lower part of a tall frame, below the menu.
export function framing(aspect: number) {
  const lens = .5543 * Math.pow(2/clamp(aspect,1.29,2.25),.82)
  if (aspect >= 1.29) return {lens, pan: 1, drop: 0}
  const narrow = smooth(clamp((1.29-aspect)/.54))
  // Below .45 the vertical angle stops growing, near 110 degrees.
  const tall = mix(lens*1.29,.64,narrow)/Math.max(aspect,.45)
  // The default shot has the craft .16 rad below its axis. Pitch up until
  // it sits about halfway down the lower half of the frame.
  return {lens: tall, pan: 1-narrow, drop: narrow*Math.max(0,Math.atan(.5*tall)-.16)}
}

// Places the chase camera. The menu offsets blend out with start and end,
// so the shot stays continuous from the start screen into the race.
export function aim(camera: T.PerspectiveCamera, f: AirframeState, start: number, end: number, drift: number) {
  const {lens, pan, drop} = framing(camera.aspect)
  const a = f.camYaw+start*(.166+.048*drift)+end*.215
  camera.fov = T.MathUtils.radToDeg(2*Math.atan(lens)) + f.boost*6.4 - f.brake*1.6
  camera.updateProjectionMatrix()
  // At the FOV cap, pull back slightly to keep the nearer wing in frame.
  const follow = 11.6 + f.boost*.24 - start*.822 - 1.21*end + 8*Math.max(0,.62-camera.aspect)
  camera.position.set(f.x - Math.sin(a)*follow, f.camHeight-.305*start-.44*end, f.z + Math.cos(a)*follow)
  camera.rotation.set(-.042+drop*Math.max(start,end),
    -a-f.camLead+start*.315*pan+end*.265*pan, -f.camRoll, 'YXZ')
  return a
}

// Everything that depends on the chart. Materials and uniform objects persist
// across courses; only chart buffers are rebuilt, and old ones are disposed.
export class Stage {
  readonly rings: ReturnType<typeof makeRings>
  readonly stones: T.Group
  readonly mist: T.Mesh
  readonly surf: T.Mesh
  private paint: Paint
  private rock: T.ShaderMaterial
  private current: Course

  constructor(paint: Paint, course: Course = courses[0]) {
    this.paint = paint
    this.current = course
    this.rock = stoneMaterial(paint)
    this.stones = makeStones(paint, course.slabs, this.rock)
    this.mist = makeMist(paint, course.slabs)
    this.surf = makeSurf(paint, course.slabs)
    this.rings = makeRings(paint, course)
    applyAtmosphere(paint, course.id)
  }

  get course() {
    return this.current
  }

  // Returns false when the chart is already on stage.
  select(course: Course) {
    if (course.id === this.current.id) return false
    this.current = course
    for (const sector of this.stones.children as T.Mesh[]) sector.geometry.dispose()
    this.stones.clear()
    for (const geometry of stoneSectors(course.slabs)) this.stones.add(new T.Mesh(geometry, this.rock))
    swap(this.mist, mistGeometry(course.slabs))
    swap(this.surf, surfGeometry(course.slabs))
    this.rings.build(course)
    applyAtmosphere(this.paint, course.id)
    return true
  }
}

export class World {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(58,2,.095,2100)
  private materials = paint()
  private stage = new Stage(this.materials)
  // At most one hull per airframe. Switching back reuses its buffers.
  private hulls = new Map<AirframeId,Airframe>()
  private ship: Airframe
  private engines = new Propulsion(this.materials)
  private wake = new Wake(this.materials)
  private ocean = new Ocean(this.materials)
  private lens = new Lens(this.materials)
  private impact = new Impact()
  private clouds: T.WebGLRenderTarget|null = null
  private shadow: T.WebGLRenderTarget|null = null
  private height = 0
  private quality = 1
  private slow = 0
  private idleClock = 0

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas, antialias:false, alpha:false, powerPreference:'high-performance',
    })
    this.renderer.setClearColor(clearColor(this.stage.course.id))
    this.ship = this.hull('vector')
    this.ship.add(this.engines.metal,this.engines.fire)
    const {stones,rings,mist,surf} = this.stage
    this.scene.add(stones,makeSky(this.materials),rings.group,mist,this.ship)
    // The sea reflects the scenery and the solid airframe. Spray and
    // luminous exhaust have their own treatment at the surface.
    for (const part of [this.wake.group,this.ocean.mesh,surf,this.impact.mesh]) {
      part.traverse(child => child.layers.set(1))
      this.scene.add(part)
    }
    this.engines.metal.traverse(child => {
      child.layers.set(1)
      child.layers.enable(0)
    })
    this.engines.fire.traverse(child=>child.layers.set(1))
    this.camera.layers.enable(1)
    canvas.addEventListener('webglcontextlost', () => this.releaseBuffers())
    this.rebuildSky()
    this.resize()
  }

  get course() {
    return this.stage.course
  }

  get glider(): AirframeId {
    return this.ship.variant
  }

  // Shows a course and a glider immediately, for a menu preview or a race,
  // on the same context. Repeated ids keep everything as it is.
  select(track: Course, gliderId: AirframeId) {
    const ship = this.hull(gliderId)
    if (ship !== this.ship) {
      // The shared engines move with the active hull and are never disposed.
      ship.add(this.engines.metal,this.engines.fire)
      ship.position.copy(this.ship.position)
      ship.quaternion.copy(this.ship.quaternion)
      this.scene.remove(this.ship)
      this.scene.add(ship)
      this.ship = ship
    }
    if (this.stage.select(track)) {
      this.renderer.setClearColor(clearColor(track.id))
      this.relight()
    }
  }

  private hull(id: AirframeId) {
    let ship = this.hulls.get(id)
    if (!ship) {
      ship = new Airframe(this.materials,id)
      ship.traverse(child => {
        child.layers.set(1)
        child.layers.enable(0)
      })
      this.hulls.set(id,ship)
    }
    return ship
  }

  // Three installs disposal listeners on each buffer in the current GL
  // context. Detach them while it is lost, before Three restores a new
  // context. Otherwise switching charts later tries to delete stale handles.
  // CPU data survives dispose(), so neither the race nor the scene is reset.
  private releaseBuffers() {
    const resources = new Set<T.BufferGeometry | T.Material>()
    const collect = (obj: T.Object3D) => {
      if (!(obj instanceof T.Mesh || obj instanceof T.Points)) return
      resources.add(obj.geometry)
      if (Array.isArray(obj.material)) obj.material.forEach(m => resources.add(m))
      else resources.add(obj.material)
    }
    this.scene.traverse(collect)
    for (const hull of this.hulls.values()) hull.traverse(collect)
    for (const resource of resources) resource.dispose()
    this.clouds?.dispose()
    this.clouds = null
    this.shadow?.dispose()
    this.shadow = null
    this.materials.noiseMap.value.dispose()
    this.ocean.releaseBuffers()
    this.lens.releaseBuffers()
  }

  // A restored WebGL context has no pixels in its offscreen render targets.
  // Recreate just the two static passes without touching the ongoing race.
  rebuildSky() {
    const paint = this.materials
    this.clouds?.dispose()
    this.clouds = cloudField(this.renderer,paint.noiseMap.value)
    paint.clouds.value = this.clouds.texture
    this.relight()
  }

  // One depth pass per chart and sun. The previous target is released.
  private relight() {
    // The target owns its depth attachment, so dispose the target once.
    this.shadow?.dispose()
    this.shadow = castShadows(this.renderer,this.stage.stones,this.materials)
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
    const memory = this.renderer.info.memory
    return {
      gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      size: [gl.drawingBufferWidth,gl.drawingBufferHeight], quality: this.quality,
      drawCalls: this.lens.draws, geometries: memory.geometries, textures: memory.textures,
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
    this.stage.rings.update(flight.next,f.time)
    const gates = this.stage.course.gates
    let nearest = gates[Math.min(gates.length-1,flight.next)]
    const last = gates[flight.next-1]
    if (last && Math.hypot(last.x-f.x,last.z-f.z)<Math.hypot(nearest.x-f.x,nearest.z-f.z))
      nearest = last
    this.materials.archPose.value.set(nearest.x,nearest.z,Math.cos(nearest.yaw),Math.sin(nearest.yaw))
    this.materials.archRadius.value = nearest.radius
    this.ship.position.set(f.x,f.y,f.z)
    this.ship.rotation.set(f.pitch,-f.yaw,-f.bank,'YXZ')
    const camera = this.camera
    const a = aim(camera,f,start,end,drift)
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
    this.lens.render(this.renderer,this.scene,camera,f,this.ship,flight)
  }
}

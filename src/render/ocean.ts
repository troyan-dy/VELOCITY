import * as T from 'three'
import { makeSea } from './maps.ts'
import type { Paint } from './maps.ts'

// Concentric rows put most triangles inside the first hundred metres.
// Displacement is anchored in world coordinates, including while banking.
function surface() {
  const geo = new T.PlaneGeometry(1, 1, 264, 156)
  const position = geo.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const a = i % 265 * Math.PI / 132
    const radius = 4 * (Math.pow(485, Math.floor(i / 265) / 156) - 1)
    position.setXYZ(i, radius * Math.cos(a), 0, radius * Math.sin(a))
  }
  return geo
}

export class Ocean {
  private mirror = new T.PerspectiveCamera()
  private vp = new T.Matrix4()
  private target = new T.WebGLRenderTarget(1, 1, {
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    depthBuffer: true,
  })
  private focus = new T.Vector3()
  private hull = new T.Vector4()
  private speed = {value: 0}
  mesh: T.Mesh

  constructor(paint: Paint) {
    const waves = makeSea()
    waves.anisotropy = 4
    this.mesh = new T.Mesh(surface(), new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms: {
        ...paint, waves: {value: waves}, reflection: {value: this.target.texture},
        mirrorVP: {value: this.vp}, hull: {value: this.hull}, speed: this.speed,
      },
      vertexShader: `
        uniform float clock;
        varying vec3 world;
        varying vec2 swell;
        void main() {
          vec2 p = position.xz + cameraPosition.xz;
          vec3 a = vec3(dot(p,vec2(.24,.33)) + 1.31*clock,
                        dot(p,vec2(-.35,.17)) - 1.15*clock,
                        dot(p,vec2(.09,.66)) + 1.63*clock);
          float fade = 1.-smoothstep(58.,190.,length(position.xz));
          float amplitude = dot(sin(a), vec3(.083,.067,.042))*fade;
          swell = (cos(a.x)*vec2(.019,.028) + cos(a.y)*vec2(-.023,.011)
                + cos(a.z)*vec2(.004,.027))*fade;
          world = vec3(p.x,amplitude,p.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
        }
      `,
      fragmentShader: `
        uniform sampler2D reflection, waves, noiseMap;
        uniform mat4 mirrorVP;
        uniform vec3 sunDir;
        uniform vec4 hull;
        uniform float clock, speed;
        varying vec3 world;
        varying vec2 swell;

        vec3 slopes(vec2 p) {
          vec2 t = clock*vec2(.31,-.48);
          vec3 longWave = texture2D(waves, (p+t)*vec2(.024,.031)).rgb-.5;
          mat2 rot = mat2(.862,-.507,.507,.862);
          vec3 shortWave = texture2D(waves, (rot*p-t*.41)*vec2(.071,.081)+longWave.b*.021).rgb-.5;
          vec3 fine = texture2D(waves, (p+t*.37)*vec2(-.145,.193)).rgb-.5;
          vec2 n = longWave.xy * vec2(.147,.189)
             + (shortWave.xy*rot)*vec2(.104,.141) + fine.xy*.061;
          return vec3(n, longWave.b+.47*shortWave.b+.24*fine.b);
        }

        vec3 sampleSea(vec3 dir, vec2 p, float dist, float chop) {
          vec3 wave = slopes(p);
          vec3 n = normalize(vec3(-wave.x-swell.x, 1., -wave.y-swell.y));
          vec3 ray = reflect(dir,n);
          vec3 mirrorRay = vec3(dir.x,-dir.y,dir.z);
          float angle = clamp(-dir.y,0.,1.);
          float grazing = pow(1.-angle, 4.2);
          // Keep the grazing facets inside the reflected hemisphere at the horizon.
          vec3 reflected = mix(mirrorRay,ray, chop);
          reflected.y = max(.001, abs(reflected.y));
          vec4 clip = mirrorVP * vec4(reflected,0.);
          vec2 uv = clamp(clip.xy/clip.w*.5+.5, .001,.999);
          vec3 refl = texture2D(reflection, uv).rgb;
          float sky = smoothstep(.18,.75,refl.r);
          float shadow = mix(.51,1.0,sky);
          float crest = clamp(.43 + wave.z*.58 + n.z*1.25,0.,1.);
          vec3 depth = mix(vec3(.006,.111,.135),vec3(.012,.277,.302),crest);
          depth *= .81+.19*shadow;
          float fresnel = clamp(.041 + grazing*.89 - dot(n.xz,dir.xz)*1.44,.023,.98);
          vec3 surf = mix(depth, refl * vec3(.77,.766,.817),fresnel);
          surf += vec3(.0,.032,.031) * smoothstep(.61,.91,crest) * (1.-angle);

          // Amber lines from the actual reflected spans. Preserve the hot core
          // when a single broken strip is narrower than a screen pixel.
          float gold = smoothstep(.65,.97,refl.r) * smoothstep(.575,.88,refl.g)
                     * smoothstep(.078,.276,refl.r-refl.b);
          surf += vec3(.975,.481,.106) * gold;
          surf += vec3(.316,.100,.003) * smoothstep(.62,.95,refl.r) * max(0.,refl.r-refl.g);
          // A path of glints from individual facets, broadening towards the eye.
          vec3 halfV = normalize(sunDir - dir);
          float spark = max(0.,dot(n,halfV));
          float glint = pow(spark, 560.)*1.45 + pow(spark, 154.)*.48;
          float haze = pow(max(dot(mirrorRay, sunDir),0.),65.);
          float visibility = smoothstep(.31,.73,refl.r);
          surf += vec3(1.,.51,.185)*(glint + haze*.142) * visibility;
          surf += vec3(.97,.65,.31) * pow(spark,1370.) * 2. * visibility;
          surf += vec3(.094,.034,.002) * pow(max(dot(mirrorRay,sunDir),0.),11.)*sky;
          float farFog = smoothstep(76.,740.,dist);
          surf = mix(surf,vec3(.898,.531,.512),farFog*.91);
          return surf;
        }

        void main() {
          vec3 d = world - cameraPosition;
          float dist = length(d);
          vec3 dir = d / dist;
          float chop = .91 * (1. - smoothstep(48.,420.,dist));
          vec3 col = sampleSea(dir,world.xz,dist,chop);
          // Short shutter along the direction of travel, limited to nearby water.
          float shutter = (1.-smoothstep(5.,17.,dist))*speed*.0048;
          if(shutter > .01) {
            vec2 shift = hull.zw*shutter;
            col = .40*col + .30*sampleSea(dir,world.xz-shift*.49,dist,chop)
                          + .30*sampleSea(dir,world.xz+shift*.51,dist,chop);
          }
          vec2 local = (world.xz-hull.xy) * mat2(-hull.w,hull.z,-hull.z,-hull.w);
          float occlusion = exp(-.28*local.x*local.x-.076*local.y*local.y);
          col *= 1.-.72*occlusion;
          float trace = exp(-3.9*pow(abs(abs(local.x)-1.04),2.)) * smoothstep(.6,2.7,local.y)
                      * (1.-smoothstep(2.4,8.,local.y));
          col += vec3(.0,.193,.256)*trace;
          gl_FragColor = vec4(col,1.);
        }
      `,
    }))
    this.mesh.frustumCulled = false
  }

  resize(width: number, height: number, scale: number) {
    this.target.setSize(Math.ceil(width * scale), Math.ceil(height * scale))
  }

  reflect(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera,
          ship: T.Object3D, yaw: number, speed: number) {
    const m = this.mirror
    m.aspect = camera.aspect
    m.fov = camera.fov + 9
    m.near = camera.near
    m.far = camera.far
    m.updateProjectionMatrix()
    m.position.copy(camera.position)
    m.position.y *= -1
    camera.getWorldDirection(this.focus)
    this.focus.y *= -1
    m.lookAt(this.focus.add(m.position))
    m.updateMatrixWorld()
    this.vp.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse)
    this.hull.set(ship.position.x, ship.position.z, Math.sin(yaw), -Math.cos(yaw))
    this.speed.value = speed
    renderer.setRenderTarget(this.target)
    renderer.render(scene, m)
    renderer.setRenderTarget(null)
  }
}

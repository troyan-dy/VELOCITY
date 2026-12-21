import * as T from 'three'
import { makeSea } from './maps.ts'
import type { Paint } from './maps.ts'
import { palette } from './atmosphere.ts'
import { inSunlight } from './sunlight.ts'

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
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
    magFilter: T.LinearFilter,
    depthBuffer: true,
  })
  private focus = new T.Vector3()
  private hull = new T.Vector4()
  mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>

  constructor(paint: Paint) {
    const waves = makeSea()
    waves.anisotropy = 4
    this.mesh = new T.Mesh(surface(), new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms: {
        ...paint, waves: {value: waves}, reflection: {value: this.target.texture},
        mirrorVP: {value: this.vp}, hull: {value: this.hull},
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
        ${inSunlight}
        ${palette}
        uniform sampler2D reflection, waves, noiseMap;
        uniform mat4 mirrorVP;
        uniform vec3 sunDir;
        uniform vec4 hull;
        uniform vec4 archPose;
        uniform float archRadius;
        uniform vec4 nozzles[2];
        uniform float clock;
        varying vec3 world;
        varying vec2 swell;

        vec3 slopes(vec2 p) {
          vec2 t = clock*vec2(.31,-.48);
          vec3 longWave = texture2D(waves, (p+t)*vec2(.015,.0184),.62).rgb-.5;
          mat2 rot = mat2(.862,-.507,.507,.862);
          vec3 shortWave = texture2D(waves, (rot*p-t*.41)*vec2(.043,.051)+longWave.b*.018,.58).rgb-.5;
          vec3 fine = texture2D(waves, (p+t*.37)*vec2(-.11,.152),.23).rgb-.5;
          vec2 n = longWave.xy * vec2(.113,.148)
             + (shortWave.xy*rot)*vec2(.085,.112) + fine.xy*.046;
          return vec3(n, longWave.b+.62*shortWave.b+.32*fine.b);
        }

        float exhaust(vec3 reflected, vec4 engine) {
          vec3 l = engine.xyz-world;
          l.xz -= hull.zw*.66;
          float r2 = dot(l,l);
          float specular = pow(clamp(dot(normalize(l),reflected),0.,1.),74.);
          float glow = (specular*.57+.38)/(1.+r2*1.1);
          return engine.w*glow;
        }

        vec3 sampleSea(vec3 dir, vec2 p, float dist, float chop, float exposure) {
          vec3 wave = slopes(p);
          vec3 n = normalize(vec3(-wave.x-swell.x, 1., -wave.y-swell.y));
          vec3 ray = reflect(dir,n);
          vec3 mirrorRay = vec3(dir.x,-dir.y,dir.z);
          float angle = clamp(-dir.y,0.,1.);
          float nearWater = 1.-smoothstep(8.,30.,dist);
          float grazing = pow(1.-angle, 4.55);
          // Keep the grazing facets inside the reflected hemisphere at the horizon.
          vec3 reflected = mix(mirrorRay,ray, chop);
          reflected.y = max(.001, abs(reflected.y));
          vec4 clip = mirrorVP * vec4(reflected,0.);
          vec2 uv = clamp(clip.xy/clip.w*.5+.5, .001,.999);
          // Filter very steep reflections by their footprint. Capping the
          // mip level keeps the light around a narrow ring from vanishing.
          vec2 footprint = fwidth(uv)*vec2(textureSize(reflection,0));
          float lod = clamp(.51*log2(1.+max(footprint.x,footprint.y)),.52,2.38);
          vec3 refl = textureLod(reflection,uv,lod).rgb;
          // SKY_KEY weights the reflected channels that identify open sky.
          float sky = smoothstep(.18,.75,dot(refl,SKY_KEY));
          float crest = clamp(.44 + wave.z*.85 + n.z*1.95,0.,1.);
          vec3 depth = mix(WATER_DEEP,WATER_CREST,crest);
          depth *= .94+.06*sky;
          float fresnel = clamp(.011 + grazing*.878 + dot(n.xz,dir.xz)*.48,.013,.98);
          vec3 surf = mix(depth, refl * REFL_TINT,fresnel);
          surf += vec3(.0,.086,.093)*SEA_LIFT * smoothstep(.63,.96,crest) * (1.-angle);
          surf += vec3(.0,.064,.067)*SEA_LIFT*(1.-sky)*(1.-angle);

          // Amber lines from the actual reflected spans. Preserve the hot core
          // when a single broken strip is narrower than a screen pixel.
          float gold = smoothstep(.65,.968,refl.r) * smoothstep(.576,.86,refl.g)
                     * smoothstep(.087,.3,refl.r-refl.b-mood.y);
          surf += vec3(1.29,.403,.063)*gold;
          surf += vec3(.271,.105,.032) * smoothstep(.62,.945,refl.r) * max(0.,refl.r-refl.g) * (.2+grazing);
          // A path of glints from individual facets, broadening towards the eye.
          vec3 halfV = normalize(sunDir - dir);
          float spark = max(0.,dot(n,halfV));
          float glint = pow(spark, 880.)*1.48 + pow(spark, 173.)*.36;
          float haze = pow(max(dot(mirrorRay, sunDir),0.),65.);
          float visibility = smoothstep(.31,.73,dot(refl,SKY_KEY))*(.046+.954*exposure);
          surf += SPARKLE*(glint + haze*.166) * visibility;
          surf += SPARKLE_CORE * pow(spark,1920.) * 1.77 * visibility;
          surf += vec3(.073,.021,.012)*GLOW * pow(max(dot(mirrorRay,sunDir),0.),15.)*sky;
          // Short capillaries run across the swell. Their glints catch the
          // sun on tiny intermittent facets, even forward of the long path.
          mat2 shear = mat2(.871,.491,-.491,.871);
          vec2 rippleUV = (shear*(p+clock*vec2(.381,.214)))*vec2(.178,.26);
          vec4 surface = texture2D(noiseMap,rippleUV+wave.xy*.192);
          vec4 capillary = texture2D(waves,rippleUV*.81+wave.z*.041);
          float fleck = .31*surface.g+.34*capillary.r+.29*capillary.g+.16*surface.a;
          float tip = smoothstep(.612,.897,fleck+.61*n.z);
          float lit = pow(max(dot(normalize(dir.xz),normalize(sunDir.xz)),.0),96.);
          float trail = smoothstep(.536,.842, fleck-.875*n.z)*lit;
          surf += vec3(.0,.14,.15)*SEA_LIFT*tip*nearWater;
          surf += TRAIL*trail*nearWater*(.335+visibility)*exposure;
          surf += vec3(.143,.032,.012)*GLOW*haze*smoothstep(.71,.91,surface.r+fleck*.31);
          surf *= mix(SEA_SHADE,vec3(1.),mix(exposure,1.,gold));
          float glancing = smoothstep(14.,74.,dist)*(1.-gold);
          surf = mix(surf,SEA_GLANCE,glancing*.39);
          float farFog = smoothstep(76.,740.,dist);
          surf = mix(surf,SEA_FOG,farFog*.91);
          if (dist<17.) {
            float light = exhaust(ray,nozzles[0])+exhaust(ray,nozzles[1]);
            surf += vec3(.002,.49,.695)*light*(1.-smoothstep(11.,17.,dist));
          }
          return surf;
        }

        void main() {
          vec3 d = world - cameraPosition;
          float dist = length(d);
          vec3 dir = d / dist;
          float chop = .84 * (1. - smoothstep(34.,235.,dist));
          float exposure = mix(exposureAt(world),1.,smoothstep(68.,226.,dist));
          vec3 col = sampleSea(dir,world.xz,dist,chop,exposure);
          vec2 local = (world.xz-hull.xy) * mat2(-hull.w,hull.z,-hull.z,-hull.w);
          float occlusion = exp(-.28*local.x*local.x-.076*local.y*local.y);
          float keel = exp(-.692*local.x*local.x)*smoothstep(2.5,5.1,local.y);
          col *= 1.-.72*occlusion-.216*keel;
          // A narrow patch of illuminated foam under each foot of the arch.
          vec2 gate = world.xz-archPose.xy;
          vec2 foot = gate-sign(dot(gate,archPose.zw))*archPose.zw*archRadius;
          float heat = exp(-.272*dot(foot,foot));
          float approach = 1.-smoothstep(57.,83.,distance(archPose.xy,hull.xy));
          col += vec3(1.,.36,.017)*heat*approach*(.28+abs(swell.x)*8.);
          gl_FragColor = vec4(col,0.);
        }
      `,
    }))
    this.mesh.frustumCulled = false
  }

  releaseBuffers() {
    this.mesh.material.uniforms.waves.value.dispose()
    this.target.dispose()
  }

  resize(width: number, height: number, scale: number) {
    this.target.setSize(Math.ceil(width * scale), Math.ceil(height * scale))
  }

  reflect(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera,
          ship: T.Object3D, yaw: number) {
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
    renderer.setRenderTarget(this.target)
    renderer.render(scene, m)
    renderer.setRenderTarget(null)
  }
}

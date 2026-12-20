import * as T from 'three'
import { clamp } from '../course.ts'
import type { AirframeState } from '../skimmer.ts'
import type { Paint } from './maps.ts'
import { machineNozzle, mount, nozzleMaterial } from './nozzle.ts'
import type { EnginePaint } from './nozzle.ts'

// Intersect the eye ray with the exhaust volume in engine space. A hot core
// and several broader turbulent layers expand and cool at different rates.
// The bounding mesh contributes no light of its own.
function plume(u: EnginePaint) {
  const box = new T.BoxGeometry(1.92,1.52,5.84)
  box.translate(0,0,2.84)
  const mat = new T.ShaderMaterial({
    uniforms:{...u},
    transparent:true, depthWrite:false,
    blending:T.CustomBlending, blendSrc:T.OneFactor, blendDst:T.OneMinusSrcAlphaFactor,
    vertexShader: `
      varying vec3 entry, eye;
      void main() {
        entry = position;
        eye = (inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D noiseMap;
      uniform float clock, power, spool, drift, flank, boost;
      varying vec3 entry, eye;

      void main() {
        vec3 ray = normalize(entry-eye);
        vec3 bound = mix(vec3(-.96,-.76,-.08),vec3(.96,.76,5.76),step(vec3(0.),ray));
        vec3 exits = (bound-entry)/(ray+vec3(.0000001));
        float thickness = max(0.,min(exits.x,min(exits.y,exits.z)));
        float ds = thickness/28.;
        vec3 p = entry+ray*(.5*ds);
        float thrust = pow(clamp((power-.045)*1.035,.0,1.05),.75);
        float hot = .085+thrust;
        float expansion = .84+.21*thrust;
        float decay = 1./(.067+1.14*thrust+.116*boost);
        float speed = clock*1.77 + flank*.41;
        vec3 accum = vec3(0.);

        for(int i=0;i<28;++i) {
          float z = max(.0,p.z+.052);
          vec2 offset = p.xy;
          offset.x -= (flank*.015+drift*.116)*(p.z+.235);
          offset.y += .013*z-.007*z*z;
          vec2 st = offset*vec2(1.36,1.19)+vec2(flank*.317-speed*.067,z*.18-speed*.384);
          vec4 n = textureLod(noiseMap,st,.83);
          vec2 distortion = (n.ra-.5)*(.022+.026*z);
          offset += distortion;
          float d2 = dot(offset,offset);
          float diamonds = cos(z*(10.3-boost*2.3)+n.r*.83)*exp(-z*.73);
          float width = (.13+.015*z)*expansion*(1.-.199*diamonds);
          float crossSection = d2/(width*width);
          float axial = z*decay;
          float density = exp(-axial)*hot;
          float center = exp(-crossSection*3.9)*density*(.82+.175*diamonds+.32*n.g);
          float gas = exp(-crossSection*.91-axial*.78)*(.76+.51*n.r)*hot;
          float turbulence = max(.0,n.a*.57+n.g*.63-.12);
          float thread = exp(-abs(crossSection-1.42)*2.12-axial*.61)*turbulence*hot;
          float fiber = max(0.,.436+.564*cos((offset.x+.032*n.a)*133.+n.r*1.65+flank));
          float ion = fiber*exp(-crossSection*.68-axial*.22)*hot*smoothstep(.55,1.66,z);
          float mist = exp(-d2/(.051+.024*z)-axial*.374)*hot*min(1.,thrust*1.58)*turbulence;
          float tail = (1.-smoothstep(3.47,5.68,z))*smoothstep(-.074,.039,p.z);
          accum += vec3(center,gas+.58*thread+.44*ion,mist)*tail;
          p += ray*ds;
        }

        accum *= ds;
        float scale = 1.03-.17*boost+.036*spool;
        vec3 color = vec3(6.82,7.45,7.79)*accum.x
          + vec3(.019,1.59,2.41)*accum.y + vec3(.007,.495,.738)*accum.z;
        float alpha = min(.865,accum.x*4.+accum.y*1.17+accum.z*.111);
        // Keep the low-energy outer jet translucent even over the solar path.
        gl_FragColor = vec4(color*scale,alpha);
      }
    `,
  })
  const volume = new T.Mesh(box,mat)
  volume.renderOrder = 7
  return volume
}

export class Propulsion {
  metal = new T.Group()
  fire = new T.Group()
  private settings: EnginePaint[] = []
  private origin = new T.Vector3()

  constructor(paint: Paint) {
    const geometry = machineNozzle()
    for(const flank of [-1,1]) {
      const uniforms: EnginePaint = {
        ...paint, power:{value:0}, spool:{value:0}, boost:{value:0},
        drift:{value:0}, flank:{value:flank}, rotationPhase:{value:0},
      }
      this.settings.push(uniforms)
      const casing = new T.Mesh(geometry,nozzleMaterial(uniforms))
      const jet = plume(uniforms)
      casing.position.set(flank*mount.x,mount.y,mount.z)
      jet.position.copy(casing.position)
      this.metal.add(casing)
      this.fire.add(jet)
    }
  }

  update(f: AirframeState) {
    for (const [i,u] of this.settings.entries()) {
      u.power.value = u.flank.value<0 ? f.left : f.right
      u.spool.value = f.rpm
      u.rotationPhase.value = f.rotorPhase
      u.boost.value = f.boost
      u.drift.value = clamp(f.slip*4,-1,1)
      const {x,y,z} = this.metal.children[i].getWorldPosition(this.origin)
      u.nozzles.value[i].set(x,y,z,u.power.value)
    }
  }
}

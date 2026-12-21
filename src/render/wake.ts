import * as T from 'three'
import { clamp, mix, random } from '../course.ts'
import type { AirframeState, Pose } from '../skimmer.ts'
import type { Paint } from './maps.ts'
import { lit } from './enamel.ts'
import { palette } from './atmosphere.ts'

// Project travel onto the hull's right axis. The leading side throws a
// heavier sheet of spray. History already accounts for the turning arc.
export const carryLimit = 1.2
export const carryRate = .42
export function sideslipCarry(slip: number, speed: number, bank: number, boost: number, brake: number) {
  const across = -Math.sin(slip)*speed
  const push = across*(1+.35*brake+.25*boost)*(1+.5*Math.min(1, 2*Math.abs(bank)))
  return carryLimit*push/(Math.abs(push)+9)
}
// Drag spends the carry as the water ages; the wingtip sources stay put.
export const sway = (carry: number, age: number) => carry*(1-Math.exp(-carryRate*age))
const swayGlsl = `
  uniform float carry;
  float sway(float age) { return carry*(1.-exp(-${carryRate}*age)); }
`

function spray(paint: Paint) {
  const geo = new T.BufferGeometry(), rng = random(734)
  const count = 16384
  const position = new Float32Array(count*3), seed = new Float32Array(count*4)
  for (let i=0; i<count; i++) {
    // Smooth bell distribution concentrates foam in the slipstream with
    // individual particles escaping on either side.
    position[i*3] = rng()
    position[i*3+1] = rng()+rng()+rng()-1.5
    position[i*3+2] = rng()+rng()+rng()-1.5
    seed.set([i%2 ? 1 : -1,rng(),rng(),rng()],i*4)
  }
  geo.setAttribute('position',new T.BufferAttribute(position,3))
  geo.setAttribute('seed',new T.BufferAttribute(seed,4))
  const uniforms = {
    ...paint,
    trail: {value: Array.from({length: 17},() => new T.Vector4())},
    travel: {value:0}, flow: {value:0}, bank:{value:0}, thrust:{value:0},
    pixels:{value:720}, carry:{value:0},
  }
  const mat = new T.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms,
    vertexShader: `
      ${palette}
      ${swayGlsl}
      uniform vec4 trail[17];
      uniform float travel, flow, thrust, pixels, bank;
      attribute vec4 seed;
      varying vec4 mist;
      varying float skew;
      void main() {
        float side = seed.x;
        float t = fract(position.x + travel*.125);
        float age = t*8.;
        float ix = t*16.;
        int i = int(ix);
        vec4 row = mix(trail[i],trail[i+1],fract(ix));
        float wash = smoothstep(.39,1.,seed.y);
        float clump = .5+.5*sin(age*6.37+side*2.+travel*.66);
        float spread = (.092+.059*age)*position.y;
        float throwOut = (1.26+.437*age + spread*1.93+.14*thrust) * side;
        float lift = .213 + (.095+.092*age) * (position.z*1.66+.64);
        lift += .055*clump + .29*pow(seed.w,6.)*smoothstep(.08,.26,t);
        // The leading sheet of a slide stands taller and denser.
        float lead = side*carry;
        lift += .39*max(0.,bank*side) + .16*max(0.,lead)*smoothstep(.0,.2,t);
        float reach = throwOut + sway(age);
        vec3 p = vec3(row.x+reach*row.z, max(.055,lift), row.y+reach*row.w);
        vec4 eye = viewMatrix*vec4(p,1.);
        gl_Position = projectionMatrix*eye;
        float size = (.016 + seed.z*.031 + .317*wash*wash) * (1.+.325*age);
        gl_PointSize = clamp(size*pixels/max(.3,-eye.z),1.,135.);
        float density = (.39+.409*seed.w) * (1.-wash*.861) * (.65+.55*clump);
        density *= smoothstep(.0,.105,t) * (1.-smoothstep(.58,.98,t)) * flow;
        density *= 1.-.57*abs(position.y);
        density *= (1.+.67*bank*side)*(1.+.3*lead);
        mist = vec4(mix(${lit([.767,.657,.683],'MIST_COOL')},${lit([1,.875,.852],'MIST_HOT')},.612+seed.z*.388), density);
        skew = side*(1.+wash);
      }
    `,
    fragmentShader: `
      varying vec4 mist;
      varying float skew;
      void main(){
        vec2 v = gl_PointCoord-.5;
        float side = sign(skew);
        vec2 uv = vec2(dot(v,vec2(.64*side,-.768))*(1.1+abs(skew)),dot(v,vec2(.768*side,.64)));
        float a = max(0.,1.-4.*dot(uv,uv));
        gl_FragColor = vec4(mist.rgb,mist.a*a*a);
      }
    `,
  })
  const points = new T.Points(geo,mat)
  points.frustumCulled = false
  points.renderOrder = 4
  return {points,uniforms,count}
}

// Low, aerated sheets sit below the ballistic droplets. Both read the same
// history of contact points, keeping their curves together in a fast turn.
function froth(foam: ReturnType<typeof spray>, side: number) {
  const mesh = new T.Mesh(new T.PlaneGeometry(1,1,8,16), new T.ShaderMaterial({
    uniforms: {...foam.uniforms, flank:{value:side}},
    side: T.DoubleSide, forceSinglePass: true, transparent:true, depthWrite:false,
    vertexShader: `
      ${swayGlsl}
      uniform vec4 trail[17];
      uniform float flank, thrust, clock;
      varying vec2 coord;
      void main() {
        float age = (1.-uv.y)*8.;
        float across = uv.x*2.-1.;
        vec4 row = trail[int(age*2.+.5)];
        float reach = 1.26+.437*age+.14*thrust+across*(.34+.227*age);
        vec2 p = row.xy+row.zw*(flank*reach+sway(age));
        coord = vec2(across,age);
        float rise = .083*sin(dot(p,vec2(.24,.33))+1.31*clock)
                   + .067*sin(dot(p,vec2(-.35,.17))-1.15*clock)
                   + .042*sin(dot(p,vec2(.09,.66))+1.63*clock);
        gl_Position = projectionMatrix*viewMatrix*vec4(p.x,rise+.048,p.y,1.);
      }
    `,
    fragmentShader: `
      ${palette}
      uniform float travel, flow, flank, carry;
      uniform sampler2D noiseMap;
      varying vec2 coord;
      void main() {
        float age = coord.y;
        vec2 st = vec2(coord.x*.36+flank*.181, (age-travel*.83)*.091);
        vec4 patchiness = texture2D(noiseMap,st);
        vec4 grain = texture2D(noiseMap,st*vec2(2.89,1.42));
        float x = coord.x + (patchiness.r-.5)*.42;
        float width = max(0.,1.-x*x);
        float foam = smoothstep(.16,.86,.63*patchiness.r+.24*grain.r+.13*grain.g);
        float broken = smoothstep(.203,.734,patchiness.g+.14*grain.a);
        float mass = (.18+.54*foam+.204*broken)*width*width*flow*(1.+.25*flank*carry);
        float life = smoothstep(.16,2.4,age)*(1.-smoothstep(4.79,7.92,age));
        vec3 col = mix(${lit([.724,.663,.679],'MIST_COOL')},${lit([1,.836,.801],'MIST_HOT')},.44+.56*foam);
        gl_FragColor = vec4(col,mass*life*.73);
      }
    `,
  }))
  mesh.frustumCulled = false
  mesh.renderOrder = 3
  return mesh
}

export class Wake {
  group = new T.Group()
  private foam: ReturnType<typeof spray>

  constructor(paint: Paint) {
    this.foam = spray(paint)
    this.group.add(froth(this.foam,-1),froth(this.foam,1),this.foam.points)
  }
  update(flight: AirframeState, history: Pose[], pixels: number, quality: number) {
    const {points,uniforms:u,count} = this.foam
    const pose = flight
    const samples: Pose[] = [pose]
    const length = [0]
    for (let i = history.length - 2; i >= 0; --i) {
      const prev = samples[samples.length-1], p = history[i]
      length.push(length[length.length-1] + Math.hypot(p.x-prev.x,p.z-prev.z))
      samples.push(p)
      if (length[length.length-1] >= 8) break
    }
    function sample(distance: number): Pose {
      let i = 0
      while(i+1 < length.length && length[i+1] <= distance) ++i
      const a = samples[i], b = samples[i+1]
      if (!b) return {...a,x:a.x-Math.sin(a.yaw)*(distance-length[i]),z:a.z+Math.cos(a.yaw)*(distance-length[i])}
      const t = (distance-length[i])/(length[i+1]-length[i])
      return {x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z,b.z,t),
        bank:mix(a.bank,b.bank,t),pitch:mix(a.pitch,b.pitch,t),yaw:mix(a.yaw,b.yaw,t),time:mix(a.time,b.time,t)}
    }

    u.flow.value = clamp(flight.speed/76)
    u.thrust.value = flight.boost
    u.travel.value = flight.travel
    u.pixels.value = pixels
    u.bank.value = flight.bank
    u.carry.value = sideslipCarry(flight.slip, flight.speed, flight.bank, flight.boost, flight.brake)
    points.geometry.setDrawRange(0, Math.round(count*quality))
    for (let i = 0; i <= 16; ++i) {
      const p = sample(i*.5), sin = Math.sin(p.yaw), cos = Math.cos(p.yaw)
      u.trail.value[i].set(p.x-1.32*sin,p.z+1.32*cos,cos,sin)
    }
  }
}

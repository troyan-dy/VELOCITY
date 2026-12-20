import * as T from 'three'
import { clamp, mix, random } from '../course.ts'
import type { Flight, Pose } from '../flight.ts'
import type { Paint } from './maps.ts'

const glow = {
  transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true,
  blending: T.AdditiveBlending,
}

function nozzle() {
  const geo = new T.PlaneGeometry(1.72,1.72)
  const mat = new T.ShaderMaterial({
    ...glow,
    vertexShader: `
      varying vec2 coord;
      void main(){
        coord = uv-.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec2 coord;
      void main(){
        float d = length(coord) * 7.24;
        float falloff = exp(-1.37*d*d);
        float iris = 1.-smoothstep(.85,1.,d);
        float halo = exp(-.59*d*d);
        float core = exp(-3.84*d*d);
        vec3 col = vec3(.01,.297,.442)*halo + vec3(.002,.383,.752)*iris;
        col += vec3(.124,.832,1.)*falloff + vec3(1.,.98,1.)*core;
        col += vec3(.004,.34,.49) * exp(-abs(d-.899)*26.);
        gl_FragColor = vec4(col,1.);
      }
    `,
  })
  const group = new T.Group()
  for (const sign of [-1,1]) {
    const disk = new T.Mesh(geo,mat)
    disk.position.set(sign*.824,-.049,3.04)
    disk.renderOrder = 5
    group.add(disk)
  }
  return group
}

function trail(sign: number, paint: Paint, thrust: {value:number}, flow: {value:number}) {
  const g = new T.PlaneGeometry(1,1,1,26)
  const m = new T.ShaderMaterial({
    ...glow, uniforms: {...paint, thrust, flow, sideSign: {value:sign}},
    vertexShader: `
      varying vec2 st;
      void main(){
        st = vec2(uv.x*2.-1.,1.-uv.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform float clock, thrust, flow, sideSign;
      varying vec2 st;
      void main(){
        float y = st.y * 8.;
        float d = abs(st.x);
        float glow = exp(-5.3*d*d);
        float beam = exp(-48.*d*d);
        float hot = exp(-284.*d*d);
        float power = .26+.74*flow;
        float fade = exp(-y*(1.37-flow)*1.35 / (1.+thrust*.89));
        float lines = .5+.5*sin(st.x*41.+sideSign*2.7 + sin(st.x*38.+clock*4.) + st.y*3.);
        vec3 col = vec3(.001,.215,.306)*glow*exp(-y*.42) * (1.-d);
        col += vec3(.022,.734,.893)*(beam*.69 + glow*.33*lines)*fade;
        col += vec3(1.,1.,1.)*hot*pow(fade,2.07);
        col += vec3(.03,.25,.27) * exp(-abs(d-.25)*52.)*fade;
        gl_FragColor = vec4(col*power*(1.+thrust*.72)*(1.-smoothstep(.53,1.,st.y)),1.);
      }
    `,
  })
  const mesh = new T.Mesh(g,m)
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  return mesh
}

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
    pixels:{value:720},
  }
  const mat = new T.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms,
    vertexShader: `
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
        float spread = (.094+.07*age)*position.y;
        float throwOut = (1.16+.493*age + spread*2.+.14*thrust) * side;
        float lift = .115 + (.065+.077*age) * (position.z*1.6+.64);
        lift += .055*clump + .29*pow(seed.w,6.)*smoothstep(.08,.26,t);
        lift += .26*max(0.,bank*side);
        vec3 p = vec3(row.x+throwOut*row.z, max(.055,lift), row.y+throwOut*row.w);
        vec4 eye = viewMatrix*vec4(p,1.);
        gl_Position = projectionMatrix*eye;
        float size = (.014 + seed.z*.031 + .29*wash*wash) * (1.+.31*age);
        gl_PointSize = clamp(size*pixels/max(.3,-eye.z),1.,135.);
        float density = (.46+.45*seed.w) * (1.-wash*.879) * (.66+.52*clump);
        density *= smoothstep(.0,.152,t) * (1.-smoothstep(.58,.98,t)) * flow;
        density *= 1.-.57*abs(position.y);
        mist = vec4(mix(vec3(.645,.653,.685),vec3(1.,.885,.828),.54+seed.z*.46), density);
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
  const mesh = new T.Mesh(new T.PlaneGeometry(1,1,1,16), new T.ShaderMaterial({
    uniforms: {...foam.uniforms, flank:{value:side}},
    side: T.DoubleSide, forceSinglePass: true, transparent:true, depthWrite:false,
    vertexShader: `
      uniform vec4 trail[17];
      uniform float flank, thrust;
      varying vec2 coord;
      void main() {
        float age = (1.-uv.y)*8.;
        float across = uv.x*2.-1.;
        vec4 row = trail[int(age*2.+.5)];
        float offset = 1.16+.493*age+.14*thrust+across*(.32+.196*age);
        vec2 p = row.xy+row.zw*(flank*offset);
        coord = vec2(across,age);
        gl_Position = projectionMatrix*viewMatrix*vec4(p.x,.126,p.y,1.);
      }
    `,
    fragmentShader: `
      uniform float travel, flow, flank;
      uniform sampler2D noiseMap;
      varying vec2 coord;
      void main() {
        float age = coord.y;
        vec2 st = vec2(coord.x*.36+flank*.181, (age-travel*.83)*.091);
        vec4 patchiness = texture2D(noiseMap,st);
        vec4 grain = texture2D(noiseMap,st*vec2(2.89,1.42));
        float x = coord.x + (patchiness.r-.5)*.24;
        float width = max(0.,1.-x*x);
        float foam = smoothstep(.16,.86,.63*patchiness.r+.24*grain.r+.13*grain.g);
        float mass = (.24+.8*foam)*width*width*flow;
        float life = smoothstep(.16,2.4,age)*(1.-smoothstep(4.79,7.92,age));
        vec3 col = mix(vec3(.548,.672,.706),vec3(1.,.81,.764),.32+.68*foam);
        gl_FragColor = vec4(col,mass*life*.83);
      }
    `,
  }))
  mesh.frustumCulled = false
  mesh.renderOrder = 3
  return mesh
}

export class Wake {
  group = new T.Group()
  emitters = nozzle()
  private foam: ReturnType<typeof spray>
  private jets: ReturnType<typeof trail>[]

  constructor(paint: Paint) {
    this.foam = spray(paint)
    const u = this.foam.uniforms
    this.jets = [-1,1].map(s => trail(s,paint,u.thrust,u.flow))
    this.group.add(froth(this.foam,-1),froth(this.foam,1),this.foam.points,...this.jets)
  }
  update(flight: Flight, pixels: number, quality: number) {
    const {points,uniforms:u,count} = this.foam
    const pose = flight.pose, history = flight.history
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
    points.geometry.setDrawRange(0, Math.round(count*quality))
    for (let i = 0; i <= 16; ++i) {
      const p = sample(i*.5), sin = Math.sin(p.yaw), cos = Math.cos(p.yaw)
      u.trail.value[i].set(p.x-1.54*sin,p.z+1.54*cos,cos,sin)
    }
    for (let j = 0; j < this.jets.length; j++) {
      const sign = j*2-1, attr = this.jets[j].geometry.getAttribute('position')
      for (let row = 0; row <= 26; row++) {
        const d = row*8/26, p = sample(d)
        const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw)
        const y = p.y - Math.sin(p.bank)*sign*.824 - .049*Math.cos(p.bank) - 3.045*Math.sin(p.pitch)
        const x = Math.cos(p.bank)*sign*.824 - .049*Math.sin(p.bank)
        const radius = .393 + d*.087
        for(let col=0; col<2; ++col) {
          const side = x + radius * (2*col-1)
          attr.setXYZ(row*2+col, p.x+cos*side-sin*3.045, y, p.z+sin*side+cos*3.045)
        }
      }
      attr.needsUpdate = true
    }
  }
}

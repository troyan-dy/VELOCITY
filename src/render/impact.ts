import * as T from 'three'
import { random } from '../course.ts'
import type { Strike } from '../flight.ts'

// Short velocity-aligned fragments at a measured contact. The light falls
// away as a spark cools, and fragments disappear when they reach the sea.
export class Impact {
  private moment = {value:0}
  private spot = {value:new T.Vector3()}
  private normal = {value:new T.Vector2()}
  private momentum = {value:new T.Vector2()}
  private size = {value:0}
  mesh: T.Mesh

  constructor() {
    const rng = random(9318)
    const count = 156, randoms:number[] = [], indices:number[] = [], uv:number[] = []
    for(let i=0;i<count;++i) {
      const a = rng(), b = rng(), c = rng()
      for(let j=0;j<4;j++) {
        randoms.push(a,b,c)
        uv.push(j%2,Math.floor(j/2))
      }
      const k=i*4
      indices.push(k,k+1,k+2,k+1,k+3,k+2)
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(randoms,3))
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    geo.setIndex(indices)
    const mat = new T.ShaderMaterial({
      uniforms:{
        age:this.moment,spot:this.spot,wall:this.normal,velocity:this.momentum,impulse:this.size,
      },
      transparent:true, depthWrite:false, side:T.DoubleSide, forceSinglePass:true,
      blending:T.AdditiveBlending,
      vertexShader: `
        uniform float age, impulse;
        uniform vec3 spot;
        uniform vec2 wall,velocity;
        varying vec2 st;
        varying float light;
        void main(){
          float t = max(0.,age-position.z*.045);
          float life = .164+position.x*.479;
          float y = (position.y-.342)*18.7;
          vec2 horizontal = wall*(.9+position.x*16.*impulse) +
            velocity*((position.z-.366)*43.) + vec2(-wall.y,wall.x)*(position.y-.5)*8.6;
          vec3 v = vec3(horizontal.x,y,horizontal.y);
          vec3 world = spot + v*(1.-exp(-t*3.1))*.3226 - vec3(0.,t*t*10.,0.);
          vec4 p = viewMatrix*vec4(world,1.);
          vec2 tangent = normalize((viewMatrix*vec4(v,0.)).xy + vec2(.01));
          vec2 perp = vec2(-tangent.y,tangent.x);
          float width = mix(.008,.045,position.z);
          float lengthV = .057+.331*position.x*impulse;
          p.xy += perp*width*(uv.y-.5)+tangent*lengthV*(uv.x-.5);
          gl_Position = projectionMatrix*p;
          st = uv;
          light = step(.0,world.y)*(1.-smoothstep(.0,life,t))*step(position.z*.045,age);
        }
      `,
      fragmentShader: `
        varying vec2 st;
        varying float light;
        void main() {
          float falloff = sin(st.y*3.14159265)*(.41+.48*st.x);
          gl_FragColor = vec4(vec3(1.,.317+light*.436,.137*light),light*falloff);
        }
      `,
    })
    this.mesh = new T.Mesh(geo,mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 8
    this.mesh.visible = false
  }

  update(strike: Strike|null, time: number) {
    this.mesh.visible = !!strike && time-strike.when>=0 && time-strike.when<.68
    if(!this.mesh.visible || !strike) return
    this.moment.value = time-strike.when
    this.spot.value.set(strike.x,strike.y,strike.z)
    this.normal.value.set(strike.nx,strike.nz)
    this.momentum.value.set(strike.vx,strike.vz)
    this.size.value = .52+strike.impulse*.48
  }
}

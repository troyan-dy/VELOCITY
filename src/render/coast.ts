import * as T from 'three'
import { random, slabs as tide } from '../course.ts'
import type { Slab } from '../course.ts'
import { palette } from './atmosphere.ts'
import type { Paint } from './maps.ts'

// Shallow, drifting spray at the real foot of each structure. All billboards
// use the same world vertical, so a banked chase camera cannot tilt the mist.
export function mistGeometry(slabs: Slab[]) {
  const pos:number[] = [], size:number[] = [], st:number[] = [], indices:number[] = []
  const rng = random(21533)
  for(const slab of slabs) {
    if(slab.y>0) continue
    const radius = Math.max(slab.w,slab.d)
    for(let i=0; i<5; ++i) {
      const a = i*1.257+slab.yaw
      const x = slab.x+Math.cos(a)*radius*.562
      const z = slab.z+Math.sin(a)*radius*.562
      const start = pos.length/3, width=radius*(.875+rng())
      const h = Math.min(20,3.8+width*(.103+.183*rng()))
      const seed=rng()
      for (let j=0;j<4;++j) {
        pos.push(x,h*.079,z)
        size.push(width,h,seed)
        st.push(j%2,Math.floor(j/2))
      }
      indices.push(start,start+1,start+2,start+1,start+3,start+2)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(st,2))
  geo.setAttribute('dimensions',new T.Float32BufferAttribute(size,3))
  geo.setIndex(indices)
  return geo
}

export function makeMist(paint: Paint, slabs: Slab[] = tide) {
  const geo = mistGeometry(slabs)
  const mat = new T.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms:paint,
    vertexShader: `
      uniform float clock;
      attribute vec3 dimensions;
      varying vec3 st;
      varying vec3 world;
      varying float strength;
      void main(){
        float phase = clock*.14+dimensions.z*42.;
        vec2 wind = vec2(1.,-.28)*sin(phase)*dimensions.y*.293;
        vec2 axis = normalize(vec2(viewMatrix[0][0],viewMatrix[2][0]));
        world = position + vec3(0.,(uv.y-.378)*dimensions.y,0.);
        world.xz += wind+(uv.x-.5)*dimensions.x*axis;
        st = vec3(uv,dimensions.z);
        float dist = length(cameraPosition-position);
        strength = smoothstep(13.,124.,dist)*(1.-smoothstep(235.,553.,dist));
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
        if(strength==0.) gl_Position=vec4(3.,3.,3.,1.);
      }
    `,
    fragmentShader: `
      ${palette}
      uniform sampler2D noiseMap;
      uniform float clock;
      uniform vec3 sunDir;
      varying vec3 st,world;
      varying float strength;
      void main() {
        vec2 p = (st.xy-vec2(.5,.317))*vec2(2.,1.43);
        vec2 drift = vec2(st.z*4.-clock*.014,st.z-clock*.0037);
        vec4 n = texture2D(noiseMap,st.xy*vec2(.565,.243)+drift);
        vec4 detail = texture2D(noiseMap,st.xy*vec2(1.33,.617)+drift*2.1);
        float cloud = max(0.,.216+.63*n.r+.25*detail.r+.15*n.g-p.y*.31);
        float a = max(0.,1.-dot(p,p));
        float hot = pow(max(.0,dot(normalize(world-cameraPosition),sunDir)),3.);
        vec3 col = mix(MIST_COOL,MIST_HOT,hot);
        float fade = smoothstep(-.16,.22,world.y);
        gl_FragColor = vec4(col,cloud*a*a*strength*fade*.346);
      }
    `,
  })
  const mist = new T.Mesh(geo,mat)
  mist.frustumCulled = false
  mist.renderOrder = 1
  return mist
}

// A narrow band of broken foam follows the actual footprint and moves over
// the same broad waves as the ocean. It is not painted onto the rock.
export function surfGeometry(slabs: Slab[]) {
  const pos:number[] = [], coords:number[] = [], indices:number[] = []
  for(const s of slabs) {
    if(s.y>0) continue
    const c=Math.cos(s.yaw), sin=Math.sin(s.yaw)
    for(let edge=0;edge<4;++edge) {
      const w = edge%2 ? s.d : s.w, depth=edge%2 ? s.w : s.d
      const steps = Math.ceil(w/1.76)
      const sign = edge<2 ? 1 : -1
      for(let i=0;i<=steps;i++) {
        const along = i/steps
        for(let j=0; j<4; ++j) {
          const across = j/3
          const a = (along-.5)*(w+across*4.6)
          const b = sign*(depth*.5-.51+across*3.1)
          const dx=edge%2?b:a,dz=edge%2?a:b
          const k=pos.length/3
          pos.push(s.x+c*dx+sin*dz-s.lean*s.y,0,s.z+c*dz-sin*dx-s.pitch*s.y)
          coords.push(along,across)
          if (j&&i) indices.push(k-5,k-4,k,k-5,k,k-1)
        }
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute(coords,2))
  geometry.setIndex(indices)
  return geometry
}

export function makeSurf(paint: Paint, slabs: Slab[] = tide) {
  const geometry = surfGeometry(slabs)
  const material = new T.ShaderMaterial({
    uniforms:paint, transparent:true, depthWrite:false,
    side:T.DoubleSide, forceSinglePass:true,
    vertexShader: `
      uniform float clock;
      varying vec2 st,site;
      varying float foam;
      void main() {
        site = position.xz;
        st = uv;
        vec3 a = vec3(dot(site,vec2(.24,.33))+1.31*clock,
                      dot(site,vec2(-.35,.17))-1.15*clock,
                      dot(site,vec2(.09,.66))+1.63*clock);
        float rise = dot(sin(a),vec3(.083,.067,.042));
        float dist = length(position-cameraPosition);
        float mask = 1.-smoothstep(34.,139.,dist);
        vec3 p = vec3(site.x,rise*mask+.041,site.y);
        foam = (.49+1.79*rise)*mask;
        gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader: `
      ${palette}
      uniform sampler2D noiseMap;
      uniform float clock;
      varying vec2 st,site;
      varying float foam;
      void main() {
        vec4 n = texture2D(noiseMap,site*.111 + clock*vec2(.026,.034));
        vec4 fine = texture2D(noiseMap,site*.34-clock*.048);
        float clumps = smoothstep(.49,.874, .63*n.r+.36*fine.g+.25*n.g-.59*st.y);
        float lip = exp(-24.*abs(st.y-.123-.154*n.g));
        float fade = smoothstep(.0,.091,min(st.x,1.-st.x))*(1.-smoothstep(.38,1.,st.y));
        gl_FragColor = vec4(FOAM,fade*(.26*lip+.85*clumps)*foam);
      }
    `,
  })
  const surf = new T.Mesh(geometry,material)
  surf.frustumCulled = false
  return surf
}

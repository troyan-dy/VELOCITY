import * as T from 'three'
import { clamp } from '../course.ts'
import type { Cue, Flight } from '../flight.ts'
import type { AirframeState } from '../skimmer.ts'
import { mount } from './nozzle.ts'
import type { Paint } from './maps.ts'

const vertexShader = `
  varying vec2 uv0;
  void main() {
    uv0 = position.xy*.5+.5;
    gl_Position = vec4(position.xy,.0,1.);
  }
`

function screenPass(uniforms:T.ShaderMaterialParameters['uniforms'],fragmentShader:string) {
  return new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,depthTest:false,depthWrite:false})
}

const extract = `
  uniform sampler2D frameMap;
  varying vec2 uv0;
  vec3 radiance(vec2 uv) {
    vec3 c = texture2D(frameMap,uv).rgb;
    float white = smoothstep(.696,.95,min(c.g,max(c.r,c.b)));
    float orange = smoothstep(.92,.99,c.r)*smoothstep(.54,.89,c.g)*.42;
    return c*c*max(white,orange);
  }
  void main() {
    vec2 h = .825/vec2(textureSize(frameMap,0));
    vec3 l = radiance(uv0+h) + radiance(uv0-h);
    l += radiance(uv0+vec2(h.x,-h.y))+radiance(uv0+vec2(-h.x,h.y));
    gl_FragColor = vec4(l*.25,1.);
  }
`

const diffuse = `
  uniform sampler2D source;
  uniform vec2 direction;
  varying vec2 uv0;
  void main() {
    vec3 l = texture2D(source,uv0).rgb*.227027;
    vec2 a = 1.384615*direction, b = 3.230769*direction;
    l += (texture2D(source,uv0+a).rgb+texture2D(source,uv0-a).rgb)*.316216;
    l += (texture2D(source,uv0+b).rgb+texture2D(source,uv0-b).rgb)*.07027;
    gl_FragColor=vec4(l,1.);
  }
`

const present = `
  uniform sampler2D frameMap, glow, noiseMap;
  uniform float shutter, clock, aspect, flashFlat;
  uniform vec4 port, starboard, flash;
  uniform vec2 power;
  uniform vec2 vanishing;
  uniform vec3 heightRay;
  varying vec2 uv0;

  // Only the hot boundary of the plume refracts the scene. The metal rim,
  // white core and controls are outside this mask.
  vec2 shimmer(vec4 line, float load) {
    vec2 scale = vec2(aspect,1.);
    vec2 start = (uv0-line.xy)*scale;
    vec2 axis = (line.zw-line.xy)*scale;
    float along = dot(start,axis)/max(.0001,dot(axis,axis));
    if(along<.051 || along>1.38 || load<.28) return vec2(0.);
    float side = dot(start,normalize(vec2(-axis.y,axis.x)));
    float r = abs(side)/(.036+.048*along);
    if(r>1.44) return vec2(0.);
    float window = smoothstep(.058,.383,along)*(1.-smoothstep(.691,1.36,along));
    float weight = smoothstep(.13,.46,r)*(1.-smoothstep(.76,1.4,r));
    vec2 scroll = vec2(side*3.71+line.x,along*.438-clock*.69);
    vec2 swirl = textureLod(noiseMap,scroll,1.74).rg-.5;
    return swirl*window*weight*load*.009/scale;
  }

  void main() {
    vec4 center = texture2D(frameMap,uv0);
    vec2 uv = uv0;
    if(center.a<.969 && uv0.y<.56){
      uv += (shimmer(port,power.x)+shimmer(starboard,power.y))*(1.-smoothstep(.6,.969,center.a));
      center = textureLod(frameMap,uv,.0);
    }
    vec3 color = center.rgb;
    // The alpha channel is a coverage mask. The opaque ship and scenery
    // write one, the sea writes zero and the spray lies between the two.
    float downward = max(0.,-dot(heightRay,vec3(2.*uv0-1.,1.)));
    float amount = smoothstep(.082,.377,downward)*(1.-smoothstep(.47,.99,center.a));
    if (shutter>0. && amount>.001) {
      vec2 span = (uv0-vanishing)*min(.119,downward*shutter)*amount;
      float offset = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))))-.5;
      vec3 sum = color*1.41;
      float weights = 1.41;
      for (int i=0;i<8;i++) {
        float p = (float(i)-3.5+offset*.74)*.125;
        vec4 tap = textureLod(frameMap,uv+span*p,0.);
        float weight = (1.-.85*abs(p))*(1.-smoothstep(.42,.987,tap.a));
        sum += weight*tap.rgb;
        weights += weight;
      }
      color = mix(color,sum/weights,amount*.948);
    }
    vec3 halo = textureLod(glow,uv0,.0).rgb;
    vec3 distant = textureLod(glow,uv0,2.1).rgb;
    vec3 energy = halo*.437+distant*.238;
    color += (1.-color)*energy;
    float radial = dot(uv0-.5,uv0-.5);
    float vignette = smoothstep(.12,.536,radial);
    color *= 1.-vignette*vec3(.071,.058,.039);
    float grain = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))))-.5;
    color += .0048*grain;
    // Blend in display space before the separate HUD. The ellipse reaches
    // radius one at all four corners, independent of the window aspect.
    if (flash.a > 0.) {
      float cover = flash.a;
      if (flashFlat < .5) {
        float edge = length(uv0-.5)*sqrt(2.);
        cover *= clamp((edge-.34)/(1.13-.34),0.,1.);
      }
      color = mix(clamp(color,0.,1.),flash.rgb,cover);
    }
    gl_FragColor = vec4(color,1.);
  }
`

type CueState = Pick<Flight, 'phase' | 'time' | 'notice' | 'noticeAt'>

export interface CueFlash {
  r: number
  g: number
  b: number
  alpha: number
  flat: boolean
}

// Display RGB colors matching the original DOM cue flashes.
const cueColors: Record<Exclude<Cue, 'finish'>, readonly [number, number, number]> = {
  gate: [0xff/255, 0xae/255, 0x4e/255],
  center: [0x68/255, 0xea/255, 0xfa/255],
  miss: [0xff/255, 0x72/255, 0x4b/255],
  graze: [0xff/255, 0x72/255, 0x4b/255],
  impact: [0xff/255, 0xb1/255, 0x7c/255],
  return: [0xb5/255, 0xeb/255, 0xf8/255],
}

export function cueFlash(
  state: CueState,
  out: CueFlash = {r: 0, g: 0, b: 0, alpha: 0, flat: false},
): CueFlash {
  out.r = 0
  out.g = 0
  out.b = 0
  out.alpha = 0
  out.flat = false
  if (state.phase !== 'flying' || !state.notice || state.notice === 'finish') return out
  const age = state.time - state.noticeAt
  if (age < 0) return out
  const flat = state.notice === 'impact' || state.notice === 'return'
  if (!flat && state.time >= state.noticeAt + .31) return out
  const warning = state.notice === 'miss' || state.notice === 'graze'
  const alpha = flat
    ? clamp(1.05 - Math.abs(age - .19) * 5.35)
    : clamp(1 - age / .31) * (warning ? .63 : .43)
  if (alpha <= 0) return out
  const color = cueColors[state.notice]
  out.r = color[0]
  out.g = color[1]
  out.b = color[2]
  out.alpha = alpha
  out.flat = flat
  return out
}

// Small bloom passes operate at a third of the screen resolution. The final
// water shutter projects the actual travel vector, including a sideways skid.
export class Lens {
  private frame = new T.WebGLRenderTarget(1,1,{samples:4})
  private horizontal = new T.WebGLRenderTarget(1,1,{depthBuffer:false})
  private vertical = new T.WebGLRenderTarget(1,1,{
    depthBuffer:false,minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true,
  })
  private luminance = new T.WebGLRenderTarget(1,1,{depthBuffer:false})
  private point = new T.Vector4()
  private vanishing = new T.Vector2()
  private heightRay = new T.Vector3()
  private dx = new T.Vector2()
  private dy = new T.Vector2()
  private jetAxis = [new T.Vector4(),new T.Vector4()]
  private eye = new T.Vector3()
  private power = new T.Vector2()
  private aspect = {value:2}
  private shutter = {value:0}
  private flash = new T.Vector4()
  private flashFlat = {value:0}
  private cue: CueFlash = {r:0,g:0,b:0,alpha:0,flat:false}
  private bright = screenPass({frameMap:{value:this.frame.texture}},extract)
  private blurX = screenPass({source:{value:this.luminance.texture},direction:{value:this.dx}},diffuse)
  private blurY = screenPass({source:{value:this.horizontal.texture},direction:{value:this.dy}},diffuse)
  private composite: T.ShaderMaterial
  private screen = new T.OrthographicCamera(-1,1,1,-1,0,1)
  private triangle: T.Mesh<T.BufferGeometry,T.ShaderMaterial>
  draws = 0

  constructor(paint: Paint) {
    this.composite = screenPass({
      frameMap:{value:this.frame.texture},glow:{value:this.vertical.texture},
      vanishing:{value:this.vanishing},heightRay:{value:this.heightRay},shutter:this.shutter,
      port:{value:this.jetAxis[0]}, starboard:{value:this.jetAxis[1]},power:{value:this.power},
      aspect:this.aspect,noiseMap:paint.noiseMap,clock:paint.clock,
      flash:{value:this.flash},flashFlat:this.flashFlat,
    },present)
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
    this.triangle = new T.Mesh(geometry,this.composite)
    this.triangle.frustumCulled = false
  }

  releaseBuffers() {
    this.triangle.geometry.dispose()
    for (const pass of [this.bright, this.blurX, this.blurY, this.composite]) pass.dispose()
    for (const target of [this.frame, this.horizontal, this.vertical, this.luminance]) target.dispose()
  }

  resize(width:number,height:number,quality:number) {
    const w=Math.ceil(width*quality/3), h=Math.ceil(height*quality/3)
    const samples = quality>.74 ? 4 : 0
    if (samples!==this.frame.samples) {
      this.frame.dispose()
      this.frame.samples=samples
    }
    this.frame.setSize(width,height)
    this.horizontal.setSize(w,h)
    this.vertical.setSize(w,h)
    this.luminance.setSize(w,h)
    this.dx.set(1/w,0)
    this.dy.set(0,1/h)
  }

  render(renderer:T.WebGLRenderer,scene:T.Scene,camera:T.PerspectiveCamera,f:AirframeState,ship:T.Object3D,cue:CueState) {
    renderer.setRenderTarget(this.frame)
    renderer.render(scene,camera)
    this.draws = renderer.info.render.calls
    const p = this.point.set(Math.sin(f.course),0,-Math.cos(f.course),0)
    p.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
    this.vanishing.set(.5+.5*p.x/p.w,.5+.5*p.y/p.w)
    const m = camera.matrixWorld.elements, lens = camera.projectionMatrix.elements
    this.heightRay.set(m[1]/lens[0],m[5]/lens[5],-m[9])
    this.shutter.value = f.speed*(.0039+.00146*f.boost)/camera.position.y
    this.power.set(f.left,f.right)
    this.aspect.value=camera.aspect
    const overlay = cueFlash(cue,this.cue)
    this.flash.set(overlay.r,overlay.g,overlay.b,overlay.alpha)
    this.flashFlat.value = overlay.flat ? 1 : 0
    for(let i=0;i<2;++i) {
      const flank = i*2-1, axis=this.jetAxis[i]
      const direction = flank*.015+clamp(f.slip*4,-1,1)*.116
      this.eye.set(flank*mount.x+direction*.235,mount.y,mount.z).applyMatrix4(ship.matrixWorld).project(camera)
      axis.set(this.eye.x*.5+.5,this.eye.y*.5+.5,0,0)
      this.eye.set(flank*mount.x+direction*4.235,mount.y,mount.z+4).applyMatrix4(ship.matrixWorld).project(camera)
      axis.z=this.eye.x*.5+.5
      axis.w=this.eye.y*.5+.5
    }

    const pass = (target: T.WebGLRenderTarget|null,mat:T.ShaderMaterial) => {
      this.triangle.material = mat
      renderer.setRenderTarget(target)
      renderer.render(this.triangle,this.screen)
    }
    pass(this.luminance,this.bright)
    pass(this.horizontal,this.blurX)
    pass(this.vertical,this.blurY)
    pass(null,this.composite)
  }
}

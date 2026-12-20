import * as T from 'three'
import type { AirframeState } from '../skimmer.ts'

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
  uniform sampler2D frameMap, glow;
  uniform float shutter;
  uniform vec2 vanishing;
  uniform vec3 heightRay;
  varying vec2 uv0;
  void main() {
    vec4 center = texture2D(frameMap,uv0);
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
        vec4 tap = textureLod(frameMap,uv0+span*p,0.);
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
    gl_FragColor = vec4(color,1.);
  }
`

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
  private shutter = {value:0}
  private bright = screenPass({frameMap:{value:this.frame.texture}},extract)
  private blurX = screenPass({source:{value:this.luminance.texture},direction:{value:this.dx}},diffuse)
  private blurY = screenPass({source:{value:this.horizontal.texture},direction:{value:this.dy}},diffuse)
  private composite = screenPass({
    frameMap:{value:this.frame.texture},glow:{value:this.vertical.texture},
    vanishing:{value:this.vanishing},heightRay:{value:this.heightRay},shutter:this.shutter,
  },present)
  private screen = new T.OrthographicCamera(-1,1,1,-1,0,1)
  private triangle: T.Mesh<T.BufferGeometry,T.ShaderMaterial>
  draws = 0

  constructor() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
    this.triangle = new T.Mesh(geometry,this.composite)
    this.triangle.frustumCulled = false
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

  render(renderer:T.WebGLRenderer,scene:T.Scene,camera:T.PerspectiveCamera,f:AirframeState) {
    renderer.setRenderTarget(this.frame)
    renderer.render(scene,camera)
    this.draws = renderer.info.render.calls
    const p = this.point.set(Math.sin(f.course),0,-Math.cos(f.course),0)
    p.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
    this.vanishing.set(.5+.5*p.x/p.w,.5+.5*p.y/p.w)
    const m = camera.matrixWorld.elements, lens = camera.projectionMatrix.elements
    this.heightRay.set(m[1]/lens[0],m[5]/lens[5],-m[9])
    this.shutter.value = f.speed*(.0039+.00146*f.boost)/camera.position.y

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

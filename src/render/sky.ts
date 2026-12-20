import * as T from 'three'
import type { Paint } from './maps.ts'

// Integrate a stratified noise field once, across a full 360° arc. The
// channels store optical depth, light near the cloud base and high haze.
// Light, the exposed solar disc, drift and terrain stay live in the scene.
export function cloudField(renderer: T.WebGLRenderer, field: T.Texture) {
  const size = Math.min(renderer.capabilities.maxTextureSize, 6144)
  const target = new T.WebGLRenderTarget(size,Math.ceil(size/5.5),{
    depthBuffer:false, generateMipmaps:true,
    wrapS:T.RepeatWrapping, minFilter:T.LinearMipmapLinearFilter,
  })
  const material = new T.ShaderMaterial({
    uniforms: {field:{value:field}},
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = uv;
        gl_Position = vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D field;
      vec4 fbm(vec2 p) { return textureLod(field,p,0.); }
      void main() {
        float a = (coord.x-.5)*6.28318530718;
        float h = max(0.,coord.y*1.14-.045);
        vec2 dir = vec2(sin(a),-cos(a));
        vec2 plane = dir/(.229+h);
        mat2 wind = mat2(.934,-.357,.357,.934);
        vec2 high = wind*plane*vec2(.132,.513);
        vec4 thin = fbm(high+vec2(.431,.73));
        float veil = .69*thin.r+.22*fbm(1.84*high+.02*thin.a).r+.09*thin.g;
        vec2 drift = (fbm(plane*.041+.39).ra-.5)*vec2(.065,.136);
        vec2 uv = (wind*plane)*vec2(.181,.312)+drift;
        float deck = fbm(uv*.535+.454).r;
        float transmittance = 1.;
        float silver = 0.;
        float detail = 0.;
        for(int i=0;i<11;++i){
          float t = float(i)/10.;
          vec2 offset = uv*(.953+.106*t)+vec2(.035,.025)*t;
          vec4 n = fbm(offset);
          vec4 erosion = fbm(2.6*offset + .034*n.ra + .17*t);
          float mass = .61*n.r+.25*deck+.14*erosion.r;
          float d = mass-.473-.042*erosion.g-.143*abs(2.*t-1.);
          float cloud = smoothstep(-.031,.102,d);
          float absorb = (1.-exp(-cloud*.58))*transmittance;
          float light = clamp(1.03 - 1.42*t + .86*(erosion.r-.5),0.,1.);
          silver += light*absorb;
          detail += absorb*(n.g+.5*erosion.g);
          transmittance -= absorb;
        }
        vec2 current = uv*vec2(.74,2.38)+.009*thin.ra;
        float lens = .76*fbm(current).r+.24*fbm(current*3.13).r;
        float skirt = smoothstep(.443,.703,lens);
        gl_FragColor = vec4(1.-transmittance,silver,veil,skirt*.69+detail*.187);
      }
    `,
  })
  const geometry = new T.PlaneGeometry(2,2)
  const quad = new T.Mesh(geometry,material)
  renderer.setRenderTarget(target)
  renderer.render(quad,new T.OrthographicCamera(-1,1,1,-1,0,1))
  renderer.setRenderTarget(null)
  geometry.dispose()
  material.dispose()
  return target.texture
}

export const atmosphere = `
  uniform sampler2D noiseMap, clouds;
  uniform vec3 sunDir;
  uniform float clock;
  float noise(vec2 p) { return textureLod(noiseMap,p,0.).r-.5; }
  // Sample a circle in noise space. Unlike a linear longitude map this
  // has no change of elevation when the pilot looks directly behind.
  float ridge(vec2 d, float id) {
    vec2 shift = vec2(1.78,.336)*id;
    float n = noise(shift+d*.57)*.113;
    n += noise(shift-d*2.81)*.032;
    n += noise(shift+d*9.85)*.012;
    n += noise(shift-d*27.3)*.005;
    return n;
  }

  vec3 atmosphere(vec3 v) {
    vec2 d = normalize(v.xz);
    float h = v.y/max(.36,length(v.xz));
    float azimuth = atan(d.x,-d.y)/6.28318530718;
    vec2 uv = vec2(azimuth+.5-clock*.000046,(h+.045)/1.14);
    vec4 bank = textureLod(clouds,uv,0.);
    float r = length(v-sunDir);
    float hot = exp(-2.87*r*r);

    vec3 clearSky = mix(vec3(1.,.559,.486),vec3(.501,.346,.545),smoothstep(.032,.89,h));
    clearSky = mix(clearSky,vec3(.995,.429,.397),hot*.86);
    clearSky += vec3(.092,.061,.022)*hot*exp(-4.3*r);
    float cirrus = smoothstep(.267,.78,bank.b);
    clearSky = mix(clearSky,vec3(.856,.365,.394),cirrus*(.23+.16*hot));
    clearSky += vec3(.12,.063,.029)*pow(1.-cirrus,3.)*hot;
    vec3 cloudShade = mix(vec3(.423,.272,.418),vec3(.763,.312,.362),hot);
    vec3 color = mix(clearSky,cloudShade,bank.r*.53);
    color += vec3(.348,.177,.063)*bank.g*(.45+.73*hot);
    float streak = smoothstep(.19,.674,bank.a);
    color = mix(color,cloudShade+vec3(.021,.017,.024),streak*.24);
    color += vec3(.128,.057,.003)*bank.a*hot*(1.-streak*.6);
    color += vec3(.19,.102,.016)*exp(-15.9*max(0.,r-.128));

    // Thin strata remain visible over the face of the sun.
    float disk = 1.-smoothstep(.131,.1326,r);
    vec3 sunlight = mix(vec3(1.,.589,.397),vec3(1.,.879,.673),smoothstep(.044,.329,h));
    sunlight += .022*bank.b+.015*bank.a+.109*exp(-abs(r-.1315)*570.);
    sunlight -= vec3(.03,.113,.063)*bank.r+vec3(.048,.092,.032)*streak;
    color = mix(color,sunlight,disk);

    float left = smoothstep(.183,.736,-d.x), right = smoothstep(.405,.906,d.x);
    float rear = smoothstep(.05,.845,d.y);
    float farH = .072+.161*left+.102*right+.098*rear+ridge(d,1.);
    farH += .049*exp(-118.*(d.x-.225)*(d.x-.225));
    float midH = .042+.091*left+.081*right+.074*rear+ridge(d,2.)*.91;
    float nearH = .018+.043*left+.049*right+.032*rear+ridge(d,3.)*.52;
    float warmth = smoothstep(.245,.99,hot);
    vec3 rock = mix(vec3(.509,.344,.438),vec3(.952,.483,.44),warmth);
    vec2 face = d*2.15+h*vec2(-1.41,.671);
    vec4 rockGrain = textureLod(noiseMap,face,.91);
    float terrace = (rockGrain.r-.5)*.045+(rockGrain.g-.5)*.027;
    color = mix(color,rock+.032+terrace,.79*(1.-smoothstep(farH-.0012,farH+.0012,h)));
    color = mix(color,rock-vec3(.059,.033,.004)-terrace,.784*(1.-smoothstep(midH-.001,midH+.001,h)));
    color = mix(color,mix(vec3(.391,.292,.384),vec3(.758,.376,.409),warmth)+terrace,
                .904*(1.-smoothstep(nearH-.001,nearH+.001,h)));
    vec3 mist = mix(vec3(.787,.458,.512),vec3(1.,.593,.487),hot);
    return mix(color,mist,.81*exp(-max(h,0.)*29.));
  }
`

export function makeSky(paint: Paint) {
  const sky = new T.Mesh(new T.SphereGeometry(1950, 60, 32), new T.ShaderMaterial({
    uniforms: paint,
    side: T.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: `
      varying vec3 ray;
      ${atmosphere}
      void main() {
        vec3 color = atmosphere(normalize(ray));
        color += .006 * (fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00583))))-.5);
        gl_FragColor = vec4(color,1.);
      }
    `,
  }))
  sky.frustumCulled = false
  sky.renderOrder = -90
  return sky
}

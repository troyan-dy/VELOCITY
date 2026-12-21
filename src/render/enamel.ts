import * as T from 'three'
import { applyAtmosphere, palette, toneNames } from './atmosphere.ts'
import type { Paint } from './maps.ts'
import { archLight, inSunlight } from './sunlight.ts'

export type RGB = readonly [number, number, number]
export type ToneName = typeof toneNames[number]

// Light constants in the hull, nozzle and spray shaders were tuned under the
// tide sunset. Each term is tied to the palette tone that emits it and moves
// with that tone on the current course, in proportion to its own brightness.
// Partial adaptation and a floor on every channel keep liveries legible.
const luma: RGB = [.2126, .7152, .0722]
const adapt = .68, keep = .12

const tide = {
  tone: {value: toneNames.map(() => new T.Vector3())},
  mood: {value: new T.Vector4()},
  sunDir: {value: new T.Vector3()},
}
applyAtmosphere(tide, 'tide')

export function tideTone(name: ToneName): RGB {
  const {x, y, z} = tide.tone.value[toneNames.indexOf(name)]
  return [x, y, z]
}

const brightness = (c: RGB) => c[0]*luma[0] + c[1]*luma[1] + c[2]*luma[2]
const weight = (base: RGB, ref: RGB) => Math.min(1, adapt*brightness(base)/Math.max(brightness(ref), .01))

// CPU form of the expression emitted by lit(); the identity under tide.
export function retone(base: RGB, now: RGB, ref: RGB): RGB {
  const k = weight(base, ref)
  const at = (i: 0 | 1 | 2) => Math.max(base[i] + (now[i] - ref[i])*k, base[i]*keep)
  return [at(0), at(1), at(2)]
}

const glsl = (x: number) => Number.isInteger(x) ? x.toFixed(1) : String(x)
const vec = (c: readonly number[]) => `vec3(${c.map(glsl).join(',')})`

// GLSL for retone(base, NAME, tide). The weight folds to a literal, so each
// term costs one subtract, multiply-add and max over the live uniform.
export function lit(base: RGB, name: ToneName) {
  const ref = tideTone(name)
  return `max(${vec(base)}+(${name}-${vec(ref)})*${glsl(weight(base, ref))},${vec(base.map(b => b*keep))})`
}

export function hullMaterial(paint: Paint) {
  return new T.ShaderMaterial({
    uniforms:{...paint,braking:{value:0}},side:T.DoubleSide,
    vertexShader: `
      attribute vec4 enamel;
      attribute vec3 finishInfo;
      centroid varying vec3 world,nrm,local,detail;
      varying vec4 coat;
      void main(){
        coat = enamel;
        detail = finishInfo;
        nrm = mat3(modelMatrix)*normal;
        local = position;
        world = (modelMatrix*vec4(position,1.)).xyz;
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
      }
    `,
    fragmentShader: `
      ${inSunlight}
      ${archLight}
      ${palette}
      uniform vec3 sunDir;
      uniform vec4 nozzles[2];
      uniform sampler2D noiseMap;
      uniform float braking;
      centroid varying vec3 world,nrm,local,detail;
      varying vec4 coat;

      vec3 environment(vec3 r) {
        float hot = pow(max(0.,dot(r,sunDir)),6.);
        vec3 dusk = mix(${lit([.44,.263,.338],'SKY_LOW')},${lit([1,.452,.378],'SKY_HOT')},hot);
        vec3 water = ${lit([.036,.16,.194],'WATER_CREST')}+hot*${lit([.39,.149,.063],'SPARKLE')};
        vec3 horizon = mix(water,dusk,smoothstep(-.23,.245,r.y));
        horizon *= 1.-.53*smoothstep(.22,.96,r.y);
        horizon += ${lit([.167,.074,.021],'HAZE_HOT')}*exp(-17.*abs(r.y-.033));
        return horizon;
      }

      // Preserve the hue in bright, grazing reflections instead of clipping
      // the entire top deck to the same white.
      vec3 shoulder(vec3 c) {
        return min(c,.823)+.177*(1.-exp(-max(vec3(0.),c-.823)*5.65));
      }

      void main(){
        int family = int(detail.x+.5);
        vec3 v = normalize(cameraPosition-world);
        vec3 n = normalize(nrm);
        if(dot(n,v)<0.) n=-n;
        vec4 grain = texture2D(noiseMap,local.xz*.468+local.y*.026);
        vec4 anisotropy = texture2D(noiseMap,local.xz*vec2(1.38,.096));
        float textureMix = .56*grain.g+.23*grain.b+.21*anisotropy.g-.5;
        float roughness = clamp(coat.w+.068*textureMix,.061,.9);
        float micro = family==2 ? .017 : .005;
        n = normalize(n+vec3(grain.r-.5,anisotropy.g-.5,grain.g-.5)*micro);
        float incidence = clamp(dot(n,v),.001,1.);
        float fresnel = pow(1.-incidence,4.1);
        vec3 r = reflect(-v,n);
        vec3 reflected = environment(r);
        float cosine = clamp(dot(n,sunDir),0.,1.);
        float sun = clamp(dot(r,sunDir),0.,1.);
        float sky = smoothstep(-.26,.825,n.y);
        float facing = smoothstep(-.247,.737,dot(n,sunDir));
        float ground = 1.-smoothstep(-.87,.19,n.y);
        vec3 ambient = mix(${lit([.319,.319,.366],'AIR_COOL')},${lit([.846,.741,.739],'HAZE')},sky);
        ambient += ${lit([.046,.138,.18],'WATER_CREST')}*ground;
        vec3 bounce = ${lit([.189,.066,.038],'HAZE_HOT')}*(1.-smoothstep(.0,.57,abs(n.y)))*facing;
        float exposure = exposureAt(world);
        vec3 light = ambient*mix(${lit([.864,.917,1.036],'SHADE')},vec3(1.),exposure)
                   + (${lit([.517,.308,.187],'SUN_RIM')}*cosine + bounce)*(.13+.87*exposure);
        float clear = 1.-roughness;
        float sunWide = pow(sun,8.+clear*12.);
        float sunSpot = pow(sun,68.+clear*122.);
        float sunCore = pow(sun,291.+clear*305.);
        vec3 highlight = ${lit([1,.437,.181],'SKY_HOT')}*sunWide*.24 + ${lit([1,.673,.372],'SUN_RIM')}*sunSpot*.78
                       + ${lit([1,.868,.629],'SUN_CORE')}*sunCore*1.76;
        highlight *= .087+.913*exposure;
        vec3 col = coat.rgb*light;
        float reflectance = (.055+.413*fresnel)*clear;
        if(family==1) reflectance *= .92;
        if(family==2) reflectance += .146;
        col += reflected*reflectance;
        col += highlight*clear*(.67+.88*fresnel)*(.254+.746*sky);
        if (family==3) {
          float internal = .41+.59*texture2D(noiseMap,local.xz*.166).a;
          col = vec3(.006,.088,.096)*internal + (.06+.38*fresnel)*reflected*vec3(.46,.79,1.) + .42*highlight;
        }
        if(family==4) col = mix(vec3(.176,.021,.014),vec3(1.63,.213,.053),braking);
        if(family==5) {
          float slit = smoothstep(.27,.44,abs(fract(local.y*39.)-.5));
          col = .64*coat.rgb + reflected*.255+slit*vec3(.184,.164,.121);
        }
        // Self-lit inset lamps keep their colour under a thin clear lens.
        if(family==6) col = coat.rgb*(.9+.2*grain.g) + reflected*.05 + highlight*.3;
        // Occlusion inside the seams and in the two intake shoulders.
        float ridge = abs(local.x);
        float intake = (1.-smoothstep(.041,.33,local.y))*(1.-smoothstep(.0,.28,abs(ridge-.321)));
        float ao = (1.-.32*intake)*(.6+.4*clamp(detail.y,0.,1.))*detail.z;
        col *= ao;
        col += (family==2?.051:.021)*textureMix;
        vec4 nozzle = local.x<0. ? nozzles[0] : nozzles[1];
        vec3 toJet = nozzle.xyz-world;
        float energy = nozzle.w/(1.+8.5*dot(toJet,toJet));
        col += vec3(.006,.161,.228)*energy*(.39+max(0.,dot(n,normalize(toJet))));
        col += gateIrradiance(world,n,r)*(coat.rgb*.69+.38);
        gl_FragColor = vec4(shoulder(col),1.);
      }
    `,
  })
}

import * as T from 'three'
import type { Paint } from './maps.ts'

// Sun direction and ruins are static. A single depth pass covers the whole
// race, so the penumbra stays put when the chase camera swings around.
export function castShadows(renderer: T.WebGLRenderer, stones: T.Group, paint: Paint) {
  const width = Math.min(4096,renderer.capabilities.maxTextureSize)
  const height = Math.round(width*.4375)
  const depth = new T.DepthTexture(width,height,T.UnsignedIntType)
  depth.compareFunction = T.LessEqualCompare
  depth.magFilter = depth.minFilter = T.LinearFilter
  const buffer = new T.WebGLRenderTarget(width,height,{
    depthTexture:depth, format:T.RedFormat, minFilter:T.NearestFilter, magFilter:T.NearestFilter,
  })
  const camera = new T.OrthographicCamera(-1690,1690,770,-770,1,8200)
  const center = new T.Vector3(170,38,-3000)
  camera.position.copy(center).addScaledVector(paint.sunDir.value,4100)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  paint.sunMatrix.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
  const cast = new T.Scene()
  const solid = new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false})
  cast.overrideMaterial = solid
  cast.add(stones)
  renderer.setRenderTarget(buffer)
  renderer.render(cast,camera)
  renderer.setRenderTarget(null)
  cast.remove(stones)
  solid.dispose()
  paint.sunDepth.value = depth
}

export const inSunlight = `
  uniform highp sampler2DShadow sunDepth;
  uniform mat4 sunMatrix;

  float exposureAt(vec3 p) {
    vec3 uvz = (sunMatrix*vec4(p,1.)).xyz*.5+.5;
    if(any(lessThan(uvz.xy,vec2(.002))) || any(greaterThan(uvz.xy,vec2(.998)))) return 1.;
    vec2 dx = vec2(1.377)/vec2(textureSize(sunDepth,0));
    uvz.z-=.00054;
    vec3 x = vec3(dx.x,.0,.0), y = vec3(.0,dx.y,.0);
    float center = texture(sunDepth,uvz);
    float axial = texture(sunDepth,uvz-x)+texture(sunDepth,uvz+x)
                + texture(sunDepth,uvz-y)+texture(sunDepth,uvz+y);
    float corners = texture(sunDepth,uvz-x-y)+texture(sunDepth,uvz+x-y)
                  + texture(sunDepth,uvz-x+y)+texture(sunDepth,uvz+x+y);
    return (center*4.+axial*2.+corners)*.0625;
  }
`

// The closest ring acts as an amber area light over the deck as the ship
// crosses its plane. Orientation is the unit vector across its opening.
export const archLight = `
  uniform vec4 archPose;
  uniform float archRadius;
  vec3 gateIrradiance(vec3 p, vec3 n, vec3 reflected) {
    vec2 delta = p.xz-archPose.xy;
    float depth = dot(delta,vec2(archPose.w,-archPose.z));
    float side = dot(delta,archPose.zw);
    float wave = exp(-.126*abs(depth));
    vec2 towards = normalize(vec2(side, max(p.y,1.3)));
    vec2 xz = archPose.xy+archRadius*towards.x*archPose.zw;
    vec3 source = vec3(xz.x,towards.y*archRadius,xz.y);
    vec3 l = source-p;
    float local = 1./(1.+.054*dot(l,l));
    float reflectedRing = pow(max(0.,dot(normalize(l),reflected)),19.);
    float radial = 1.-smoothstep(archRadius*.69,archRadius*1.72,abs(side));
    return vec3(1.,.478,.126)*(wave*radial*(.042+.163*max(0.,n.y))+
           local*(.19+.23*max(0.,dot(normalize(l),n))+1.13*reflectedRing));
  }
`

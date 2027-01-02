/** Materials: dark rock with snow, old pale stone, ice, and glossy paint. */
import * as THREE from "three";
import { bake } from "@emb/game-sdk/race/bake";
import { patch } from "@emb/game-sdk/race/surface";
import { SUN } from "./light.ts";

/** The picture of the rock from three sides: bumps in `bump`, light and dark in `tone`, height in `hh`. */
const THREE_SIDES = (small: number, big: number) => /* glsl */ `vec3 w=pow(abs(gN),vec3(4.)); w/=w.x+w.y+w.z; vec3 bump=vec3(0.); float tone=0.,hh=0.;
  for(int i=0;i<2;i++){ float k=i==0?${small}:${big},a=i==0?.55:.45; vec4 x=texture2D(rockT,vWp.zy*k),y=texture2D(rockT,vWp.xz*k),z=texture2D(rockT,vWp.xy*k);
    vec2 nx=unp(x),ny=unp(y),nz=unp(z); bump+=a*1.9*(w.x*vec3(0.,nx.y,nx.x)+w.y*vec3(ny.x,0.,ny.y)+w.z*vec3(nz.x,nz.y,0.)); tone+=a*(x.b*w.x+y.b*w.y+z.b*w.z)/.6; hh+=a*(x.a*w.x+y.a*w.y+z.a*w.z); }`;
const ROCK = /* glsl */ `
{ ${THREE_SIDES(0.031, 0.17)}
  float yy=vWp.y+4.*(hh-.5); float b=.5+.25*sin(yy*.39)+.15*sin(yy*1.07+1.); vec3 c=mix(vec3(.040,.060,.085),vec3(.150,.200,.245),smoothstep(.1,.9,b)*.6+.4*hh); c*=mix(.2,1.6,clamp(tone*1.1-.2,0.,1.));
  vec3 n2=normalize(gN+bump); float wet=smoothstep(3.2+1.5*hh,.4,vWp.y); float snow=smoothstep(.50,.74,n2.y+.16*(hh-.5)+.0035*vWp.y)*(1.-wet)*snowy; c=mix(c,vec3(.010,.060,.068),wet*.75); c=mix(c,vec3(.66,.80,.90)*(.78+.25*tone),snow);
  #ifdef HAS_SIDE
    c*=vSide.z;
  #endif
  gN=normalize(mix(n2,gN,snow*.55)); gR=mix(mix(.88,.35,wet),.8,snow); gM=0.; diffuseColor.rgb=c; }`;
const STONE = /* glsl */ `
{ ${THREE_SIDES(0.09, 0.42)}
  vec3 c=vec3(.47,.58,.62)*mix(.35,1.35,clamp(tone*1.05-.15,0.,1.)); float weed=smoothstep(1.9+2.2*hh,.1,vWp.y); c=mix(c,vec3(.018,.115,.11),weed*.85); vec3 n2=normalize(gN+bump*.55);
  float snow=smoothstep(.72,.92,n2.y)*(1.-weed); c=mix(c,vec3(.66,.80,.90),snow*.8); gN=n2; gR=mix(.82,.4,weed); gM=0.; diffuseColor.rgb=c; }`;
const ICE = /* glsl */ `
{ ${THREE_SIDES(0.11, 0.5)} float low=smoothstep(.7,-.1,vWp.y); vec3 c=mix(vec3(.84,.95,1.),vec3(.10,.50,.64),low*.75+.25*(1.-clamp(tone,0.,1.))); gN=normalize(gN+bump*.35); gR=.3; gM=0.; diffuseColor.rgb=c; }`;
/** Old driftwood: long grooves and cracks, laid on by position on the log itself. */
const WOOD = /* glsl */ `
{ float a=atan(vWp.z,vWp.y); float g=texture2D(rockT,vec2(vWp.x*.10,a*.34)).b,f=texture2D(rockT,vec2(vWp.x*.28+.4,a*1.3)).b,k=clamp((g*.6+f*.4)*2.6-.75,0.,1.); vec3 c=mix(vec3(.05,.07,.085),vec3(.50,.58,.61),k); c=mix(c,vec3(.80,.90,.96),smoothstep(.55,.95,gN.y)*smoothstep(.35,.6,g+.1)*.85); gR=.9; gM=0.; diffuseColor.rgb=c; }`;

export type Materials = ReturnType<typeof surfaces>;
export function surfaces(gl: THREE.WebGLRenderer) {
  const t = bake(gl), rockT = { value: t.rock }, rockU = { rockT, snowy: { value: 1 } };
  const cliff = patch(SUN, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, shadowSide: THREE.FrontSide }), rockU, ROCK, { key: "sea-cliff" });
  cliff.defines = { ...cliff.defines, HAS_SIDE: "" };
  return {
    /** Small waves on the water: slopes in red and green, light and dark in blue. */
    ripples: t.sand,
    foam: t.rock,
    cliff,
    rock: patch(SUN, new THREE.MeshStandardMaterial(), rockU, ROCK, { key: "sea-rock" }),
    far: patch(SUN, new THREE.MeshStandardMaterial(), rockU, ROCK, { key: "sea-far", still: true }),
    stone: patch(SUN, new THREE.MeshStandardMaterial(), { rockT }, STONE, { key: "sea-stone" }),
    ice: patch(SUN, new THREE.MeshStandardMaterial(), { rockT }, ICE, { key: "sea-ice" }),
    wood: patch(SUN, new THREE.MeshStandardMaterial(), { rockT }, WOOD, { key: "sea-wood", local: true }),
    gloss: (color: THREE.Color, rough = 0.28, metalness = 0.1) => new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness, clearcoat: 0.8, clearcoatRoughness: 0.22 }),
    plain: (color: THREE.Color, rough = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness }),
  };
}

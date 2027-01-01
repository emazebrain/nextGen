/** Materials: rock and ground laid on by position in the world, and worn metal laid on by position on the car. */
import * as THREE from "three";
import { LENGTH } from "../road.ts";
import type { Surfaces } from "./bake.ts";
import { SUN } from "./light.ts";

type Uniforms = Record<string, { value: unknown }>;
const kind = (v: unknown) => (v instanceof THREE.Texture ? "sampler2D" : v instanceof THREE.Color ? "vec3" : "float");

const PARS = /* glsl */ `
varying vec3 vWp; varying vec3 vWn; varying vec3 vSide; const vec3 sunD=vec3(SUNXYZ); vec3 gN; float gR; float gM;
vec2 unp(vec4 t){ return t.xy*2.-1.; }
`.replace("SUNXYZ", SUN.toArray().map((x) => x.toFixed(4)).join(","));
/** Adds world position and normal, then colour, roughness, metal and bumps from `body`. */
function patch(material: THREE.MeshStandardMaterial, uniforms: Uniforms, body: string, { local = false, still = false, key }: { local?: boolean; still?: boolean; key: string }) {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWp; varying vec3 vWn; varying vec3 vSide;\n#ifdef HAS_SIDE\n attribute vec3 side;\n#endif")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vSide=vec3(0.);
        #ifdef HAS_SIDE
          vSide=side;
        #endif
        vec4 wq=vec4(transformed,1.); vec3 wn=normal;
        #ifdef USE_INSTANCING
          wq=instanceMatrix*wq; wn=mat3(instanceMatrix)*wn;
        #endif
        ${local ? "vWp=position; vWn=normal;" : still ? "vWp=mat3(modelMatrix)*wq.xyz; vWn=mat3(modelMatrix)*wn;" : "vWp=(modelMatrix*wq).xyz; vWn=mat3(modelMatrix)*wn;"}`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\n" + PARS + Object.keys(uniforms).map((u) => `uniform ${kind(uniforms[u]!.value)} ${u};`).join("\n"))
      .replace("#include <map_fragment>", `gN=normalize(vWn); gR=roughness; gM=metalness;\n${body}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor=gR;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor=gM;")
      .replace("#include <normal_fragment_maps>", local ? "" : "normal=normalize((viewMatrix*vec4(gN,0.)).xyz)*(gl_FrontFacing?1.:-1.);");
  };
  return material;
}

const ROCK = /* glsl */ `
{ vec3 w=pow(abs(gN),vec3(4.)); w/=w.x+w.y+w.z; vec3 bump=vec3(0.); float tone=0.,hh=0.;
  for(int i=0;i<2;i++){ float k=i==0?.031:.17,a=i==0?.55:.45; vec4 x=texture2D(rockT,vWp.zy*k),y=texture2D(rockT,vWp.xz*k),z=texture2D(rockT,vWp.xy*k);
    vec2 nx=unp(x),ny=unp(y),nz=unp(z); bump+=a*1.9*(w.x*vec3(0.,nx.y,nx.x)+w.y*vec3(ny.x,0.,ny.y)+w.z*vec3(nz.x,nz.y,0.)); tone+=a*(x.b*w.x+y.b*w.y+z.b*w.z)/.6; hh+=a*(x.a*w.x+y.a*w.y+z.a*w.z); }
  float yy=vWp.y+3.*(hh-.5)+1.5*sin(vWp.x*.021)+1.2*sin(vWp.z*.027); yy+=4.*(texture2D(rockT,vWp.xz*.0035).a-.5); float b=.5+.22*sin(yy*.47)+.15*sin(yy*1.13+1.)*sin(yy*.21)+.07*sin(yy*3.1+.5)+.55*(hh-.5);
  vec3 c=mix(vec3(.30,.085,.032),vec3(.60,.215,.075),smoothstep(.15,.6,b)); c=mix(c,vec3(.74,.40,.19),smoothstep(.68,.95,b)*.75); c*=mix(.16,1.5,clamp(tone*1.1-.2,0.,1.)); float gs=dot(gN,sunD);
  vec3 n2=normalize(gN+bump); float top=smoothstep(.62,.9,n2.y)*step(.01,sandy); c=mix(c,vec3(.72,.37,.155)*(.7+.35*tone),top*.85);
  #ifdef HAS_SIDE
    c*=vSide.z;
  #endif
  n2=normalize(n2-.9*sunD*max(dot(n2,sunD),0.)*smoothstep(.12,-.08,gs)); gN=n2; gR=.93; gM=0.; diffuseColor.rgb=c; }`;
/** Waves along the road that fit a whole number of times in one round, so that the end meets the start. */
const along = (f: number) => ((Math.round((f * LENGTH) / (2 * Math.PI)) * 2 * Math.PI) / LENGTH).toFixed(7);
const GROUND = /* glsl */ `
{ vec2 p=vWp.xz; float u=vSide.x; float s=vSide.y;
  vec4 a=texture2D(sandT,p*.27),a2=texture2D(sandT,mat2(.8,-.6,.6,.8)*p*.071+.3),m=texture2D(mudT,p*.2); float big=clamp(.5+(texture2D(rockT,p*.0063).a-.735)*5.+(texture2D(rockT,p*.021+.4).a-.735)*3.,0.,1.);
  float road=1.-smoothstep(8.,13.,abs(u)+4.*(big-.5)); float hard=smoothstep(.66,.86,big+.08*road+2.5*(m.a-.5));
  float wob=.9*sin(s*${along(0.021)})+.5*sin(s*${along(0.057)}+1.); float tr=0.; for(int i=0;i<4;i++){ float o=(float(i)-1.5)*3.1+wob*(i%2==0?1.:-1.4)+sin(s*${along(0.013)}+float(i)*2.)*1.3; float d=min(abs(u-o-.85),abs(u-o+.85)); tr=max(tr,smoothstep(.34,.12,d)*(.65+.35*sin(s*${along(0.031)}+float(i)))); }
  float lug=.5+.5*sin(s*${along(17)}); tr*=road;
  vec3 sand=vec3(.70,.345,.135)*(.45+.62*a.b/.6)*(.72+.32*a2.b/.6); vec3 mud=vec3(.56,.265,.115)*(.25+.82*m.b/.6);
  vec3 c=mix(sand,mud,hard); c*=1.-.34*tr*(.82+.18*lug); c*=mix(.84,1.1,big);
  vec2 n=mix(unp(a)*1.25+unp(a2)*.5,unp(m)*1.5,hard)*(1.-.5*tr);
  gN=normalize(gN+vec3(n.x,0.,n.y)+vec3(0.,0.,tr*(lug-.5)*.1)); gR=mix(.97,.86,hard); gM=0.; diffuseColor.rgb=c*vSide.z; }`;
const METAL = /* glsl */ `
{ vec3 w=pow(abs(gN),vec3(4.)); w/=w.x+w.y+w.z; vec4 g=texture2D(grimeT,vWp.zy*.42+.13)*w.x+texture2D(grimeT,vWp.xz*.42)*w.y+texture2D(grimeT,vWp.xy*.42+.4)*w.z;
  vec4 f=texture2D(grimeT,vWp.zy*1.7)*w.x+texture2D(grimeT,vWp.xz*1.7)*w.y+texture2D(grimeT,vWp.xy*1.7)*w.z;
  float rust=clamp(smoothstep(.55-wear*.5,1.-wear*.4,g.r*.75+f.r*.35)+f.a*wear*.55,0.,1.); vec3 rc=mix(vec3(.16,.05,.02),vec3(.40,.15,.05),f.b);
  vec3 c=diffuseColor.rgb*(.72+.5*f.b); c=mix(c,vec3(.5),f.g*.25*(1.-rust)); c=mix(c,rc,rust);
  float dust=clamp(smoothstep(1.15,.35,vWp.y)*.75+.45*smoothstep(.5,1.,gN.y)*g.b,0.,1.)*dusty; c=mix(c,vec3(.52,.27,.12),dust*(.55+.45*f.b));
  gR=mix(mix(roughness,.5,f.g*.4),.95,max(rust,dust)); gM=metalness*(1.-max(rust*.9,dust)); diffuseColor.rgb=c; }`;

export interface MetalLook {
  wear?: number;
  rough?: number;
  metalness?: number;
  dusty?: number;
  side?: THREE.Side;
}
export interface Materials {
  rock: THREE.Material;
  /** Rock that travels with the player, so its picture must stay on it. */
  far: THREE.Material;
  cliff: THREE.Material;
  ground: THREE.Material;
  metal: (color: THREE.Color, look?: MetalLook) => THREE.MeshStandardMaterial;
}
export function surfaces(t: Surfaces): Materials {
  const rockU = { rockT: { value: t.rock }, sandy: { value: 1 } };
  const rock = patch(new THREE.MeshStandardMaterial({ roughness: 0.93 }), rockU, ROCK, { key: "rock" });
  const far = patch(new THREE.MeshStandardMaterial({ roughness: 0.93 }), rockU, ROCK, { key: "far", still: true });
  const cliff = patch(new THREE.MeshStandardMaterial({ roughness: 0.93, defines: { HAS_SIDE: "" } }), rockU, ROCK, { key: "cliff" });
  cliff.defines = { ...cliff.defines, HAS_SIDE: "" };
  const ground = patch(new THREE.MeshStandardMaterial({ roughness: 0.95 }), { sandT: { value: t.sand }, mudT: { value: t.mud }, rockT: { value: t.rock } }, GROUND, { key: "ground" });
  ground.defines = { ...ground.defines, HAS_SIDE: "" };
  const metal: Materials["metal"] = (color, { wear = 0.4, rough = 0.42, metalness = 0.5, dusty = 1, side = THREE.FrontSide } = {}) =>
    patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness, side }), { grimeT: { value: t.grime }, wear: { value: wear }, dusty: { value: dusty } }, METAL, { local: true, key: "metal" });
  return { rock, far, cliff, ground, metal };
}

/** Cloth that waves, with torn edges, and lets the sun through. `time` is shared by every flag. */
export function cloth(color: THREE.Color, map: THREE.Texture, time: { value: number }) {
  const m = new THREE.MeshStandardMaterial({ color, map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
  m.onBeforeCompile = (s) => {
    s.uniforms.time = time;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float time;").replace("#include <begin_vertex>", `vec3 transformed=position; float k=uv.x; float ph=(modelMatrix[3].x+modelMatrix[3].z)*.02;
      transformed.z+=k*(.16*sin(k*7.-time*11.+uv.y*1.5+ph)+.07*sin(k*15.-time*17.+uv.y*4.)); transformed.y+=k*(.05*sin(k*6.-time*9.)-.10*k);`);
    s.fragmentShader = s.fragmentShader.replace("#include <emissivemap_fragment>", `{ vec3 L=normalize((viewMatrix*vec4(${SUN.toArray().map((x) => x.toFixed(4)).join(",")},0.)).xyz); float back=max(dot(-normalize(vViewPosition),L),0.); totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.6,.9,.5)*(.10+.9*back*back); }`);
  };
  return m;
}

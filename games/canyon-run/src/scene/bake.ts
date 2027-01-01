/** Surface pictures (rock, sand, cracked ground, rust) drawn by the graphics card at start-up. They repeat without seams. */
import * as THREE from "three";

const NOISE = /* glsl */ `
precision highp float;
varying vec2 vUv;
uvec3 pcg(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v; }
vec3 h3(ivec2 c,int p,int s){ c=ivec2(((c.x%p)+p)%p,((c.y%p)+p)%p); return vec3(pcg(uvec3(c,s+p*7)))/4294967295.; }
float gn(vec2 x,int p,int s){ ivec2 i=ivec2(floor(x)); vec2 f=fract(x),u=f*f*f*(f*(f*6.-15.)+10.); float r[4];
  for(int k=0;k<4;k++){ ivec2 o=ivec2(k&1,k>>1); float a=h3(i+o,p,s).x*6.2831853; r[k]=dot(vec2(cos(a),sin(a)),f-vec2(o)); }
  return mix(mix(r[0],r[1],u.x),mix(r[2],r[3],u.x),u.y)*1.41; }
float fbm(vec2 uv,int p,int oct,int s){ float a=.5,t=0.; for(int i=0;i<oct;i++){ t+=a*gn(uv*float(p),p,s+i); p*=2; a*=.5; } return t; }
float ridge(vec2 uv,int p,int oct,int s){ float a=.5,t=0.; for(int i=0;i<oct;i++){ float n=1.-abs(gn(uv*float(p),p,s+i)); t+=a*n*n; p*=2; a*=.5; } return t; }
/** Distance to the nearest point, to the second nearest, and that cell's number. */
vec3 cells(vec2 x,int p,int s){ ivec2 i=ivec2(floor(x)); vec2 f=fract(x); float a=9.,b=9.,id=0.;
  for(int y=-1;y<2;y++)for(int k=-1;k<2;k++){ vec3 r=h3(i+ivec2(k,y),p,s); float d=length(vec2(k,y)+r.xy-f); if(d<a){b=a;a=d;id=r.z;}else if(d<b)b=d; }
  return vec3(a,b,id); }
`;
const SURFACES = {
  rock: `
float H(vec2 uv){ vec2 w=uv+.03*vec2(fbm(uv,4,3,50),fbm(uv,4,3,60)); vec3 c=cells(w*vec2(5.,4.)*1.,20,3); vec3 a=cells(w*6.,6,5),b=cells(w*15.,15,9);
  float h=.62*ridge(w,3,6,1)+.35*fbm(w,8,5,20)+.16*a.z+.07*b.z; h-=.13*(1.-smoothstep(0.,.07,a.y-a.x)); h-=.07*(1.-smoothstep(0.,.09,b.y-b.x)); return h; }
float tone(vec2 uv,float h){ return .45+.75*h+.25*fbm(uv,5,5,80); }
const float K=.055;`,
  sand: `
float H(vec2 uv){ float w=fbm(uv,3,3,1); float r=sin(6.2831853*(uv.y*15.+uv.x*2.+2.2*w)); r=r*.5+.5; float m=smoothstep(-.25,.3,fbm(uv,2,3,30));
  float h=.05*pow(r,1.5)*m+.22*fbm(uv,4,6,7)+.012*gn(uv*220.,220,3); vec3 c=cells(uv*34.,34,11); float st=step(.86,c.z); h+=st*.10*smoothstep(.36,.05,c.x); vec3 d=cells(uv*90.,90,12); h+=step(.8,d.z)*.035*smoothstep(.4,.1,d.x); return h; }
float tone(vec2 uv,float h){ vec3 c=cells(uv*34.,34,11); float st=step(.86,c.z)*smoothstep(.34,.26,c.x); return .86+.55*h+.16*fbm(uv,6,5,70)-st*.25; }
const float K=.05;`,
  mud: `
float H(vec2 uv){ vec2 w=uv+.02*vec2(fbm(uv,6,3,50),fbm(uv,6,3,60)); vec3 a=cells(w*9.,9,5),b=cells(w*23.,23,9); float h=.25*fbm(uv,5,6,2)+.07*a.z;
  h-=.16*(1.-smoothstep(.0,.07,a.y-a.x)); h-=.05*(1.-smoothstep(0.,.08,b.y-b.x))*step(.45,a.z); h+=.008*gn(uv*200.,200,4); return h; }
float tone(vec2 uv,float h){ vec2 w=uv+.02*vec2(fbm(uv,6,3,50),fbm(uv,6,3,60)); vec3 a=cells(w*9.,9,5); return .8+.5*h+.12*a.z-.35*(1.-smoothstep(0.,.05,a.y-a.x)); }
const float K=.05;`,
};
const PACK = `
void main(){ float e=1./1024.; float h=H(vUv),x=H(vUv+vec2(e,0)),y=H(vUv+vec2(0,e)); vec3 n=normalize(vec3((h-x)*K/e,(h-y)*K/e,1.)); gl_FragColor=vec4(n.xy*.5+.5,clamp(tone(vUv,h)*.6,0.,1.),clamp(h*.5+.5,0.,1.)); }`;
/** Red: rust. Green: scratches. Blue: fine stains. Alpha: chips. */
const GRIME = `
void main(){ float r=smoothstep(-.02,.28,fbm(vUv,3,7,1)+.25*ridge(vUv,7,4,9)-.16); float s=0.; for(int i=0;i<3;i++){ float a=float(i)*1.1+.3; vec2 q=vUv+.01*fbm(vUv,4,2,i); float l=abs(gn(vec2(q.x*(i==1?9.:120.),q.y*(i==1?120.:9.)),360,40+i)); s=max(s,smoothstep(.03,.0,l)*step(.1,fbm(vUv,5,3,90+i))); }
 gl_FragColor=vec4(r,s,.5+fbm(vUv,9,5,33),smoothstep(.16,.2,fbm(vUv,14,5,71))); }`;

export type Surfaces = Record<"rock" | "sand" | "mud" | "grime", THREE.Texture>;
export function bake(gl: THREE.WebGLRenderer): Surfaces {
  const scene = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(new THREE.PlaneGeometry(2, 2));
  scene.add(quad);
  const run = (body: string, size: number) => {
    const rt = new THREE.WebGLRenderTarget(size, size, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, anisotropy: Math.min(8, gl.capabilities.getMaxAnisotropy()) });
    quad.material = new THREE.ShaderMaterial({ vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }", fragmentShader: NOISE + body });
    gl.setRenderTarget(rt);
    gl.render(scene, cam);
    gl.setRenderTarget(null);
    quad.material.dispose();
    return rt.texture;
  };
  return { rock: run(SURFACES.rock + PACK, 1024), sand: run(SURFACES.sand + PACK, 1024), mud: run(SURFACES.mud + PACK, 1024), grime: run(GRIME, 512) };
}

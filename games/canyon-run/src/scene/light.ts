/** The sun, the sky and the dust in the air. One set of numbers, so the haze always agrees with the sky behind it. */
import * as THREE from "three";

export const SUN = new THREE.Vector3(0.62, 0.34, -0.71).normalize();
const v = (a: readonly number[]) => `vec3(${a.map((x) => x.toFixed(4)).join(",")})`;
const AIR = /* glsl */ `
const vec3 SUN=${v(SUN.toArray())};
vec3 haze(vec3 d){ float s=max(dot(d,SUN),0.); vec3 c=mix(${v([0.66, 0.3, 0.13])},${v([0.98, 0.5, 0.2])},pow(s,2.)); return c+${v([1.0, 0.52, 0.2])}*(.5*pow(s,9.)+.5*pow(s,40.)); }
`;
/** Swaps the renderer's own fog for the canyon's, for every material made after this. */
export function installHaze(): void {
  THREE.ShaderChunk.fog_pars_vertex = "#ifdef USE_FOG\n varying vec3 vAir;\n#endif";
  THREE.ShaderChunk.fog_vertex = "#ifdef USE_FOG\n vAir=(inverse(viewMatrix)*mvPosition).xyz;\n#endif";
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n varying vec3 vAir; uniform vec3 fogColor; uniform float fogDensity;\n${AIR}\n#endif`;
  // Thicker near the ground, and brighter toward the sun.
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  vec3 aq=vAir-cameraPosition; float ad=length(aq); vec3 av=aq/max(ad,.001);
  float low=exp(-max(.5*(vAir.y+cameraPosition.y),0.)*.022);
  float af=1.-exp(-pow(ad*fogDensity*(.35+.65*low),1.35));
  gl_FragColor.rgb=mix(gl_FragColor.rgb,haze(av),af*.96);
#endif`;
}
export function makeSky() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { disc: { value: 1 } },
    vertexShader: "varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }",
    fragmentShader: `varying vec3 vD; uniform float disc; ${AIR}
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y); }
float fbm(vec2 p){ float a=.5,t=0.; for(int i=0;i<5;i++){ t+=a*n(p); p=p*2.03+7.; a*=.5; } return t; }
void main(){ vec3 d=normalize(vD); float s=max(dot(d,SUN),0.); vec3 lo=haze(d); vec3 up=mix(${v([0.5, 0.25, 0.14])},${v([0.86, 0.47, 0.22])},pow(s,3.));
 vec3 c=mix(lo,up,smoothstep(0.,.42,d.y)); c=mix(c,${v([0.27, 0.15, 0.11])}+.12*pow(s,2.),smoothstep(.3,1.,d.y));
 vec2 q=d.xz/(max(d.y,0.)+.18); float cl=smoothstep(.5,.85,fbm(q*vec2(1.1,2.6)+3.)); c=mix(c,c*1.25+vec3(.16,.07,.025)*(1.+3.*pow(s,6.)),cl*.55*smoothstep(.03,.25,d.y));
 c+=disc*(vec3(1.,.62,.3)*1.2*pow(s,260.)+vec3(1.,.8,.55)*16.*smoothstep(.99935,.9997,s)); gl_FragColor=vec4(c,1.); }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

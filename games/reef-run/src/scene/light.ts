/** The cold morning sun, the sky and the mist over the sea. One set of numbers for the sky, the mist and the water's mirror. */
import * as THREE from "three";
import { skyMesh } from "@emb/game-sdk/race/haze";

export const SUN = new THREE.Vector3(0.66, 0.4, -0.64).normalize();
export const AIR = /* glsl */ `
const vec3 SUN=vec3(${SUN.toArray().map((x) => x.toFixed(4)).join(",")});
vec3 haze(vec3 d){ float s=max(dot(d,SUN),0.); return mix(vec3(.38,.60,.74),vec3(.66,.85,.95),pow(s,2.))+vec3(.55,.68,.75)*(.28*pow(s,10.)+.35*pow(s,48.)); }
`;
/** The clear sky in any direction, without clouds. */
export const SKY = /* glsl */ `
vec3 clear(vec3 d){ float s=max(dot(d,SUN),0.); vec3 c=mix(haze(d),mix(vec3(.13,.37,.60),vec3(.30,.56,.76),pow(s,3.)),smoothstep(0.,.38,d.y)); return mix(c,vec3(.035,.15,.34)+.08*pow(s,2.),smoothstep(.25,1.,d.y)); }
`;
export const makeSky = () =>
  skyMesh(`${AIR}${SKY}
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y); }
float fbm(vec2 p){ float a=.5,t=0.; for(int i=0;i<5;i++){ t+=a*n(p); p=p*2.03+7.; a*=.5; } return t; }
void main(){ vec3 d=normalize(vD); float s=max(dot(d,SUN),0.); vec3 c=clear(d);
 vec2 q=d.xz/(max(d.y,0.)+.16); float f=fbm(q*vec2(.9,2.1)+5.),cl=smoothstep(.46,.82,f); vec3 lit=mix(vec3(.60,.74,.84),vec3(.95,1.,1.04)*(1.+.9*pow(s,8.)),smoothstep(.5,.85,f+.2*s));
 c=mix(c,lit,cl*.72*smoothstep(.02,.22,d.y));
 c+=disc*(vec3(.75,.9,1.)*.9*pow(s,300.)+vec3(.92,.97,1.)*16.*smoothstep(.99945,.9998,s)); gl_FragColor=vec4(c,1.); }`);

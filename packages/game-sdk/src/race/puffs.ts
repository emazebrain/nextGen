/** Dust or spray: soft puffs that always face the camera, lit by the sun and lost in the haze. They fade where they meet the ground. */
import * as THREE from "three";

/** Colours are in the same numbers as the light. `fall`: metres a second faster every second. */
export interface PuffLook {
  shade: [number, number, number];
  lit: [number, number, number];
  fall: number;
}
interface Puff {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  size: number; grow: number; life: number; full: number; alpha: number;
  floor: number; turn: number; k: number; d: number;
}
const rgb = (c: readonly number[]) => `vec3(${c.map((x) => x.toFixed(4)).join(",")})`;
export type Puffs = ReturnType<typeof makePuffs>;
export function makePuffs(max: number, look: PuffLook) {
  const q = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(), a = new Float32Array(max * 4), b = new Float32Array(max * 4);
  g.index = q.index;
  g.setAttribute("position", q.getAttribute("position"));
  g.setAttribute("uv", q.getAttribute("uv"));
  const A = new THREE.InstancedBufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage), B = new THREE.InstancedBufferAttribute(b, 4).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("place", A);
  g.setAttribute("look", B);
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { lit: { value: 1 } }]),
    vertexShader: `attribute vec4 place,look; varying vec2 vUv; varying float vA,vK,vL; \n#include <fog_pars_vertex>\n void main(){ vUv=uv; vA=look.x; vK=look.z; vL=look.w; float c=cos(look.y),s=sin(look.y); vec2 r=mat2(c,s,-s,c)*position.xy*place.w; vec4 mvPosition=viewMatrix*vec4(place.xyz,1.); mvPosition.xy+=r; vA*=smoothstep(1.2,5.,-mvPosition.z); gl_Position=projectionMatrix*mvPosition; \n#include <fog_vertex>\n }`,
    fragmentShader: `varying vec2 vUv; varying float vA,vK,vL; \n#include <fog_pars_fragment>\n float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); } float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y); }
      void main(){ vec2 q=vUv*2.-1.; float d=dot(q,q); if(d>1.)discard; float t=n(vUv*3.5+vK*40.)*.6+n(vUv*8.+vK*70.)*.4; float al=vA*smoothstep(0.,1.1,vAir.y-vL)*(1.-d)*(1.-d)*smoothstep(.15,.75,t+.35*(1.-d)); vec3 v=normalize(vAir-cameraPosition); float s=pow(max(dot(v,SUN),0.),3.); gl_FragColor=vec4(mix(${rgb(look.shade)},${rgb(look.lit)},s)*(.72+.4*t),al); \n#include <fog_fragment>\n }` });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.userData.air = true;
  mesh.renderOrder = 5;
  const p = Array.from({ length: max }, (): Puff => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, life: 0, full: 1, alpha: 0, floor: 0, turn: 0, k: 0, d: 0 }));
  let next = 0;
  return {
    mesh,
    amount: 1,
    puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, life: number, alpha: number): void {
      Object.assign(p[next]!, { x, y, z, vx, vy, vz, size, grow, life, full: life, alpha, floor: y - 0.25, turn: Math.random() * 6.3, k: Math.random() });
      next = (next + 1) % max;
    },
    update(dt: number, cam: THREE.Vector3): void {
      const live: Puff[] = [];
      for (const o of p) {
        if (o.life <= 0) continue;
        o.life -= dt;
        const drag = Math.exp(-1.6 * dt);
        o.vx *= drag; o.vz *= drag; o.vy = o.vy * drag - look.fall * dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.size += o.grow * dt;
        o.turn += dt * (o.k - 0.5) * 0.7;
        o.d = (o.x - cam.x) ** 2 + (o.z - cam.z) ** 2;
        if (o.life > 0) live.push(o);
      }
      live.sort((x, y) => y.d - x.d);
      live.forEach((o, i) => {
        const k = 1 - o.life / o.full;
        a.set([o.x, o.y, o.z, o.size], i * 4);
        b.set([o.alpha * Math.min(1, k * 9) * (1 - k) ** 1.3, o.turn, o.k, o.floor], i * 4);
      });
      g.instanceCount = live.length;
      A.needsUpdate = B.needsUpdate = true;
    },
  };
}

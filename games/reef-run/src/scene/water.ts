/** The sea: a round sheet that travels with the player, and a mirror picture of everything that stands over it. */
import * as THREE from "three";
import { AIR, SKY } from "./light.ts";
import { SWELL } from "./waves.ts";

const RINGS = 110, SPOKES = 176, FAR = 2600;
function sheet() {
  const p: number[] = [0, 0, 0], ix: number[] = [];
  for (let r = 1; r <= RINGS; r++) {
    // Fine near the player, coarse toward the skyline.
    const k = r / RINGS, d = 110 * k + (FAR - 110) * k ** 7;
    for (let i = 0; i < SPOKES; i++) {
      const a = (i / SPOKES) * Math.PI * 2, at = 1 + (r - 1) * SPOKES + i, next = 1 + (r - 1) * SPOKES + ((i + 1) % SPOKES);
      p.push(Math.cos(a) * d, 0, Math.sin(a) * d);
      if (r === 1) ix.push(0, next, at);
      else ix.push(at - SPOKES, next - SPOKES, at, at, next - SPOKES, next);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(ix);
  return g;
}
export function makeWater(ripples: THREE.Texture, time: { value: number }) {
  const mirror = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0 }), toMirror = new THREE.Matrix4(), seen = new THREE.PerspectiveCamera();
  const u = { time, ripples: { value: ripples }, mirrorT: { value: mirror.texture }, toMirror: { value: toMirror }, mirrored: { value: 1 } };
  const m = new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: `uniform float time; uniform mat4 toMirror; varying vec3 vP; varying vec4 vM; ${SWELL}
void main(){ vec4 w=modelMatrix*vec4(position,1.); float d=distance(w.xz,cameraPosition.xz); w.y=swell(w.xz,time).x*(1.-smoothstep(160.,420.,d)); vP=w.xyz; vM=toMirror*vec4(w.x,0.,w.z,1.); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float time,mirrored; uniform sampler2D ripples,mirrorT; varying vec3 vP; varying vec4 vM; ${AIR}${SKY}${SWELL}
vec2 unp(vec4 t){ return t.xy*2.-1.; }
void main(){ vec3 q=cameraPosition-vP; float D=length(q); vec3 V=q/D; vec2 p=vP.xz; float near=1.-smoothstep(30.,420.,D);
 vec3 s=swell(p,time)*(1.-smoothstep(160.,420.,D)); vec4 r1=texture2D(ripples,p*.043+time*vec2(.013,.021)),r2=texture2D(ripples,mat2(.8,-.6,.6,.8)*p*.117-time*vec2(.034,.012)),r3=texture2D(ripples,mat2(.3,.95,-.95,.3)*p*.37+time*vec2(.05,-.07));
 vec2 b=unp(r1)*.20+unp(r2)*.20*(.35+.65*near)+unp(r3)*.13*near; vec3 N=normalize(vec3(-s.y-b.x,1.,-s.z-b.y));
 float nv=max(dot(N,V),.0),F=.02+.98*pow(1.-nv,5.)*mix(1.,.72,smoothstep(40.,600.,D)); vec3 R=reflect(-V,N); R.y=abs(R.y)+.02; R=normalize(R);
 vec3 up=clear(R); vec2 at=vM.xy/vM.w+N.xz*vec2(.045,.11)*(.25+.75*near); vec4 mir=texture2D(mirrorT,clamp(at,.002,.998)); up=mix(up,mir.rgb,mirrored*.94);
 // The colour from below: dark when looked down into, green-blue where the sun comes through a crest.
 float crest=clamp(s.x*2.2+.45+.5*(r2.b-.5),0.,1.); vec3 body=mix(vec3(.004,.050,.085),vec3(.012,.135,.165),crest); body+=vec3(.01,.20,.21)*crest*pow(max(dot(-V,SUN),0.),3.)*.55;
 vec3 c=mix(body,up,F);
 vec3 Nf=normalize(vec3(-s.y-b.x*1.5,1.,-s.z-b.y*1.5)); float g=pow(max(dot(reflect(-V,Nf),SUN),0.),420.); c+=vec3(.88,.96,1.)*min(g*5.,3.)*(.35+.65*near);
 float foam=smoothstep(.62,.86,r1.b*.55+r2.b*.45+s.x*.42)*near; c=mix(c,vec3(.72,.86,.92),foam*.4);
 float af=1.-exp(-pow(D*.0021,1.35)); c=mix(c,haze(-V),af*.97); gl_FragColor=vec4(c,1.); }`,
  });
  const mesh = new THREE.Mesh(sheet(), m);
  mesh.frustumCulled = false;
  const pos = new THREE.Vector3(), to = new THREE.Vector3(), plane = new THREE.Plane(), c4 = new THREE.Vector4(), q4 = new THREE.Vector4();
  return {
    mesh,
    /** 0 turns the mirror off: the water then shows the sky alone. */
    size(w: number, h: number): void {
      u.mirrored.value = w ? 1 : 0;
      if (w) mirror.setSize(Math.round(w), Math.round(h));
    },
    follow(x: number, z: number): void {
      mesh.position.set(Math.round(x), 0, Math.round(z));
      mesh.updateMatrixWorld();
    },
    /** Draws the world upside down, as the still water shows it. `hide`: what the water does not show. */
    reflect(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]): void {
      if (!u.mirrored.value) return;
      pos.setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(to).add(pos);
      seen.position.set(pos.x, -pos.y, pos.z);
      seen.up.set(0, 1, 0).applyQuaternion(camera.quaternion).multiply(to.clone().set(1, -1, 1));
      seen.lookAt(to.x, -to.y, to.z);
      seen.updateMatrixWorld();
      seen.projectionMatrix.copy(camera.projectionMatrix);
      toMirror.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(seen.projectionMatrix).multiply(seen.matrixWorldInverse);
      // Nothing under the water gets into the picture: the near side of the view is the water itself (Lengyel).
      plane.set(new THREE.Vector3(0, 1, 0), 0.05).applyMatrix4(seen.matrixWorldInverse);
      c4.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const e = seen.projectionMatrix.elements;
      q4.set((Math.sign(c4.x) + e[8]!) / e[0]!, (Math.sign(c4.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
      c4.multiplyScalar(2 / c4.dot(q4));
      e[2] = c4.x;
      e[6] = c4.y;
      e[10] = c4.z + 1;
      e[14] = c4.w;
      const was = hide.map((o) => o.visible), shadows = gl.shadowMap.autoUpdate, out = gl.getRenderTarget();
      for (const o of hide) o.visible = false;
      gl.shadowMap.autoUpdate = false;
      gl.setRenderTarget(mirror);
      gl.clear();
      gl.render(scene, seen);
      gl.setRenderTarget(out);
      gl.shadowMap.autoUpdate = shadows;
      hide.forEach((o, i) => (o.visible = was[i]!));
    },
  };
}

const FOAM = `uniform float time; uniform sampler2D ripples; varying vec3 vAir; varying vec2 vK; ${AIR}`;
const foamMaterial = (u: Record<string, { value: unknown }>, vertex: string, alpha: string) =>
  new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
    vertexShader: `uniform float time; attribute vec2 k; varying vec3 vAir; varying vec2 vK; ${SWELL} void main(){ vK=k; vec4 w=modelMatrix*vec4(position,1.); ${vertex} vAir=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${FOAM} void main(){ vec2 p=vAir.xz; float a=texture2D(ripples,p*.16).b,b=texture2D(ripples,p*.47+.3).b,c0=texture2D(ripples,p*1.3+.6).b,f=clamp((a*.4+b*.35+c0*.25-.5)*3.4+.5,0.,1.); float al; ${alpha} if(al<.01)discard; vec3 c=mix(vec3(.50,.70,.79),vec3(.90,.98,1.),smoothstep(.3,.8,f+al*.3)); float D=distance(vAir,cameraPosition),af=1.-exp(-pow(D*.0021,1.35)); gl_FragColor=vec4(mix(c,haze((vAir-cameraPosition)/D),af*.97),al); }`,
  });

/** White water behind one boat. `foam`: a picture with much light and dark in its blue. */
const POINTS = 64, ACROSS = 5, GAP = 1.3;
export function makeWake(ripples: THREE.Texture, time: { value: number }, width: number) {
  const g = new THREE.BufferGeometry(), pos = new Float32Array(POINTS * ACROSS * 3), k = new Float32Array(POINTS * ACROSS * 2), ix: number[] = [];
  for (let i = 0; i < POINTS - 1; i++) for (let c = 0; c < ACROSS - 1; c++) {
    const a = i * ACROSS + c;
    ix.push(a, a + 1, a + ACROSS, a + 1, a + ACROSS + 1, a + ACROSS);
  }
  const P = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage), K = new THREE.BufferAttribute(k, 2).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("position", P);
  g.setAttribute("k", K);
  g.setIndex(ix);
  // vK.x: across, -1 to 1. vK.y: 1 at the boat, 0 at the end, and less for a slow boat.
  const mesh = new THREE.Mesh(g, foamMaterial({ time, ripples: { value: ripples } }, "w.y=swell(w.xz,time).x+.03;", "float e=abs(vK.x),fresh=vK.y; float line=smoothstep(.26,.0,abs(e-.78))*.75+smoothstep(.75,.1,e)*(.25+.75*fresh*fresh); float lo=1.02-.95*line*(.35+.65*fresh); al=smoothstep(lo,lo+.34,f)*min(1.,fresh*2.2)*smoothstep(1.,.86,e)*.92;"));
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  const trail: Array<{ x: number; z: number; v: number }> = [];
  return {
    mesh,
    clear(): void {
      trail.length = 0;
    },
    update(x: number, z: number, v: number): void {
      const last = trail[1];
      if (trail[0] && Math.hypot(trail[0].x - x, trail[0].z - z) > 25) trail.length = 0;
      if (!last || Math.hypot(last.x - x, last.z - z) > Math.max(GAP, v * 0.03)) trail.unshift({ x, z, v });
      else Object.assign(trail[0]!, { x, z, v });
      trail.length = Math.min(trail.length, POINTS);
      mesh.visible = trail.length > 2;
      if (!mesh.visible) return;
      for (let i = 0; i < POINTS; i++) {
        const t = trail[Math.min(i, trail.length - 1)]!, a = trail[Math.max(0, Math.min(i, trail.length - 1) - 1)]!, b = trail[Math.min(trail.length - 1, i + 1)]!, dx = a.x - b.x, dz = a.z - b.z, l = Math.hypot(dx, dz) || 1, old = i / (POINTS - 1), w = width * (0.75 + 2.6 * old ** 0.8);
        for (let c = 0; c < ACROSS; c++) {
          const e = (c / (ACROSS - 1)) * 2 - 1, j = i * ACROSS + c;
          pos.set([t.x - (dz / l) * e * w, 0, t.z + (dx / l) * e * w], j * 3);
          k.set([e, (1 - old) * Math.min(1, t.v / 16)], j * 2);
        }
      }
      P.needsUpdate = K.needsUpdate = true;
    },
  };
}
/** White water where the sea meets the rock. Its `k.x` goes from 0 at the rock to 1 at the open water. */
export const surf = (ripples: THREE.Texture, time: { value: number }) =>
  foamMaterial({ time, ripples: { value: ripples } }, "w.y=swell(w.xz,time).x+.05;", "float in_=.5+.25*sin(time*.9+vAir.x*.11+vAir.z*.07); float lo=.18+.95*vK.x+.25*(.5-in_); al=smoothstep(lo,lo+.35,f)*smoothstep(1.,.6,vK.x)*.85;");

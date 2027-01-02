/** The air between the player and everything else. */
import * as THREE from "three";

/** Swaps the renderer's own fog for the world's own haze, for every material made after this. `air` is GLSL that defines `SUN` and `vec3 haze(vec3 direction)`. */
export function installHaze(air: string): void {
  THREE.ShaderChunk.fog_pars_vertex = "#ifdef USE_FOG\n varying vec3 vAir;\n#endif";
  THREE.ShaderChunk.fog_vertex = "#ifdef USE_FOG\n vAir=(inverse(viewMatrix)*mvPosition).xyz;\n#endif";
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n varying vec3 vAir; uniform vec3 fogColor; uniform float fogDensity;\n${air}\n#endif`;
  // Thicker near the ground, and brighter toward the sun.
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  vec3 aq=vAir-cameraPosition; float ad=length(aq); vec3 av=aq/max(ad,.001);
  float low=exp(-max(.5*(vAir.y+cameraPosition.y),0.)*.022);
  float af=1.-exp(-pow(ad*fogDensity*(.35+.65*low),1.35));
  gl_FragColor.rgb=mix(gl_FragColor.rgb,haze(av),af*.96);
#endif`;
}
/** A sky drawn by `fragment`, which finds the direction it looks in `vD`. The sun's disc can be switched off with `disc`. */
export function skyMesh(fragment: string): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { disc: { value: 1 } },
    vertexShader: "varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }",
    fragmentShader: `varying vec3 vD; uniform float disc; ${fragment}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

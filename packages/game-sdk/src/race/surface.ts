/** Materials whose picture is laid on by position, in the world or on the thing itself. */
import * as THREE from "three";

export type Uniforms = Record<string, { value: unknown }>;
const kind = (v: unknown) => (v instanceof THREE.Texture ? "sampler2D" : v instanceof THREE.Color ? "vec3" : "float");

const pars = (sun: THREE.Vector3) => /* glsl */ `
varying vec3 vWp; varying vec3 vWn; varying vec3 vSide; const vec3 sunD=vec3(${sun.toArray().map((x) => x.toFixed(4)).join(",")}); vec3 gN; float gR; float gM;
vec2 unp(vec4 t){ return t.xy*2.-1.; }
`;
/** Adds world position and normal, then colour, roughness, metal and bumps from `body`. */
export function patch(sun: THREE.Vector3, material: THREE.MeshStandardMaterial, uniforms: Uniforms, body: string, { local = false, still = false, key }: { local?: boolean; still?: boolean; key: string }) {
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
      .replace("#include <common>", "#include <common>\n" + pars(sun) + Object.keys(uniforms).map((u) => `uniform ${kind(uniforms[u]!.value)} ${u};`).join("\n"))
      .replace("#include <map_fragment>", `gN=normalize(vWn); gR=roughness; gM=metalness;\n${body}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor=gR;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor=gM;")
      .replace("#include <normal_fragment_maps>", local ? "" : "normal=normalize((viewMatrix*vec4(gN,0.)).xyz)*(gl_FrontFacing?1.:-1.);");
  };
  return material;
}


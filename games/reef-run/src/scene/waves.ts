/** The swell. The same sum of waves moves the water on the graphics card and the boats here. */
/** The way it goes (x, z), how high in metres, how long in metres. */
const WAVES: ReadonlyArray<[number, number, number, number]> = [
  [0.8, 0.6, 0.15, 31],
  [-0.35, 0.94, 0.1, 19],
  [0.99, -0.12, 0.06, 11.5],
  [-0.7, -0.71, 0.035, 6.7],
];
const wave = ([x, z, a, l]: (typeof WAVES)[number], i: number) => ({ kx: (x * 2 * Math.PI) / l, kz: (z * 2 * Math.PI) / l, a, w: Math.sqrt((9.8 * 2 * Math.PI) / l), p: i * 1.7 });
const SUMS = WAVES.map(wave);

/** Metres above still water. */
export const swell = (x: number, z: number, t: number): number => SUMS.reduce((h, s) => h + s.a * Math.sin(s.kx * x + s.kz * z - s.w * t + s.p), 0);
const f = (n: number) => n.toFixed(6);
/** GLSL: height in x, and the slope to x and to z. */
export const SWELL = /* glsl */ `
vec3 swell(vec2 p,float t){ vec3 o=vec3(0.); float a;
${SUMS.map((s) => `a=${f(s.kx)}*p.x+${f(s.kz)}*p.y-${f(s.w)}*t+${f(s.p)}; o+=vec3(sin(a),${f(s.kx)}*cos(a),${f(s.kz)}*cos(a))*${f(s.a)};`).join("\n")}
return o; }`;

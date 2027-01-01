/** Canyon Run, look test: puts the canyon, the cars, the light and the driver together, and measures how smoothly it runs. */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { bake } from "./bake.js";
import { buildCar, buildFlames } from "./car.js";
import { makeDriver, makeInput } from "./drive.js";
import { makeDust } from "./dust.js";
import { installHaze, makeSky, SUN } from "./light.js";
import { surfaces } from "./surfaces.js";
import { at, floorWidth, ground, LENGTH } from "./track.js";
import { buildWorld } from "./world.js";

const $ = (id) => document.getElementById(id), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
/** From light to heavy. The page picks one by itself unless the player chooses. */
const LEVELS = [
  { name: "Low", scale: 0.7, ao: false, bloom: false, shadow: 1024, dust: 0.45 },
  { name: "Medium", scale: 0.9, ao: false, bloom: true, shadow: 2048, dust: 0.8 },
  { name: "High", scale: 1, ao: false, bloom: true, shadow: 3072, dust: 1 },
  { name: "Best", scale: 1.25, ao: true, bloom: true, shadow: 4096, dust: 1 },
];

async function start() {
  await new Promise((r) => setTimeout(r, 30));
  installHaze();
  const gl = new THREE.WebGLRenderer({ canvas: $("c"), powerPreference: "high-performance", antialias: false });
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 0.92;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(58, 1, 0.3, 3200), time = { value: 0 };
  scene.fog = new THREE.FogExp2(0xc07038, 0.0029);
  const sky = makeSky();
  // Light from the sky, without the sun's disc, which is a light of its own.
  sky.material.uniforms.disc.value = 0;
  const only = new THREE.Scene();
  only.add(sky);
  const under = new THREE.Mesh(new THREE.CircleGeometry(50, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.34, 0.15, 0.06) }));
  under.position.y = -3;
  only.add(under);
  scene.environment = new THREE.PMREMGenerator(gl).fromScene(only, 0.02, 0.1, 100).texture;
  scene.environmentIntensity = 0.8;
  sky.material.uniforms.disc.value = 1;
  scene.add(sky);
  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.66, 0.36), 5.4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 1, far: 620 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  scene.add(sun, sun.target);

  const mat = surfaces(bake(gl)), { hits } = buildWorld(scene, mat, time);
  const hero = buildCar(mat, time, new THREE.Color(0.46, 0.055, 0.02), new THREE.Color(0.86, 0.36, 0.05), 5), flames = buildFlames(time);
  hero.group.add(flames.mesh);
  const others = [[new THREE.Color(0.58, 0.4, 0.22), 34, 4.6, 0.94], [new THREE.Color(0.1, 0.06, 0.045), 62, -4.2, 0.97], [new THREE.Color(0.62, 0.24, 0.03), 98, 1.5, 1]].map(([c, s, u, pace], i) => ({ car: buildCar(mat, time, c, new THREE.Color(0.6, 0.04, 0.02), 11 + i), s, u, pace, k: i * 2.1 }));
  for (const c of [hero, ...others.map((o) => o.car)]) {
    c.group.rotation.order = "YXZ";
    scene.add(c.group);
  }
  const dust = makeDust(520);
  scene.add(dust.mesh);

  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }), composer = new EffectComposer(gl, target);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera, 4, 4);
  ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.25, samples: 12 });
  // Contact shadows stop about 150 m away; beyond that they only left black specks on the skyline.
  ao.gtaoMaterial.fragmentShader = ao.gtaoMaterial.fragmentShader.replace("depth >= 1.0", "depth >= 0.998");
  // Dust, flames and sky throw no contact shadows.
  const hide = ao.overrideVisibility.bind(ao);
  ao.overrideVisibility = () => {
    hide();
    for (const o of [dust.mesh, flames.mesh, sky]) o.visible = false;
  };
  const back = ao.restoreVisibility.bind(ao);
  ao.restoreVisibility = () => {
    back();
    for (const o of [dust.mesh, flames.mesh, sky]) o.visible = true;
  };
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.26, 0.6, 1.25);
  composer.addPass(ao);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let level = 2, chosen = false;
  const resize = () => {
    const l = LEVELS[level], w = innerWidth, h = innerHeight, ratio = Math.min(devicePixelRatio || 1, 1.25) * l.scale, most = Math.sqrt((level === 3 ? 4.2e6 : 2.6e6) / (w * h));
    gl.setPixelRatio(Math.min(ratio, most));
    gl.setSize(w, h, false);
    composer.setPixelRatio(Math.min(ratio, most));
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const setLevel = (i) => {
    level = Math.max(0, Math.min(LEVELS.length - 1, i));
    const l = LEVELS[level];
    ao.enabled = l.ao;
    bloom.enabled = l.bloom;
    dust.amount = l.dust;
    if (sun.shadow.mapSize.x !== l.shadow) {
      sun.shadow.mapSize.set(l.shadow, l.shadow);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    $("quality").textContent = `Picture: ${l.name}${chosen ? "" : " (automatic)"}`;
    resize();
  };
  addEventListener("resize", resize);

  const input = makeInput(), me = makeDriver(hits), cam = { yaw: me.yaw, y: 0, fov: 58, x: 0 };
  const Q = new THREE.Vector3(), eye = new THREE.Vector3(), aim = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3();
  let clock = 0, run = false, owed = 0;
  const setCar = (c, x, z, yaw, s, v, steer, lean, dt) => {
    const p = me.pose(x, z, yaw, s), g = c.group, k = Math.min(1, dt * 11);
    g.position.set(x, c.y === undefined ? p.y : (c.y += (p.y - c.y) * Math.min(1, dt * 16)), z);
    c.y ??= p.y;
    g.rotation.y = yaw;
    g.rotation.x += (p.pitch * 0.9 + (c.nose ?? 0) - g.rotation.x) * k;
    g.rotation.z += (p.roll * 0.9 + lean - g.rotation.z) * k;
    for (const w of c.wheels) {
      w.spin.rotation.x -= (v / w.r) * dt;
      if (w.front) w.turn.rotation.y = -steer * 0.38;
      w.turn.position.y = w.y + 0.02 * Math.sin(clock * 23 + w.x * 5 + w.z) * Math.min(1, v / 20);
    }
  };
  const trail = (c, v, heavy) => {
    const g = c.group, back = Math.min(1, v / 40);
    if (v < 4) return;
    for (const i of [0, 1]) {
      Q.set(c.wheels[i].x, 0.15, 1.75).applyMatrix4(g.matrixWorld);
      const fx = -Math.sin(g.rotation.y), fz = -Math.cos(g.rotation.y), r = () => Math.random() - 0.5;
      dust.puff(Q.x + r() * 0.5, Q.y + 0.1, Q.z + r() * 0.5, fx * v * 0.32 + r() * 3, 0.9 + Math.random() * 1.6, fz * v * 0.32 + r() * 3, 0.7 + Math.random() * 0.5, 3.1 + Math.random() * 2.2, 1.1 + Math.random() * 0.9, (0.2 + 0.2 * heavy) * back);
    }
  };
  const step = (dt, press) => {
    clock += dt;
    time.value = clock;
    const before = me.v, bump = me.step(dt, press);
    hero.nose = (hero.nose ?? 0) + (((me.v - before) / dt) * 0.0035 - (hero.nose ?? 0)) * Math.min(1, dt * 6);
    setCar(hero, me.x, me.z, me.yaw, me.s, me.v, me.steer, me.steer * 0.045 * Math.min(1, me.v / 25) + me.knock * 0.05 * Math.sin(clock * 20), dt);
    hero.lamp.emissiveIntensity += ((press.brake ? 4.5 : 1.1) - hero.lamp.emissiveIntensity) * Math.min(1, dt * 9);
    flames.power.value = me.boost;
    for (const o of others) {
      // They keep near the player, so there is always someone to chase.
      let gap = o.s - me.s;
      gap -= Math.round(gap / LENGTH) * LENGTH;
      const v = (run ? 46 * o.pace : 0) + (gap < 8 ? 9 : gap > 120 ? -14 : 0);
      o.v = (o.v ?? 0) + Math.max(-8, Math.min(10, v - (o.v ?? 0))) * dt;
      o.s = (o.s + o.v * dt) % LENGTH;
      const u = o.u + 2.4 * Math.sin(o.s * 0.018 + o.k), p = at(o.s), q = at(o.s + 6), un = o.u + 2.4 * Math.sin((o.s + 6) * 0.018 + o.k), x = p.x - p.tz * u, z = p.z + p.tx * u;
      setCar(o.car, x, z, Math.atan2(-(q.x - q.tz * un - x), -(q.z + q.tx * un - z)), o.s, o.v, 0, 0, dt);
      // Cars push each other aside a little. Nobody is hurt.
      const dx = me.x - x, dz = me.z - z, l = Math.hypot(dx, dz);
      if (l < 2.3 && l > 0) {
        me.x += (dx / l) * (2.3 - l);
        me.z += (dz / l) * (2.3 - l);
      }
    }
    owed += dt * 34 * dust.amount;
    while (owed > 1) {
      owed--;
      trail(hero, me.v, Math.min(1, Math.abs(me.slide) + 0.5 * me.boost));
      for (const o of others) trail(o.car, o.v, 0.45);
      if (Math.random() < 0.05) {
        const s = me.s + 20 + Math.random() * 90, u = (Math.random() - 0.5) * 40, p = at(s);
        dust.puff(p.x - p.tz * u, ground(s, u) + 0.6, p.z + p.tx * u, -3 - Math.random() * 3, 0.1, 2, 5, 2.5, 5, 0.1);
      }
    }
    if (bump) for (let i = 0; i < 22; i++) dust.puff(bump.x, me.pose(me.x, me.z, me.yaw, me.s).y + 0.5, bump.z, (Math.random() - 0.5) * 11, Math.random() * 5, (Math.random() - 0.5) * 11, 0.8, 3, 1.2, 0.35);
  };
  const look = (dt) => {
    // The camera trails the way the car is going, so a slide shows the side of the car.
    const way = me.v > 3 ? Math.atan2(-me.vx, -me.vz) : me.yaw, d = Math.atan2(Math.sin(way - cam.yaw), Math.cos(way - cam.yaw));
    cam.yaw += d * Math.min(1, dt * 5);
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), y = hero.group.position.y, dist = 6.1 + 0.8 * me.boost;
    cam.y += (y - cam.y) * Math.min(1, dt * 7);
    cam.x += (me.steer * 0.5 - cam.x) * Math.min(1, dt * 3);
    const shake = calm ? 0 : 0.012 * Math.min(1, me.v / 50) + 0.05 * me.knock;
    eye.set(me.x - fx * dist - fz * cam.x, cam.y + 2.55 + shake * Math.sin(clock * 31), me.z - fz * dist + fx * cam.x);
    aim.set(me.x + fx * 9, cam.y + 1.35 + (at(me.s + 30).y - y) * 0.22, me.z + fz * 9);
    camera.position.copy(eye);
    camera.lookAt(aim);
    camera.fov += (58 + 9 * Math.min(1, me.v / 46) + (calm ? 0 : 7 * me.boost) - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
    sky.position.copy(camera.position);
    // Shadows follow the car in whole steps, so their edges do not crawl.
    Q.set(me.x + fx * 40, y, me.z + fz * 40);
    R.crossVectors(SUN, U.set(0, 1, 0)).normalize();
    U.crossVectors(R, SUN).normalize();
    const px = 124 / sun.shadow.mapSize.x, a = Math.round(Q.dot(R) / px) * px, b = Math.round(Q.dot(U) / px) * px, c = Q.dot(SUN);
    sun.target.position.set(0, 0, 0).addScaledVector(R, a).addScaledVector(U, b).addScaledVector(SUN, c);
    sun.position.copy(sun.target.position).addScaledVector(SUN, 300);
  };

  /** Frame times of this lap, and of the last second and a half. */
  let lap = [], recent = [], tried = false, settle = 0;
  const device = (() => {
    const g = gl.getContext(), e = g.getExtension("WEBGL_debug_renderer_info");
    return String(e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)).replace(/^ANGLE \((?:[^,]+, )?([^,(]+).*$/, "$1").trim();
  })();
  const rate = (list) => Math.round(1000 / (list.reduce((x, y) => x + y, 0) / list.length));
  const measure = (ms) => {
    if (ms > 400 || settle-- > 0) return;
    lap.push(ms);
    recent.push(ms);
    if (recent.reduce((x, y) => x + y, 0) < 1500) return;
    const f = rate(recent);
    recent = [];
    $("fps").textContent = `${f} pictures a second, ${Math.round(gl.domElement.width)} × ${Math.round(gl.domElement.height)}, picture ${LEVELS[level].name.toLowerCase()}`;
    if (chosen) return;
    if (f < 48 && level > 0) {
      tried = true;
      settle = 20;
      lap = [];
      setLevel(level - 1);
    } else if (f >= 58 && level < 3 && !tried) {
      tried = true;
      settle = 20;
      lap = [];
      setLevel(level + 1);
    }
  };
  const open = (why) => {
    run = false;
    $("card").hidden = false;
    $("hud").hidden = why !== "start";
    if (why === "start") $("hud").hidden = true;
    if (why === "lap") {
      const worst = [...lap].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(lap.length / 100)));
      $("title").textContent = "One lap done";
      $("lead").textContent = lap.length ? `This computer drew ${rate(lap)} pictures a second on average, and ${rate(worst)} in the slowest moments, at ${gl.domElement.width} × ${gl.domElement.height} with the picture on ${LEVELS[level].name.toLowerCase()}. Graphics: ${device}. Please send these numbers to Claude.` : "";
      $("go").textContent = "Drive again";
      lap = [];
    } else if (why === "pause") {
      $("title").textContent = "Paused";
      $("lead").textContent = "";
      $("go").textContent = "Keep driving";
    }
    $("keys").hidden = why === "lap";
    $("go").focus();
  };
  const go = () => {
    $("card").hidden = true;
    $("hud").hidden = false;
    $("go").blur();
    recent = [];
    settle = 10;
    run = true;
  };
  $("go").onclick = go;
  $("quality").onclick = () => {
    chosen = true;
    setLevel((level + 1) % LEVELS.length);
  };
  $("full").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => ($("full").textContent = "Full screen is blocked here"));
  setLevel(2);
  step(1 / 60, { steer: 0, boost: false, brake: false });
  cam.y = hero.group.position.y;
  look(1);
  await gl.compileAsync(scene, camera);
  composer.render();
  $("go").disabled = false;
  $("go").textContent = "Drive";
  $("quality").hidden = $("full").hidden = false;
  $("go").focus();

  let last = performance.now(), laps = 0, left = 0;
  const frame = (now) => {
    const ms = now - last, press = input.read();
    last = now;
    const pause = input.take("pause"), a = input.take("go");
    if (!run && (a || (pause && $("title").textContent === "Paused"))) go();
    else if (run && pause) open("pause");
    if (run) {
      left += Math.min(0.1, ms / 1000);
      const n = Math.max(1, Math.round(left * 120)), dt = Math.min(1 / 50, left / n);
      for (let i = 0; i < n; i++) step(dt, press);
      dust.update(left, camera.position);
      look(left);
      left = 0;
      measure(ms);
      $("mph").textContent = Math.round(me.mph());
      $("pad").textContent = press.pad ? "Xbox controller connected" : "Keyboard. Press a button on the controller to use it";
      if (me.laps > laps) {
        laps = me.laps;
        open("lap");
      }
    }
    composer.render();
    handle = requestAnimationFrame(frame);
  };
  let handle = requestAnimationFrame(frame);
  // For scripts/look.cjs: stop the clock, put the car somewhere, play a few seconds and draw one picture.
  globalThis.__look = {
    stop: () => cancelAnimationFrame(handle),
    level: (i) => ((chosen = true), setLevel(i)),
    hud: () => { $("card").hidden = true; $("hud").hidden = false; },
    shot: (s, u, seconds, press, spot) => {
      run = true;
      me.v = 46;
      me.place(s, u);
      hero.y = undefined;
      others.forEach((o, i) => { o.s = (s + [16, 30, 52][i]) % LENGTH; o.v = 46; });
      const p = { steer: 0, boost: false, brake: false, ...press };
      cam.yaw = me.yaw;
      for (let i = 0; i < seconds * 60; i++) { step(1 / 60, p); scene.updateMatrixWorld(); dust.update(1 / 60, camera.position); look(1 / 60); }
      $("mph").textContent = Math.round(me.mph());
      if (spot) { const q = new THREE.Vector3(...spot).applyMatrix4(hero.group.matrixWorld); camera.position.copy(q); camera.lookAt(hero.group.position.x, hero.group.position.y + 0.9, hero.group.position.z); sky.position.copy(q); camera.fov = 42; camera.updateProjectionMatrix(); }
      gl.info.autoReset = false;
      gl.info.reset();
      composer.render();
      return { calls: gl.info.render.calls, triangles: gl.info.render.triangles, s: me.s, u: me.u, mph: me.mph(), width: floorWidth(me.s, 1) };
    },
    /** Drives a whole lap without drawing, to check that the road can be driven. */
    lap: (press) => {
      me.v = 0; me.place(0, 0); me.laps = 0;
      let t = 0, off = 0, bumps = 0;
      const p = { steer: 0, boost: false, brake: false, ...press };
      while (me.laps < 1 && t < 200) { if (me.step(1 / 60, p)) bumps++; off = Math.max(off, Math.abs(me.u)); t += 1 / 60; }
      return { seconds: Math.round(t), widest: off, bumps, metres: Math.round(LENGTH) };
    },
  };
}
start().catch((e) => {
  console.error(e);
  $("go").textContent = "This browser could not draw the canyon";
  $("lead").textContent = String(e?.message ?? e);
});

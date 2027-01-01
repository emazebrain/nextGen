/** How the car moves, and what the player presses. The car gives its own gas; the player steers, boosts and brakes. */
import { at, floorWidth, ground, LENGTH, locate, smooth } from "./track.js";

export function makeInput() {
  const keys = new Set(), gone = { pause: false, go: false }, was = {};
  const names = { arrowleft: "left", a: "left", arrowright: "right", d: "right", " ": "boost", arrowdown: "brake", s: "brake" };
  addEventListener("keydown", (e) => {
    const k = names[e.key.toLowerCase()];
    if ((e.key === "Escape" || e.key === "p") && !e.repeat) gone.pause = true;
    // A boost still held at the line must not press the button that has just appeared.
    if (e.repeat && k === "boost") e.preventDefault();
    if (!k || (e.target.closest?.("button") && k === "boost")) return;
    keys.add(k);
    e.preventDefault();
  });
  addEventListener("keyup", (e) => keys.delete(names[e.key.toLowerCase()]));
  addEventListener("blur", () => keys.clear());
  return {
    take(name) {
      const v = gone[name];
      gone[name] = false;
      return v;
    },
    read() {
      let pad = null;
      try {
        pad = [...navigator.getGamepads()].find((p) => p?.connected) ?? null;
      } catch {
        // This browser or frame has no controllers; the keyboard still works.
      }
      const b = (i) => pad?.buttons[i]?.pressed === true, x = pad?.axes[0] ?? 0, dead = Math.abs(x) < 0.14 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.14) / 0.86) ** 1.4;
      for (const [n, i] of [["pause", 9], ["go", 0]]) {
        if (b(i) && !was[n]) gone[n] = true;
        was[n] = b(i);
      }
      const key = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0);
      return { steer: key || (b(14) ? -1 : b(15) ? 1 : dead), boost: keys.has("boost") || b(0), brake: keys.has("brake") || b(6), pad: pad !== null };
    },
  };
}

const MPH = 2.237;
export function makeDriver(hits) {
  const p = at(0), d = { x: p.x, z: p.z, yaw: Math.atan2(-p.tx, -p.tz), s: 0, u: 0, v: 0, vx: 0, vz: 0, steer: 0, boost: 0, slide: 0, laps: 0, grace: 0, knock: 0 };
  d.mph = () => Math.hypot(d.vx, d.vz) * MPH;
  d.place = (s, u = 0) => {
    const q = at(s);
    Object.assign(d, { x: q.x - q.tz * u, z: q.z + q.tx * u, yaw: Math.atan2(-q.tx, -q.tz), s, u, steer: 0 });
    d.vx = q.tx * d.v;
    d.vz = q.tz * d.v;
  };
  d.step = (dt, input) => {
    d.steer += (input.steer - d.steer) * Math.min(1, dt * (input.steer ? 5.5 : 8));
    d.boost += ((input.boost ? 1 : 0) - d.boost) * Math.min(1, dt * 3);
    const soft = smooth(10.5, 15, Math.abs(d.u)), top = (46 + 17 * d.boost) * (1 - 0.34 * soft), want = input.brake ? 0 : top;
    d.v += Math.max(-(input.brake ? 24 : 9), Math.min(11 + 10 * d.boost, (want - d.v) * 0.9)) * dt;
    const q = at(d.s + d.v * 0.5), back = Math.sign(d.u) * 0.3 * smooth(5, 15, Math.abs(d.u)), along = Math.atan2(-q.tx, -q.tz) + back, off = Math.atan2(Math.sin(along - d.yaw), Math.cos(along - d.yaw));
    // Steering help: with the stick at rest the car looks ahead, follows the road and eases back from its edge.
    d.yaw += (-d.steer * (0.95 - 0.35 * smooth(20, 60, d.v)) + off * 2.1 * (1 - Math.abs(d.steer) * 0.85)) * smooth(0, 9, d.v) * dt;
    const fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw), grip = Math.min(1, dt * (3.6 - 1.2 * soft));
    d.vx += (fx * d.v - d.vx) * grip;
    d.vz += (fz * d.v - d.vz) * grip;
    d.x += d.vx * dt;
    d.z += d.vz * dt;
    d.slide = (d.vx * -fz + d.vz * fx) / 8;
    const n = locate(d.x, d.z, d.s), side = n.u < 0 ? -1 : 1, max = floorWidth(n.s, side) - 5;
    if (Math.abs(n.u) > max) {
      const push = Math.abs(n.u) - max;
      d.x -= -n.tz * side * push;
      d.z -= n.tx * side * push;
      d.v *= 1 - 1.1 * dt;
    }
    d.grace -= dt;
    d.knock *= Math.exp(-5 * dt);
    let bump = null;
    for (const h of hits) {
      const dx = d.x - h.x, dz = d.z - h.z, r = h.r + 1.05, l = Math.hypot(dx, dz);
      if (l < r && l > 0) {
        d.x += (dx / l) * (r - l);
        d.z += (dz / l) * (r - l);
        if (d.grace <= 0) {
          d.v *= 0.5;
          d.vx *= 0.5;
          d.vz *= 0.5;
          d.grace = 1;
          d.knock = 1;
          bump = h;
        }
      }
    }
    let s = n.s;
    if (s >= LENGTH) {
      s -= LENGTH;
      d.laps++;
    } else if (s < 0) s += LENGTH;
    d.s = s;
    d.u = n.u;
    return bump;
  };
  /** Height and lean of a car at (x, z) facing `yaw`. */
  d.pose = (x, z, yaw, s) => {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), h = (a, b) => {
      const n = locate(x + fx * a - fz * b, z + fz * a + fx * b, s);
      return ground(n.s, n.u);
    };
    const fl = h(1.42, -0.95), fr = h(1.42, 0.95), rl = h(-1.28, -0.98), rr = h(-1.28, 0.98);
    return { y: (fl + fr + rl + rr) / 4, pitch: Math.atan2((fl + fr - rl - rr) / 2, 2.7), roll: Math.atan2((fl + rl - fr - rr) / 2, 1.93) };
  };
  return d;
}

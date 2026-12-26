/** A drawn face, no real person: the eyes point at screen place `gaze` (0 to 1). Runs in the browser, for the camera checks. */
function drawFace(g, { gaze = 0.5, blinking = false, away = false }) {
  const ell = (x, y, a, b, f, r = 0) => { g.fillStyle = f; g.beginPath(); g.ellipse(x, y, a, b, r, 0, 7); g.fill(); };
  const stroke = (w, s, f) => { g.lineWidth = w; g.strokeStyle = s; g.beginPath(); f(); g.stroke(); };
  g.fillStyle = "#8c97a3"; g.fillRect(0, 0, 640, 480);
  if (!away) {
    ell(320, 470, 190, 90, "#39506b"); g.fillStyle = "#c98f6c"; g.fillRect(275, 370, 90, 90);
    ell(320, 205, 132, 160, "#3a2a20"); ell(320, 245, 112, 150, "#dfa684"); ell(320, 330, 70, 50, "#d89c7a");
    ell(250, 275, 26, 20, "#d99a7c"); ell(390, 275, 26, 20, "#d99a7c");
    for (const x of [272, 368]) {
      stroke(9, "#3a2a20", () => { g.moveTo(x - 30, 192); g.quadraticCurveTo(x, 178, x + 30, 192); });
      ell(x, 218, 34, 20, "#cc9271");
      g.save(); g.beginPath(); g.moveTo(x - 28, 219); g.quadraticCurveTo(x, 199, x + 28, 219); g.quadraticCurveTo(x, 236, x - 28, 219); g.clip();
      if (blinking) { g.fillStyle = "#d39a7a"; g.fillRect(x - 40, 190, 80, 60); }
      else { ell(x, 218, 40, 30, "#f7f4f0"); const i = x - (gaze - 0.5) * 22; ell(i, 217, 11.5, 11.5, "#5b3d25"); ell(i, 217, 5, 5, "#0c0806"); ell(i + 3, 213, 2, 2, "#fff"); }
      g.restore();
      stroke(3.5, "#2c1d15", () => { g.moveTo(x - 28, 219); g.quadraticCurveTo(x, blinking ? 236 : 199, x + 28, 219); });
    }
    stroke(4, "#bb7f60", () => { g.moveTo(313, 215); g.quadraticCurveTo(303, 275, 296, 288); g.quadraticCurveTo(320, 304, 344, 288); });
    ell(309, 291, 5, 3, "#7d4a36"); ell(331, 291, 5, 3, "#7d4a36");
    ell(320, 335, 36, 11, "#b4574f"); stroke(3, "#7c332f", () => { g.moveTo(284, 335); g.quadraticCurveTo(320, 341, 356, 335); });
  }
}

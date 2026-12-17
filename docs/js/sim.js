/* Interactive simulator: PI controller + first-order process with delay.
 * Same equations and defaults as the controller library (PIDController, AirHeaterModel):
 *   process:  y[k+1] = a*y[k] + (1-a)*(Kh*u[k-d] + Tenv),  a = exp(-Ts/T),  d = round(delay/Ts)
 *   PI:       u = clamp(Kp*e + I),  I += Kp*Ts/Ti*e + Ts/Tt*(u - uRaw)   (back-calculation, Tt = Ti)
 */
(function () {
  "use strict";
  const P = { Kh: 3.5, T: 22, delay: 2, Tenv: 21.5, Ts: 0.1, uMin: 0, uMax: 5 };
  const REF = { Kp: P.T / (P.Kh * (2 + P.delay)), Ti: Math.min(4 * (2 + P.delay), P.T) };   // SIMC, Tc = delay

  /** Run one test. Returns time series and key figures. */
  function simulate(kind, Kp, Ti, antiWindup) {
    const a = Math.exp(-P.Ts / P.T), d = Math.round(P.delay / P.Ts);
    const buf = new Array(d + 1).fill(0);
    const scn = kind === "step"
      ? { r0: P.Tenv, r1: 28, tStep: 10, tEnd: 200 }
      : { r0: 45, r1: 28, tStep: 150, tEnd: 260 };
    const n = Math.round(scn.tEnd / P.Ts);
    const t = [], r = [], y = [], u = [];
    let yk = kind === "step" ? scn.r0 : P.Tenv, I = 0, head = 0;
    const m = { iae: 0, yMax: yk, lastOut: scn.tStep, yBefore: 0, yMinAfter: 1e9, tWithin: null };
    const band = 0.02 * (scn.r1 - scn.r0);          // 2 % settling band (step test)

    for (let k = 0; k <= n; k++) {
      const tk = k * P.Ts, rk = tk >= scn.tStep ? scn.r1 : scn.r0;
      const e = rk - yk, uRaw = Kp * e + I;
      const uk = Math.min(P.uMax, Math.max(P.uMin, uRaw));
      I += (Kp * P.Ts / Ti) * e + (antiWindup ? (P.Ts / Ti) * (uk - uRaw) : 0);

      buf[head] = uk;
      let idx = head - d; if (idx < 0) idx += d + 1;
      const uDelayed = buf[idx];
      head = (head + 1) % (d + 1);

      if (k % 5 === 0) { t.push(tk); r.push(rk); y.push(yk); u.push(uk); }
      if (kind === "step" && tk >= scn.tStep) {
        m.iae += Math.abs(scn.r1 - yk) * P.Ts;
        m.yMax = Math.max(m.yMax, yk);
        if (Math.abs(yk - scn.r1) > band) m.lastOut = tk;
      }
      if (kind === "windup") {
        if (tk < scn.tStep) m.yBefore = yk;
        else {
          m.yMinAfter = Math.min(m.yMinAfter, yk);
          if (m.tWithin === null && Math.abs(yk - scn.r1) < 0.5) m.tWithin = tk - scn.tStep;
        }
      }
      yk = a * yk + (1 - a) * (P.Kh * uDelayed + P.Tenv);
    }
    return { scn, t, r, y, u, m, uEnd: u[u.length - 1], yEnd: y[y.length - 1] };
  }

  /* ---- drawing ---- */
  const COLORS = { y: "#1f4d42", r: "#c9772b", u: "#2f7d68", grid: "#dbe4e0", text: "#3d4f49" };

  function axes(ctx, box, xMax, yMin, yMax, yStep, xLabel, yLabel) {
    ctx.strokeStyle = COLORS.grid; ctx.fillStyle = COLORS.text; ctx.lineWidth = 1;
    ctx.font = "15px system-ui, sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let v = yMin; v <= yMax + 1e-9; v += yStep) {
      const py = box.y + box.h - ((v - yMin) / (yMax - yMin)) * box.h;
      ctx.beginPath(); ctx.moveTo(box.x, py); ctx.lineTo(box.x + box.w, py); ctx.stroke();
      ctx.fillText(String(Math.round(v * 10) / 10), box.x - 8, py);
    }
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (let v = 0; v <= xMax; v += xMax > 220 ? 50 : 25) {
      const px = box.x + (v / xMax) * box.w;
      ctx.beginPath(); ctx.moveTo(px, box.y); ctx.lineTo(px, box.y + box.h); ctx.stroke();
      ctx.fillText(String(v), px, box.y + box.h + 6);
    }
    ctx.fillText(xLabel, box.x + box.w / 2, box.y + box.h + 24);
    ctx.save(); ctx.translate(16, box.y + box.h / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText(yLabel, 0, 0); ctx.restore();
  }

  function line(ctx, box, xs, ys, xMax, yMin, yMax, color, dash) {
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.setLineDash(dash || []);
    ctx.beginPath();
    xs.forEach((x, i) => {
      const px = box.x + (x / xMax) * box.w;
      const py = box.y + box.h - ((Math.min(yMax, Math.max(yMin, ys[i])) - yMin) / (yMax - yMin)) * box.h;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.stroke(); ctx.setLineDash([]);
  }

  function draw(canvas, res) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const xMax = res.scn.tEnd;
    const top = { x: 70, y: 20, w: 800, h: 270 }, bot = { x: 70, y: 345, w: 800, h: 120 };
    const tMax = res.scn.r0 > 40 ? 50 : 35;
    axes(ctx, top, xMax, 20, tMax, 5, "", "Temperature [°C]");
    axes(ctx, bot, xMax, 0, 5, 1, "Time [s]", "Control signal [V]");
    line(ctx, top, res.t, res.r, xMax, 20, tMax, COLORS.r, [8, 5]);
    line(ctx, top, res.t, res.y, xMax, 20, tMax, COLORS.y);
    line(ctx, bot, res.t, res.u, xMax, 0, 5, COLORS.u);
    ctx.font = "15px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillStyle = COLORS.y; ctx.fillText("temperature", top.x + 12, top.y + 14);
    ctx.fillStyle = COLORS.r; ctx.fillText("target", top.x + 120, top.y + 14);
  }

  function kpis(res, kind) {
    const f = (v, d, unit) => `${v.toFixed(d)}${unit}`;
    const tile = (label, val) => `<div>${label}<b>${val}</b></div>`;
    if (kind === "step") {
      const os = res.m.yMax > res.scn.r1 ? ((res.m.yMax - res.scn.r1) / (res.scn.r1 - res.scn.r0)) * 100 : 0;
      return tile("Overshoot", f(os, 1, " %")) + tile("Settling (2 %)", f(res.m.lastOut - res.scn.tStep, 1, " s")) +
        tile("IAE", f(res.m.iae, 1, " °C·s")) + tile("Final signal", f(res.uEnd, 3, " V"));
    }
    return tile("Before the drop", f(res.m.yBefore, 2, " °C")) + tile("Lowest after drop", f(res.m.yMinAfter, 2, " °C")) +
      tile("Within 0.5 °C after", res.m.tWithin === null ? "not reached" : f(res.m.tWithin, 1, " s")) + tile("Final signal", f(res.uEnd, 3, " V"));
  }

  window.AirSim = { simulate, REF };   // exposed so the numbers can be checked from the console

  const canvas = document.getElementById("sim-canvas");
  if (!canvas) return;
  const $ = (id) => document.getElementById(id);

  function update() {
    const kind = document.querySelector("input[name=scn]:checked").value;
    const Kp = +$("kp").value, Ti = +$("ti").value;
    $("kp-o").textContent = Kp.toFixed(2);
    $("ti-o").textContent = Ti.toFixed(1);
    const res = simulate(kind, Kp, Ti, $("aw").checked);
    draw(canvas, res);
    $("sim-kpis").innerHTML = kpis(res, kind);
  }
  ["kp", "ti", "aw"].forEach((id) => $(id).addEventListener("input", update));
  document.querySelectorAll("input[name=scn]").forEach((el) => el.addEventListener("change", update));
  $("sim-reset").addEventListener("click", () => {
    $("kp").value = REF.Kp; $("ti").value = REF.Ti; $("aw").checked = true; update();
  });
  update();
})();

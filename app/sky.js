// The sky is the chart: left to right is time, higher is less error. It gets light as the night goes on.
const STOPS = [
  [0, ["#081322", "#10263d", "#1d3f57"]],
  [0.55, ["#0a1830", "#1b3354", "#3d5672"]],
  [0.82, ["#1b2c52", "#5a5178", "#d08579"]],
  [1, ["#4f86ab", "#f0b48c", "#ffe0a6"]],
];
const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
function colours(p) {
  const at = Math.max(1, STOPS.findIndex(([stop]) => stop >= p));
  const [[p0, a], [p1, b]] = [STOPS[at - 1], STOPS[at]];
  return a.map((hex, i) => `rgb(${mix(rgb(hex), rgb(b[i]), (p - p0) / (p1 - p0)).join()})`);
}
// Small shops along the horizon: [width, height, windows, awning]
const SHOPS = [[90, 46, 2, 1], [60, 72, 2, 0], [120, 40, 3, 1], [74, 58, 2, 1], [52, 88, 1, 0], [110, 50, 3, 1], [84, 64, 2, 0], [66, 42, 1, 1]];
const dust = Array.from({ length: 170 }, (_, i) => [(i * 0.61803) % 1, ((i * 0.7548) % 1) ** 1.4, 0.4 + ((i * 0.3247) % 1), i]);

export function sky(canvas, { onPick } = {}) {
  const pen = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let state = { p: 0, stars: [], line: true, low: 12, high: 22, area: [0.07, 0.93, 0.18, 0.7] }, w = 0, h = 0, frame = 0, mouse = [0.5, 0.5], hover = null, shown = 0;
  const born = new Map();

  // The best scores are close together, so the top of the scale is stretched. Higher is always better.
  const place = (star) => {
    const [left, right, top, bottom] = w < 700 ? [0.08, 0.92, state.area[2], state.area[3]] : state.area;
    const down = Math.sqrt(Math.min(1, Math.max(0, (state.high - star.y) / (state.high - state.low))));
    return [w * (left + star.x * (right - left)), h * (top + down * (bottom - top))];
  };
  function size() {
    const box = canvas.getBoundingClientRect(), ratio = Math.min(2, devicePixelRatio || 1);
    w = box.width; h = box.height;
    canvas.width = w * ratio; canvas.height = h * ratio;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  function glow(x, y, r, colour, strength) {
    const g = pen.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${colour},${strength})`); g.addColorStop(1, `rgba(${colour},0)`);
    pen.fillStyle = g; pen.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  function ground(p, time) {
    const y = h - 44;
    const dark = `rgb(${mix([6, 14, 25], [58, 63, 84], Math.max(0, (p - 0.6) / 0.4)).join()})`;
    pen.fillStyle = dark; pen.fillRect(0, y, w, h - y);
    let x = -30 - (mouse[0] - 0.5) * 14;
    for (let i = 0; x < w + 60; i += 1) {
      const [sw, sh, windows, awning] = SHOPS[i % SHOPS.length], top = y - sh * Math.min(1, h / 520);
      pen.fillStyle = dark; pen.fillRect(x, top, sw, y - top + 1);
      const on = (i * 7 + 3) % 5 < 2 + 3 * Math.max(0, p - 0.85) / 0.15;
      for (let k = 0; k < windows; k += 1) {
        const left = x + (sw / windows) * k + 8;
        pen.fillStyle = on ? `rgba(255,205,130,${0.62 + 0.1 * Math.sin(time / 900 + i * 2 + k)})` : "rgba(140,170,200,.10)";
        pen.fillRect(left, y - 24, sw / windows - 16, 17);
      }
      if (awning) {
        for (let k = 0; k * 10 < sw - 8; k += 1) { pen.fillStyle = k % 2 ? "rgba(240,150,110,.55)" : "rgba(255,226,176,.5)"; pen.fillRect(x + 4 + k * 10, y - 32, 10, 5); }
      }
      x += sw + 14 + (i % 3) * 16;
    }
  }
  function star(item, time) {
    const [x, y] = place(item);
    if (!born.has(item.id)) born.set(item.id, time);
    const age = calm.matches ? 1 : Math.min(1, (time - born.get(item.id)) / 900);
    const chosen = item.id === state.chosen || item.id === hover;
    if (item.won) {
      glow(x, y, 46 * (0.6 + age * 0.4 + 0.08 * Math.sin(time / 500)), "255,214,140", 0.75);
      if (age < 1) { pen.strokeStyle = `rgba(255,226,176,${1 - age})`; pen.lineWidth = 2; pen.beginPath(); pen.arc(x, y, 90 * age, 0, 7); pen.stroke(); }
    }
    const r = (item.won ? 6 : 3.4) * (0.4 + 0.6 * age) * (chosen ? 1.5 : 1);
    pen.fillStyle = item.won ? "#ffe2b0" : state.p > 0.9 ? "#17304a" : "#b9cfe0";
    pen.beginPath(); pen.arc(x, y, r, 0, 7); pen.fill();
    if (item.ring || chosen) { pen.strokeStyle = item.won ? "#ffe2b0" : pen.fillStyle; pen.lineWidth = 1.4; pen.beginPath(); pen.arc(x, y, r + 5, 0, 7); pen.stroke(); }
    if (item.won || chosen) {
      pen.font = '500 11px "Martian Mono", monospace'; pen.textAlign = x > w - 110 ? "right" : "left";
      pen.fillStyle = state.p > 0.9 ? "#10263d" : "#ffeccb";
      pen.fillText(item.label, x + (x > w - 110 ? -14 : 14), y - 12);
    }
  }
  function draw(time) {
    frame = requestAnimationFrame(draw);
    if (document.hidden || !w) return;
    shown += (state.p - shown) * (calm.matches ? 1 : 0.06);
    const p = Math.min(1, Math.max(0, shown)), [a, b, c] = colours(p);
    const g = pen.createLinearGradient(0, 0, 0, h - 44);
    g.addColorStop(0, a); g.addColorStop(0.62, b); g.addColorStop(1, c);
    pen.fillStyle = g; pen.fillRect(0, 0, w, h);
    const night = 1 - Math.max(0, (p - 0.6) / 0.4);
    for (const [dx, dy, s, i] of dust) {
      pen.fillStyle = `rgba(214,230,244,${night * (0.2 + 0.25 * Math.abs(Math.sin(time / 1700 + i)))})`;
      pen.fillRect(dx * w + (mouse[0] - 0.5) * s * -14, dy * h * 0.72 + (mouse[1] - 0.5) * s * -8, s * 1.5, s * 1.5);
    }
    if (p > 0.55) {
      const rise = (p - 0.55) / 0.45, y = h * (1.02 - 0.4 * rise), x = w * 0.62;
      glow(x, y, h * 0.75, "255,190,120", 0.55 * rise);
      pen.fillStyle = "#fff0cc"; pen.beginPath(); pen.arc(x, y, h * 0.085, 0, 7); pen.fill();
    }
    if (state.line) {
      const won = state.stars.filter((s) => s.won);
      pen.strokeStyle = p > 0.9 ? "rgba(23,48,74,.75)" : "rgba(255,226,176,.7)"; pen.lineWidth = 1.5; pen.setLineDash([2, 5]); pen.beginPath();
      won.forEach((s, i) => { const [x, y] = place(s); if (i) pen.lineTo(x, y); else pen.moveTo(x, y); });
      pen.stroke(); pen.setLineDash([]);
    }
    ground(p, time);
    state.stars.forEach((s) => star(s, time));
  }
  const near = (event) => {
    const box = canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
    mouse = [x / w, y / h];
    const close = state.stars.map((s) => { const [a, b] = place(s); return [Math.hypot(a - x, b - y), s.id]; }).sort((a, b) => a[0] - b[0])[0];
    return close && close[0] < 26 ? close[1] : null;
  };
  canvas.addEventListener("pointermove", (event) => { hover = near(event); canvas.style.cursor = hover ? "pointer" : ""; });
  canvas.addEventListener("click", (event) => { const id = near(event); if (id) onPick?.(id); });
  const watch = new ResizeObserver(size);
  watch.observe(canvas); size(); frame = requestAnimationFrame(draw);
  return {
    set(next) {
      state = { ...state, ...next };
      const ids = new Set(state.stars.map((s) => s.id));
      for (const id of born.keys()) if (!ids.has(id)) born.delete(id);
    },
    jump(p) { shown = p; state.p = p; },
    stop() { cancelAnimationFrame(frame); watch.disconnect(); },
  };
}

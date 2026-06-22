import { useEffect, useRef, useCallback } from "react";

// ── helpers ──
function rand(min, max) { return min + Math.random() * (max - min); }
function randInt(min, max) { return Math.floor(rand(min, max + 1)); }
function lerp(a, b, t) { return a + (b - a) * t; }

function createParticle(w, h) {
  const cx = w / 2;
  const cy = h * 0.38;
  const angle = rand(0, Math.PI * 2);
  const dist = rand(50, 260);
  return {
    x: cx + Math.cos(angle) * dist,
    y: cy - Math.sin(angle) * dist * 0.65,
    baseX: cx + Math.cos(angle) * dist,
    baseY: cy - Math.sin(angle) * dist * 0.65,
    r: rand(1.2, 3.2),
    alpha: rand(0.18, 0.6),
    speed: rand(0.3, 1.2),
    phase: rand(0, Math.PI * 2),
    driftY: rand(-0.5, 0.1),
    hue: Math.random() < 0.45 ? 38 : Math.random() < 0.5 ? 120 : 48,
  };
}

function generateTree(w, h) {
  const cx = w / 2;
  const trunkBase = h - 30;
  const trunkTop = h * 0.40;
  const all = [];

  all.push({ x1: cx, y1: trunkBase, x2: cx, y2: trunkTop, w: 15, lvl: 0 });

  const mains = [
    { a: -0.42, len: h * 0.23, w: 8.5 },
    { a: -0.18, len: h * 0.27, w: 9.5 },
    { a: 0.00, len: h * 0.30, w: 10 },
    { a: 0.20, len: h * 0.26, w: 9 },
    { a: 0.44, len: h * 0.21, w: 7.5 },
  ];

  const endpoints = [];

  for (const m of mains) {
    const ex = cx + Math.sin(m.a) * m.len;
    const ey = trunkTop - Math.cos(m.a) * m.len;
    all.push({ x1: cx, y1: trunkTop, x2: ex, y2: ey, w: m.w, lvl: 1 });
    endpoints.push({ x: ex, y: ey, w: m.w });

    const sc = randInt(2, 4);
    for (let i = 0; i < sc; i++) {
      const t = 0.35 + i * (0.5 / Math.max(1, sc - 1));
      const bx = lerp(cx, ex, t);
      const by = lerp(trunkTop, ey, t);
      const sa = m.a + rand(-0.35, 0.35);
      const sl = rand(m.len * 0.28, m.len * 0.50);
      const sx = bx + Math.sin(sa) * sl;
      const sy = by - Math.cos(sa) * sl;
      all.push({ x1: bx, y1: by, x2: sx, y2: sy, w: m.w * rand(0.30, 0.52), lvl: 2 });
      endpoints.push({ x: sx, y: sy, w: m.w * 0.32 });

      const tc = randInt(1, 3);
      for (let j = 0; j < tc; j++) {
        const tt = rand(0.25, 0.75);
        const tx = lerp(bx, sx, tt);
        const ty = lerp(by, sy, tt);
        const ta = sa + rand(-0.5, 0.5);
        const tl = rand(12, 35);
        all.push({ x1: tx, y1: ty, x2: tx + Math.sin(ta) * tl, y2: ty - Math.cos(ta) * tl, w: rand(1.2, 2.6), lvl: 3 });
        endpoints.push({ x: tx + Math.sin(ta) * tl, y: ty - Math.cos(ta) * tl, w: 1.5 });
      }
    }
  }

  return { branches: all, endpoints };
}

export default function TreeCanvas({
  dataBranches = [],
  fruitCounts = new Map(),
  activeBranchId = null,
  onBranchClick = () => {},
  onBlankClick = () => {},
  onBranchPositions = () => {},
  style = {},
}) {
  const canvasRef = useRef(null);
  const raf = useRef(null);
  const particles = useRef([]);
  const treeData = useRef(null);
  const time = useRef(0);
  const dims = useRef({ w: 0, h: 0 });
  const lastPosEmit = useRef(0);

  const draw = useCallback(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext("2d");
    const { w, h } = dims.current;
    const t = time.current;

    ctx.clearRect(0, 0, w, h);

    // sky gradient
    const sky = ctx.createRadialGradient(w / 2, h * 0.32, 40, w / 2, h * 0.55, h * 1.4);
    sky.addColorStop(0, "rgba(255,248,226,0.55)");
    sky.addColorStop(0.5, "rgba(240,228,200,0.22)");
    sky.addColorStop(1, "rgba(218,205,180,0.06)");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    if (!treeData.current) {
      treeData.current = generateTree(w, h);
      particles.current = Array.from({ length: 55 }, () => createParticle(w, h));
    }
    const td = treeData.current;

    // ambient halo
    const halo = ctx.createRadialGradient(w / 2, h * 0.30, 30, w / 2, h * 0.42, h * 0.82);
    halo.addColorStop(0, "rgba(228,200,115,0.16)");
    halo.addColorStop(0.5, "rgba(170,190,110,0.08)");
    halo.addColorStop(1, "transparent");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    // draw branches
    const sorted = [...td.branches].sort((a, b) => a.lvl - b.lvl);
    for (const b of sorted) {
      const sw = b.lvl > 0 ? Math.sin(t * 0.6 + b.x1 * 0.012) * (b.lvl * 1.3) : 0;
      const x2 = b.x2 + sw;
      const y2 = b.y2 + Math.cos(t * 0.5 + b.x1 * 0.01) * (b.lvl * 0.55);
      const mx = (b.x1 + x2) / 2 + sw * 0.5;
      const my = (b.y1 + y2) / 2 - b.w * 0.55;

      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.lineWidth = b.w;
      ctx.lineCap = "round";
      const barkAlpha = [0.88, 0.78, 0.62, 0.46][b.lvl] || 0.40;
      ctx.strokeStyle = `rgba(88,58,33,${barkAlpha})`;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.lineWidth = b.w * 0.25;
      ctx.strokeStyle = `rgba(205,175,125,${0.10 + b.lvl * 0.02})`;
      ctx.stroke();
    }

    // foliage
    const fol = td.endpoints;
    const cx = w / 2;
    const tt = h * 0.40;
    const extra = [];
    for (let i = 0; i < 35; i++) {
      extra.push({
        x: cx + (Math.sin(i * 2.7) * w * 0.28),
        y: tt - (Math.abs(Math.cos(i * 1.9)) * h * 0.28) - rand(0, 20),
        w: rand(2, 5),
      });
    }
    const allFol = [...fol, ...extra];

    // glow halos
    for (let i = 0; i < Math.min(15, allFol.length); i++) {
      const fp = allFol[i];
      const grad = ctx.createRadialGradient(fp.x, fp.y, 8, fp.x, fp.y, rand(45, 80));
      grad.addColorStop(0, "rgba(225,195,105,0.13)");
      grad.addColorStop(0.6, "rgba(200,180,100,0.04)");
      grad.addColorStop(1, "transparent");
      ctx.beginPath();
      ctx.arc(fp.x, fp.y, rand(45, 80), 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // leaf clusters
    for (let i = 0; i < allFol.length; i++) {
      const fp = allFol[i];
      const hueBase = 92 + (i % 7) * 6;
      const size = 12 + fp.w * 4.5;
      const n = 4 + (i % 5);
      for (let j = 0; j < n; j++) {
        const ox = Math.sin(j * 2.4 + i * 0.7) * size * 0.48;
        const oy = Math.cos(j * 1.7 + i * 0.6) * size * 0.38;
        const r = size * (0.32 + (j % 3) * 0.16);
        const alpha = j < 3 ? 0.48 + j * 0.10 : 0.20 + j * 0.05;
        const h = hueBase + (j % 3) * 8 - 5;
        ctx.beginPath();
        ctx.arc(fp.x + ox, fp.y + oy, r, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${h}, 48%, ${28 + (j % 3) * 6}%, ${alpha})`;
        ctx.fill();
      }
      if (i % 3 === 0) {
        ctx.beginPath();
        ctx.arc(fp.x + (Math.sin(i * 3.1) * 8), fp.y + (Math.cos(i * 2.4) * 6), rand(1.5, 3.5), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(238,205,100,${rand(0.25,0.50)})`;
        ctx.fill();
      }
    }

    // particles
    for (const p of particles.current) {
      p.x = p.baseX + Math.sin(t * p.speed * 0.7 + p.phase) * 22;
      p.y = p.baseY + Math.cos(t * p.speed * 0.5 + p.phase) * 16 - t * p.driftY * 0.25;
      p.alpha = 0.20 + Math.sin(t * p.speed + p.phase) * 0.20 + 0.22;

      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.2);
      glow.addColorStop(0, `hsla(${p.hue}, 78%, 68%, ${p.alpha})`);
      glow.addColorStop(0.5, `hsla(${p.hue}, 65%, 50%, ${p.alpha * 0.4})`);
      glow.addColorStop(1, "transparent");
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 3.2, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,252,240,${Math.min(0.9, p.alpha + 0.18)})`;
      ctx.fill();

      if (p.y < -25) p.y = h + 25;
      if (p.y > h + 25) p.y = -25;
    }

    // data branch indicators + positions
    const positions = [];
    if (dataBranches.length > 0) {
      const mainEnds = td.branches.filter(b => b.lvl === 1);
      dataBranches.forEach((db, idx) => {
        const mi = idx % mainEnds.length;
        const mb = mainEnds[mi];
        const fc = fruitCounts.get(db.id) || 0;
        const isActive = db.id === activeBranchId;
        const bx = mb.x2 + Math.sin(t * 0.6 + idx) * 6;
        const by = mb.y2 + Math.cos(t * 0.5 + idx) * 4;

        positions.push({ id: db.id, x: bx, y: by, w, h });

        const rg = ctx.createRadialGradient(bx, by, 6, bx, by, 38);
        rg.addColorStop(0, isActive ? "rgba(235,200,100,0.40)" : "rgba(190,210,130,0.16)");
        rg.addColorStop(1, "transparent");
        ctx.beginPath();
        ctx.arc(bx, by, 38, 0, Math.PI * 2);
        ctx.fillStyle = rg;
        ctx.fill();

        const dc = Math.min(fc, 9);
        for (let d = 0; d < dc; d++) {
          const angle = (d / dc) * Math.PI * 2 + t * 0.25;
          const dist = 20 + d * 3;
          const dx = bx + Math.cos(angle) * dist;
          const dy = by + Math.sin(angle) * dist * 0.5;
          const warm = d % 2 === 0;
          ctx.beginPath();
          ctx.arc(dx, dy, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = warm ? "rgba(242,178,95,0.68)" : "rgba(127,179,201,0.62)";
          ctx.fill();
          const fg = ctx.createRadialGradient(dx, dy, 0, dx, dy, 6);
          fg.addColorStop(0, warm ? "rgba(242,178,95,0.35)" : "rgba(127,179,201,0.30)");
          fg.addColorStop(1, "transparent");
          ctx.beginPath();
          ctx.arc(dx, dy, 6, 0, Math.PI * 2);
          ctx.fillStyle = fg;
          ctx.fill();
        }
      });
    }

    // emit positions throttled
    if (t - lastPosEmit.current > 0.1) {
      lastPosEmit.current = t;
      onBranchPositions(positions);
    }

    time.current += 0.016;
    raf.current = requestAnimationFrame(draw);
  }, [dataBranches, fruitCounts, activeBranchId, onBranchPositions]);

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const parent = cvs.parentElement;
    if (!parent) return;

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = rect.width;
      const h = Math.max(560, rect.height || 560);
      cvs.width = w * dpr;
      cvs.height = h * dpr;
      cvs.style.width = w + "px";
      cvs.style.height = h + "px";
      cvs.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
      dims.current = { w, h };
      treeData.current = null;
      particles.current = [];
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    raf.current = requestAnimationFrame(draw);

    return () => {
      ro.disconnect();
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [draw]);

  const handleClick = (e) => {
    let hit = false;
    const cvs = canvasRef.current;
    if (!cvs) return;
    const rect = cvs.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    for (const db of dataBranches) {
      const pos = db._canvasPos;
      if (!pos) continue;
      if (Math.hypot(x - pos.x, y - pos.y) < 44) {
        onBranchClick(db.id);
        hit = true;
        return;
      }
    }
    if (!hit) onBlankClick(e);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        cursor: "pointer",
        ...style,
      }}
    />
  );
}

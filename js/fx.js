// Effets visuels : intro en particules, particules d'ambiance de l'accueil, easter egg.
// Tout est dessiné sur <canvas>, sans librairie. Désactivé si l'utilisateur demande moins d'animations.

const TAU = Math.PI * 2;
// Couleurs des tokens du design (--purple en version claire pour rester lisible sur fond sombre).
const COLORS = ["#a78bfa", "#10b981", "#ef4444", "#f59e0b"];

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const rand = (min, max) => min + Math.random() * (max - min);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const clamp01 = t => Math.min(1, Math.max(0, t));

function fitCanvas(canvas, width, height) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

// ============================================================ ambiance (accueil)

const ambient = { canvas: null, ctx: null, w: 0, h: 0, parts: [], active: false, raf: 0, last: 0, pointer: null };

export function initAmbient(canvas) {
  ambient.canvas = canvas;
  const resize = () => {
    const box = canvas.parentElement.getBoundingClientRect();
    ambient.w = box.width;
    ambient.h = box.height;
    ambient.ctx = fitCanvas(canvas, box.width, box.height);
    const target = Math.round(Math.min(80, Math.max(36, (box.width * Math.min(box.height, 900)) / 5500)));
    let count = ambient.parts.filter(p => !p.life).length;
    while (count++ < target) ambient.parts.push(newAmbientParticle(true));
  };
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();

  const local = e => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  window.addEventListener("pointermove", e => {
    if (ambient.active) ambient.pointer = local(e);
  });
  const release = () => (ambient.pointer = null);
  window.addEventListener("pointerup", e => e.pointerType === "touch" && release());
  window.addEventListener("pointercancel", release);
  document.documentElement.addEventListener("pointerleave", release);
  // Un toucher / clic sur l'accueil fait jaillir quelques particules.
  window.addEventListener("pointerdown", e => {
    if (!ambient.active || prefersReducedMotion()) return;
    const { x, y } = local(e);
    for (let i = 0; i < 14; i++) {
      const a = rand(0, TAU);
      const speed = rand(60, 220);
      ambient.parts.push({
        x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        r: rand(1.5, 3.5), a: 0.9, c: pick(COLORS), phase: 0, freq: 0, drift: 0, rise: 0, life: 1
      });
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) kick();
  });
}

function newAmbientParticle(anywhere) {
  return {
    x: rand(0, ambient.w || 400),
    y: anywhere ? rand(0, ambient.h || 800) : (ambient.h || 800) + 10,
    vx: 0,
    vy: 0,
    r: rand(1.3, 3.4),
    a: rand(0.4, 0.9),
    c: pick(COLORS),
    phase: rand(0, TAU),
    freq: rand(0.4, 1.2),
    drift: rand(6, 18),
    rise: rand(8, 26),
    life: 0
  };
}

export function setAmbient(active) {
  ambient.active = active;
  if (!active) ambient.pointer = null;
  kick();
}

function kick() {
  if (ambient.active && !ambient.raf && !document.hidden && !prefersReducedMotion() && ambient.ctx) {
    ambient.last = performance.now();
    ambient.raf = requestAnimationFrame(ambientFrame);
  }
}

function ambientFrame(now) {
  ambient.raf = 0;
  if (!ambient.active || document.hidden) {
    if (ambient.ctx) ambient.ctx.clearRect(0, 0, ambient.w, ambient.h);
    return;
  }
  const dt = Math.min(0.05, (now - ambient.last) / 1000);
  ambient.last = now;
  const { ctx, parts, pointer } = ambient;
  ctx.clearRect(0, 0, ambient.w, ambient.h);

  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (p.life) {
      // particule d'éclat : elle ralentit puis disparaît
      p.life -= dt * 1.1;
      if (p.life <= 0) {
        parts.splice(i, 1);
        continue;
      }
      p.vx *= 1 - dt * 3;
      p.vy *= 1 - dt * 3;
    } else {
      p.y -= p.rise * dt;
      p.x += Math.sin(p.phase + now / 1000 * p.freq) * p.drift * dt;
      if (p.y < -10) Object.assign(p, newAmbientParticle(false), { x: rand(0, ambient.w) });
      if (pointer) {
        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 120 * 120 && d2 > 1) {
          const d = Math.sqrt(d2);
          const push = (1 - d / 120) * 240;
          p.vx += (dx / d) * push * dt * 6;
          p.vy += (dy / d) * push * dt * 6;
        }
      }
      p.vx *= 1 - dt * 2.5;
      p.vy *= 1 - dt * 2.5;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    ctx.globalAlpha = p.life ? Math.max(0, p.life) * p.a : p.a;
    ctx.fillStyle = p.c;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ambient.raf = requestAnimationFrame(ambientFrame);
}

// ================================================================ intro

function loadLogo() {
  return new Promise(resolve => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 3000); // pas de logo à temps : on écrit le titre en texte
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = "assets/logo.png";
  });
}

// Les particules arrivent de toutes parts, dessinent le logo avec ses vraies couleurs, puis éclatent et révèlent l'accueil.
// Un toucher, un clic ou une touche passe l'intro. Résout quand l'overlay a disparu.
export function playIntro() {
  if (prefersReducedMotion()) return Promise.resolve();
  return loadLogo().then(logo => new Promise(resolve => runIntro(logo, resolve)));
}

function runIntro(logo, resolve) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const canvas = document.createElement("canvas");
  canvas.className = "fx-overlay";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const ctx = fitCanvas(canvas, w, h);

  // 1. On dessine le logo sur un canevas invisible et on en relève les points (position + couleur).
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const octx = off.getContext("2d", { willReadFrequently: true });
  const family = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
  const centerY = h * 0.46;
  let subtitleY;
  let subtitleSize;

  if (logo) {
    const scale = Math.min((w * 0.92) / logo.naturalWidth, (h * 0.5) / logo.naturalHeight);
    const dw = logo.naturalWidth * scale;
    const dh = logo.naturalHeight * scale;
    octx.drawImage(logo, (w - dw) / 2, centerY - dh / 2, dw, dh);
    subtitleY = centerY + dh / 2 + 30;
    subtitleSize = Math.max(13, dw * 0.04);
  } else {
    let size = Math.min(w * 0.22, 96);
    octx.font = `900 ${size}px ${family}`;
    const widest = Math.max(octx.measureText("TIÉ PAS").width, octx.measureText("MENTEUSE ?").width);
    if (widest > w * 0.86) size *= (w * 0.86) / widest;
    octx.font = `900 ${size}px ${family}`;
    octx.fillStyle = "#fff";
    octx.textAlign = "center";
    octx.textBaseline = "middle";
    octx.fillText("TIÉ PAS", w / 2, centerY - size * 0.55);
    octx.fillText("MENTEUSE ?", w / 2, centerY + size * 0.55);
    subtitleY = centerY + size * 1.4;
    subtitleSize = Math.max(13, size * 0.19);
  }

  const data = octx.getImageData(0, 0, w, h).data;
  let step = Math.max(3, Math.round(w / 130));
  let targets = [];
  do {
    targets = [];
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4;
        if (data[i + 3] > 140) targets.push([x, y, data[i], data[i + 1], data[i + 2]]);
      }
    }
    step++;
  } while (targets.length > 3200);
  const cell = step - 1; // pas de la grille retenue
  const dot = Math.max(2, cell * 0.85);

  // 2. Chaque particule part d'un bord de l'écran et rejoint sa place.
  const reach = Math.hypot(w, h) * 0.6;
  const parts = targets.map(([tx, ty, r, g, b]) => {
    const a = rand(0, TAU);
    return {
      sx: w / 2 + Math.cos(a) * reach,
      sy: h / 2 + Math.sin(a) * reach,
      tx, ty,
      delay: rand(0, 0.55),
      c: `rgb(${r},${g},${b})`,
      vx: 0, vy: 0
    };
  });

  const GATHER = 1.5;
  const HOLD_UNTIL = 2.4;
  const END = 3.2;
  let start = performance.now();
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    cleanup();
    canvas.classList.add("fade");
    setTimeout(() => {
      canvas.remove();
      resolve();
    }, 450);
  };
  const skip = () => {
    const t = (performance.now() - start) / 1000;
    if (t < HOLD_UNTIL) start -= (HOLD_UNTIL - t) * 1000; // saute directement à l'éclatement
  };
  const cleanup = () => {
    window.removeEventListener("pointerdown", skip);
    window.removeEventListener("keydown", skip);
  };
  window.addEventListener("pointerdown", skip);
  window.addEventListener("keydown", skip);
  canvas.style.cursor = "pointer";

  let exploded = false;
  const frame = now => {
    if (finished) return;
    const t = (now - start) / 1000;
    ctx.clearRect(0, 0, w, h);

    if (t >= HOLD_UNTIL && !exploded) {
      exploded = true;
      parts.forEach(p => {
        const dx = p.tx - w / 2;
        const dy = p.ty - centerY;
        const d = Math.hypot(dx, dy) || 1;
        const speed = rand(120, 520);
        p.vx = (dx / d) * speed + rand(-60, 60);
        p.vy = (dy / d) * speed + rand(-60, 60) - 80;
        p.ex = p.x ?? p.tx; // on éclate depuis la position atteinte
        p.ey = p.y ?? p.ty;
      });
    }

    const fadeOut = clamp01((t - HOLD_UNTIL) / (END - HOLD_UNTIL));
    for (const p of parts) {
      let x;
      let y;
      if (!exploded) {
        const k = easeOutCubic(clamp01((t - p.delay) / (GATHER - p.delay + 0.2)));
        x = p.sx + (p.tx - p.sx) * k;
        y = p.sy + (p.ty - p.sy) * k;
      } else {
        const dtE = t - HOLD_UNTIL;
        x = p.ex + p.vx * dtE;
        y = p.ey + p.vy * dtE + 220 * dtE * dtE; // un peu de gravité
      }
      p.x = x;
      p.y = y;
      ctx.globalAlpha = exploded ? 1 - easeInOut(fadeOut) : 1;
      ctx.fillStyle = p.c;
      ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
    }

    // sous-titre qui apparaît quand le logo est formé
    const sub = clamp01((t - 1.3) / 0.5) * (1 - clamp01((t - HOLD_UNTIL) / 0.4));
    if (sub > 0) {
      ctx.globalAlpha = sub;
      ctx.fillStyle = "#f4f4f8";
      ctx.font = `600 ${subtitleSize}px ${family}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("LE PROCÈS DE L'ABSURDE", w / 2, subtitleY);
    }
    ctx.globalAlpha = 1;

    if (t >= END) return finish();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ============================================================ easter egg

// 5 appuis rapides sur le logo : « OBJECTION ! » et une pluie de marteaux et de mèmes.
let eggRunning = false;
export function objection() {
  if (eggRunning || prefersReducedMotion()) return false;
  eggRunning = true;

  const stamp = document.createElement("div");
  stamp.className = "objection";
  stamp.setAttribute("role", "status");
  stamp.textContent = "OBJECTION !";
  const canvas = document.createElement("canvas");
  canvas.className = "fx-egg";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas, stamp);

  const w = window.innerWidth;
  const h = window.innerHeight;
  const ctx = fitCanvas(canvas, w, h);
  const glyphs = ["🔨", "⚖️", "🐸", "😱", "🧑‍⚖️", "💥", "🤡"];
  const parts = Array.from({ length: Math.min(70, Math.round(w / 6)) }, () => ({
    x: rand(0, w),
    y: rand(-h * 0.6, -20),
    vx: rand(-60, 60),
    vy: rand(60, 240),
    rot: rand(0, TAU),
    vr: rand(-4, 4),
    size: rand(22, 44),
    g: pick(glyphs)
  }));
  if (navigator.vibrate) navigator.vibrate([40, 50, 40]);

  const DURATION = 3.4;
  const t0 = performance.now();
  let prev = t0;
  const frame = now => {
    const t = (now - t0) / 1000;
    const last = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    ctx.clearRect(0, 0, w, h);
    for (const p of parts) {
      p.vy += 520 * last;
      p.x += p.vx * last;
      p.y += p.vy * last;
      p.rot += p.vr * last;
      if (p.y > h - p.size / 2 && p.vy > 0) {
        p.y = h - p.size / 2;
        p.vy *= -0.45; // rebond
        p.vx *= 0.8;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = 1 - clamp01((t - (DURATION - 0.8)) / 0.8);
      ctx.font = `${p.size}px serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(p.g, 0, 0);
      ctx.restore();
    }
    if (t < DURATION) requestAnimationFrame(frame);
    else {
      canvas.remove();
      stamp.remove();
      eggRunning = false;
    }
  };
  requestAnimationFrame(frame);
  setTimeout(() => stamp.classList.add("out"), (DURATION - 0.6) * 1000);
  return true;
}

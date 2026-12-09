/* ==========================================================================
   Jarvis 3D Particle Core — Local Interactive Canvas Renderer
   Faithful 520-particle Fibonacci sphere from src/lib/jarvis-core.tsx,
   supporting both Obsidian Nex (#F28B54/#FFAB78) and Aurora (#0088FF/#B888FF).
   ========================================================================== */

(function () {
  const PARTICLE_COUNT = 520;
  const PARTICLES = Array.from({ length: PARTICLE_COUNT }, (_, i) => {
    const y = 1 - (i / (PARTICLE_COUNT - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * 2.399963229728653;
    return {
      ux: Math.cos(theta) * r,
      uy: y,
      uz: Math.sin(theta) * r,
      band: 2 + (i % 18),
      spark: i % 37 === 0,
      jitter: ((i * 9301 + 49297) % 233280) / 233280,
    };
  });

  function surfaceNoise(x, y, z, t) {
    const n1 = Math.sin(x * 3.4 + t * 1.15) * Math.cos(y * 3.2 - t * 0.9) * Math.sin(z * 3.1 + t * 0.8);
    const n2 = Math.sin((x + y) * 5.6 - t * 1.7) * Math.cos((y - z) * 5.3 + t * 1.35) * 0.5;
    const n3 = Math.cos(z * 7.8 + x * 4.2 + t * 2.1) * 0.28;
    return n1 + n2 + n3;
  }

  const PALETTES = {
    obsidian: {
      core: [242, 139, 84],
      rim: [255, 171, 120],
    },
    aurora: {
      core: [0, 136, 255],
      rim: [190, 148, 255],
    },
    sent: {
      core: [39, 201, 63],
      rim: [134, 239, 172],
    },
    error: {
      core: [248, 113, 113],
      rim: [254, 202, 202],
    },
  };

  function mountJarvis(canvas) {
    const size = parseInt(canvas.dataset.size || "48", 10);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    canvas.style.display = "block";
    canvas.style.flexShrink = "0";

    const state = {
      phase: canvas.dataset.phase || "standby",
      palette: canvas.dataset.palette || (document.documentElement.dataset.theme === "obsidian" ? "obsidian" : "aurora"),
      energy: parseFloat(canvas.dataset.energy || "0"),
      autoSpeak: canvas.dataset.autospeak === "true",
    };

    let smoothLevel = 0.08;
    let colorMix = state.phase === "listening" || state.phase === "transcribing" ? 1 : 0;
    let rotY = Math.random() * Math.PI * 2;
    let rotX = 0.25;
    let noiseTime = Math.random() * 10;
    let lastNow = performance.now();

    function draw(now) {
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;
      const t = now / 1000;
      const p = state.phase;

      let liveVoice = state.energy;
      if (state.autoSpeak || p === "listening") {
        const wave =
          0.32 +
          0.26 * Math.sin(t * 6.4) +
          0.18 * Math.sin(t * 11.7 + 1.3) +
          0.14 * Math.cos(t * 17.2);
        liveVoice = Math.max(state.energy, Math.min(1, Math.max(0.08, wave)));
      }

      const targetColor = p === "listening" || p === "transcribing" || p === "sent" || p === "error" ? 1 : 0;
      colorMix += (targetColor - colorMix) * Math.min(1, dt * 7);

      const targetLevel =
        p === "listening"
          ? liveVoice
          : p === "transcribing"
            ? 0.48
            : p === "sent"
              ? 0.22
              : 0.07;

      smoothLevel += (targetLevel - smoothLevel) * (targetLevel > smoothLevel ? 0.26 : 0.1);

      const spin =
        p === "transcribing"
          ? 0.92
          : p === "listening"
            ? 0.3 + smoothLevel * 0.65
            : 0.16;
      rotY += dt * spin;
      rotX = 0.25 + Math.sin(t * 0.38) * 0.16;

      const noiseSpeed =
        p === "transcribing"
          ? 1.5
          : p === "listening"
            ? 0.8 + smoothLevel * 1.35
            : 0.42;
      noiseTime += dt * noiseSpeed;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const baseR = size * (0.375 + smoothLevel * 0.042);
      const dispAmp =
        p === "listening"
          ? 0.08 + smoothLevel * 0.17
          : p === "transcribing"
            ? 0.125
            : 0.055;

      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const dotBase = size <= 30 ? 0.68 : size <= 48 ? 0.82 : size <= 90 ? 1.08 : 1.32;

      const pal =
        p === "sent"
          ? PALETTES.sent
          : p === "error"
            ? PALETTES.error
            : PALETTES[state.palette] || PALETTES.aurora;

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const pt = PARTICLES[i];
        const binEnergy =
          p === "listening"
            ? Math.max(0, Math.sin(t * 9 + pt.band * 0.7) * 0.5 + 0.5) * smoothLevel
            : 0;

        const n = surfaceNoise(pt.ux, pt.uy, pt.uz, noiseTime);
        const scatter = pt.jitter > 0.9 ? (pt.jitter - 0.9) * (0.7 + smoothLevel * 0.95) : 0;
        const r = baseR * (1 + n * (dispAmp + binEnergy * 0.1) + scatter);

        const x0 = pt.ux * r;
        const y0 = pt.uy * r;
        const z0 = pt.uz * r;

        const x1 = x0 * cosY + z0 * sinY;
        const z1 = -x0 * sinY + z0 * cosY;
        const y2 = y0 * cosX - z1 * sinX;
        const z2 = y0 * sinX + z1 * cosX;

        const sx = cx + x1;
        const sy = cy + y2;

        const normZ = z2 / Math.max(1, baseR);
        const rim = Math.pow(Math.max(0, 1 - Math.abs(normZ)), 1.65);
        const frontBias = (normZ + 1) * 0.5;

        let alpha = 0.08 + frontBias * 0.18 + rim * (0.64 + smoothLevel * 0.34);
        let dotSize = dotBase * (0.65 + rim * 0.58 + frontBias * 0.22);

        if (pt.spark && frontBias > 0.45) {
          const twinkle = 0.65 + 0.35 * Math.sin(t * 5.2 + i);
          alpha = Math.min(1, 0.8 + smoothLevel * 0.2) * twinkle;
          dotSize = dotBase * 1.45;
        }

        if (alpha < 0.05) continue;
        const target = rim > 0.62 ? pal.rim : pal.core;
        const cr = Math.round(255 + (target[0] - 255) * colorMix);
        const cg = Math.round(255 + (target[1] - 255) * colorMix);
        const cb = Math.round(255 + (target[2] - 255) * colorMix);

        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${Math.min(1, alpha).toFixed(3)})`;
        ctx.fillRect(sx - dotSize * 0.5, sy - dotSize * 0.5, dotSize, dotSize);
      }

      ctx.restore();
      requestAnimationFrame(draw);
    }

    requestAnimationFrame(draw);
    canvas._jarvis = state;
    return state;
  }

  function initAll() {
    document.querySelectorAll("canvas[data-jarvis]").forEach((el) => {
      if (!el._jarvis) mountJarvis(el);
    });

    // Live audio meters
    document.querySelectorAll("[data-live-meter]").forEach((meter) => {
      const bars = Array.from(meter.querySelectorAll(".meter-bar"));
      if (!bars.length) return;
      let phase = Math.random() * 10;
      setInterval(() => {
        phase += 0.24;
        const speaking = meter.dataset.speaking !== "false";
        const base = speaking
          ? 0.28 + 0.28 * Math.abs(Math.sin(phase)) + 0.22 * Math.abs(Math.sin(phase * 2.3 + 0.9))
          : 0.05 + 0.05 * Math.abs(Math.sin(phase * 0.7));
        const lit = Math.round(Math.min(1, base) * bars.length);
        bars.forEach((b, idx) => {
          b.classList.toggle("is-lit", idx < lit);
        });
      }, 90);
    });

    // Interactive switches
    document.querySelectorAll(".switch").forEach((sw) => {
      sw.addEventListener("click", () => {
        sw.classList.toggle("is-on");
        sw.setAttribute("aria-checked", sw.classList.contains("is-on") ? "true" : "false");
      });
    });

    // Interactive segmented controls
    document.querySelectorAll(".seg").forEach((seg) => {
      const btns = Array.from(seg.querySelectorAll(".seg-btn"));
      btns.forEach((btn) => {
        btn.addEventListener("click", () => {
          btns.forEach((b) => b.classList.remove("is-active"));
          btn.classList.add("is-active");
        });
      });
    });
  }

  window.NexJarvis = { mountJarvis, initAll };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAll);
  } else {
    initAll();
  }
})();

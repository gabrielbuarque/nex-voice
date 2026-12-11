// Animação de envio: uma bolinha laranja se solta do núcleo Jarvis da ilha, voa em arco
// até o campo de texto e, quando pousa, o texto aparece ali (o Rust cola no `onLand`).
// Só transform/opacity (WAAPI): custo desprezível.

export type Point = { x: number; y: number };

const FLIGHT_MS = 340;
const TRAIL = 6;
const DUST = 9;

// Sobe devagar, acelera e pousa firme: lê como "lançada" e não como arrasto.
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function arc(from: Point, to: Point, steps: number, grow: number): Keyframe[] {
  const ctrl: Point = { x: (from.x + to.x) / 2 + (to.x < from.x ? 50 : -50), y: Math.min(from.y, to.y) - 70 };
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const e = ease(t);
    const x = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * ctrl.x + e * e * to.x;
    const y = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * ctrl.y + e * e * to.y;
    const scale = (t < 0.2 ? 0.5 + t * 2.5 : 1 - (t - 0.2) * 0.35) * grow;
    frames.push({
      offset: t,
      opacity: t < 0.1 ? t / 0.1 : 1,
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`,
    });
  }
  return frames;
}

function landing(layer: HTMLElement, at: Point) {
  const ring = document.createElement("span");
  ring.className = "nex-fly-ring";
  ring.style.left = `${at.x}px`;
  ring.style.top = `${at.y}px`;
  layer.appendChild(ring);
  ring.animate(
    [
      { opacity: 0.6, transform: "translate(-50%, -50%) scale(0.3)" },
      { opacity: 0, transform: "translate(-50%, -50%) scale(2.2)" },
    ],
    { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
  for (let i = 0; i < DUST; i++) {
    const dot = document.createElement("span");
    dot.className = "nex-fly-dust";
    dot.style.left = `${at.x}px`;
    dot.style.top = `${at.y}px`;
    dot.style.background = i % 3 === 0 ? "#ffab78" : i % 3 === 1 ? "#f28b54" : "#d9d7d0";
    layer.appendChild(dot);
    const angle = (i / DUST) * Math.PI * 2 + Math.random() * 0.7;
    const dist = 14 + Math.random() * 18;
    dot.animate(
      [
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)" },
        {
          opacity: 0,
          transform: `translate(calc(-50% + ${(Math.cos(angle) * dist).toFixed(1)}px), calc(-50% + ${(Math.sin(angle) * dist).toFixed(1)}px)) scale(0.2)`,
        },
      ],
      { duration: 460, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }
}

/**
 * Solta a bolinha de `from` até `to`. `onLand` dispara no instante do pouso (é quando o texto deve aparecer).
 * `pulse` recebe 0..1 para o núcleo Jarvis reagir ao lançamento. Resolve quando tudo termina.
 */
export function flyOrb(from: Point, to: Point, pulse: (v: number) => void, onLand: () => void): Promise<void> {
  const layer = document.createElement("div");
  layer.className = "nex-fly-layer";
  document.body.appendChild(layer);

  // Cauda: cópias menores e mais fracas que seguem a cabeça com atraso.
  for (let i = TRAIL; i >= 0; i--) {
    const el = document.createElement("span");
    el.className = i === 0 ? "nex-fly-orb" : "nex-fly-trail";
    el.style.opacity = "0";
    layer.appendChild(el);
    const grow = i === 0 ? 1 : 0.85 - i * 0.1;
    const a = el.animate(arc(from, to, 12, grow), { duration: FLIGHT_MS, delay: i * 22, fill: "both" });
    if (i > 0) a.finished.then(() => el.remove());
    else
      void a.finished.then(() => {
        el.remove();
        landing(layer, to);
        onLand();
      });
  }

  const started = performance.now();
  let raf = 0;
  const tick = () => {
    const left = 1 - (performance.now() - started) / 320;
    pulse(Math.max(0, left) * 0.95);
    if (left > 0) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return new Promise((resolve) => {
    window.setTimeout(() => {
      cancelAnimationFrame(raf);
      pulse(0);
      layer.remove();
      resolve();
    }, FLIGHT_MS + TRAIL * 22 + 560);
  });
}

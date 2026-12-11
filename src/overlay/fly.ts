// Animação de envio: uma bolinha laranja se solta do núcleo Jarvis da ilha, voa em arco
// até o campo de texto e, quando pousa, o texto aparece ali (o Rust cola no `onLand`).
// Só transform/opacity (WAAPI): custo desprezível.

export type Point = { x: number; y: number };

const FLIGHT_MS = 480;

// Sobe devagar, acelera e pousa firme: lê como "lançada" e não como arrasto.
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

function arc(from: Point, to: Point, steps: number, grow: number): Keyframe[] {
  const ctrl: Point = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - Math.min(40, Math.abs(to.y - from.y) * 0.08) };
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const e = ease(t);
    const x = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * ctrl.x + e * e * to.x;
    const y = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * ctrl.y + e * e * to.y;
    const scale = (t < 0.3 ? 1 + t * 1.4 : 1.42 - (t - 0.3) * 1.05) * grow;
    frames.push({
      offset: t,
      opacity: t < 0.08 ? t / 0.08 : t > 0.85 ? (1 - t) / 0.15 : 1,
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`,
    });
  }
  return frames;
}

/**
 * Solta a bolinha de `from` até `to`. `onLand` dispara no instante do pouso (é quando o texto deve aparecer).
 * `pulse` recebe 0..1 para o núcleo Jarvis reagir ao lançamento. Resolve quando tudo termina.
 */
export function flyOrb(from: Point, to: Point, pulse: (v: number) => void, onLand: () => void, source?: HTMLCanvasElement | null, subtle = false): Promise<void> {
  const layer = document.createElement("div");
  layer.className = "nex-fly-layer";
  document.body.appendChild(layer);

  const el = source ? document.createElement("canvas") : document.createElement("span");
  el.className = source ? "nex-fly-core" : "nex-fly-orb";
  const flightCanvas = el instanceof HTMLCanvasElement ? el : null;
  const ctx = flightCanvas?.getContext("2d");
  if (flightCanvas && source) {
    flightCanvas.width = source.width;
    flightCanvas.height = source.height;
    flightCanvas.style.width = `${source.getBoundingClientRect().width}px`;
    flightCanvas.style.height = `${source.getBoundingClientRect().height}px`;
    source.style.visibility = "hidden";
  }
  el.style.opacity = "0";
  layer.appendChild(el);
  const animation = el.animate(arc(from, to, 12, subtle ? 0.8 : 1), { duration: FLIGHT_MS, fill: "both" });
  void animation.finished.then(() => {
    el.remove();
    onLand();
  });

  const started = performance.now();
  let raf = 0;
  const tick = () => {
    if (ctx && flightCanvas && source) {
      ctx.clearRect(0, 0, flightCanvas.width, flightCanvas.height);
      ctx.drawImage(source, 0, 0);
    }
    const left = 1 - (performance.now() - started) / FLIGHT_MS;
    pulse(Math.max(0, left) * 0.95);
    if (left > 0) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return new Promise((resolve) => {
    window.setTimeout(() => {
      cancelAnimationFrame(raf);
      pulse(0);
      if (source) source.style.visibility = "";
      layer.remove();
      resolve();
    }, FLIGHT_MS + 30);
  });
}

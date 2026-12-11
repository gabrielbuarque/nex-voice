import { useEffect, useRef } from "react";

export type VoicePhase =
  | "off"
  | "loading"
  | "standby"
  | "listening"
  | "transcribing"
  | "sent"
  | "error";

interface JarvisCoreProps {
  phase: VoicePhase;
  binsRef: React.MutableRefObject<Uint8Array<ArrayBuffer>>;
  levelRef: React.MutableRefObject<number>;
  size?: number;
  motion?: number;
}

type Particle = {
  ux: number;
  uy: number;
  uz: number;
  band: number;
  spark: boolean;
  jitter: number;
};

const PARTICLE_COUNT = 520;
const PARTICLES: Particle[] = Array.from({ length: PARTICLE_COUNT }, (_, i) => {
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

function surfaceNoise(x: number, y: number, z: number, t: number): number {
  const n1 = Math.sin(x * 3.4 + t * 1.15) * Math.cos(y * 3.2 - t * 0.9) * Math.sin(z * 3.1 + t * 0.8);
  const n2 = Math.sin((x + y) * 5.6 - t * 1.7) * Math.cos((y - z) * 5.3 + t * 1.35) * 0.5;
  const n3 = Math.cos(z * 7.8 + x * 4.2 + t * 2.1) * 0.28;
  return n1 + n2 + n3;
}

/**
 * Approved Master Jarvis 3D Particle Core:
 * Monochrome silver/white in standby -> smooth transition to nnex.us orange (#F28B54 / #FFAB78)
 * when listening or transcribing, reacting organically to live voice energy.
 */
export function JarvisCore({ phase, binsRef, levelRef, size = 28, motion = 1 }: JarvisCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;

    let raf = 0;
    let smoothLevel = 0;
    let orangeMix = 0;
    let rotY = 0;
    let rotX = 0.25;
    let noiseTime = 0;
    let lastNow = performance.now();

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;
      const t = now / 1000;
      const p = phaseRef.current;
      const bins = binsRef.current;

      const targetOrange = p === "listening" || p === "transcribing" || p === "loading" ? 1 : 0;
      orangeMix += (targetOrange - orangeMix) * Math.min(1, dt * 8);

      const voice = Math.min(1, Math.pow(Math.max(0, levelRef.current), 0.78) * 1.35);
      const targetLevel =
        p === "listening" ? voice : p === "transcribing" || p === "loading" ? 0.45 : 0.06;
      smoothLevel += (targetLevel - smoothLevel) * (targetLevel > smoothLevel ? 0.28 : 0.1);

      const spin =
        p === "transcribing" || p === "loading"
          ? 0.75
          : p === "listening"
            ? 0.28 + smoothLevel * 0.55
            : 0.16;
      rotY += dt * spin * motion;
      rotX = 0.25 + Math.sin(t * 0.35) * 0.16 * motion;

      const noiseSpeed =
        p === "transcribing" || p === "loading"
          ? 1.35
          : p === "listening"
            ? 0.75 + smoothLevel * 1.25
            : 0.45;
      noiseTime += dt * noiseSpeed * motion;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const baseR = size * (0.375 + smoothLevel * 0.032);
      const dispAmp =
        p === "listening"
          ? 0.075 + smoothLevel * 0.21 * motion
          : p === "transcribing" || p === "loading"
            ? 0.115
            : 0.055;

      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const dotBase = size <= 30 ? 0.65 : size <= 48 ? 0.78 : 1.05;

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const pt = PARTICLES[i];
        const binEnergy = p === "listening" ? Math.min(1, (bins[pt.band] ?? 0) / 180) : 0;

        const n = surfaceNoise(pt.ux, pt.uy, pt.uz, noiseTime);
        const scatter = pt.jitter > 0.9 ? (pt.jitter - 0.9) * (0.7 + smoothLevel * 0.9) : 0;
        const r = baseR * (1 + n * (dispAmp + binEnergy * 0.09) + scatter);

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

        let alpha = 0.08 + frontBias * 0.16 + rim * (0.62 + smoothLevel * 0.34);
        let dotSize = dotBase * (0.65 + rim * 0.55 + frontBias * 0.2);

        if (pt.spark && frontBias > 0.45) {
          const twinkle = 0.65 + 0.35 * Math.sin((motion ? t * 5.2 : 0) + i);
          alpha = Math.min(1, 0.78 + smoothLevel * 0.22) * twinkle;
          dotSize = dotBase * 1.45;
        }

        if (alpha < 0.05) continue;
        const targetR = rim > 0.65 ? 255 : 242;
        const targetG = rim > 0.65 ? 171 : 139;
        const targetB = rim > 0.65 ? 120 : 84;
        const cr = Math.round(255 + (targetR - 255) * orangeMix);
        const cg = Math.round(255 + (targetG - 255) * orangeMix);
        const cb = Math.round(255 + (targetB - 255) * orangeMix);

        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${Math.min(1, alpha).toFixed(3)})`;
        ctx.fillRect(sx - dotSize * 0.5, sy - dotSize * 0.5, dotSize, dotSize);
      }

      ctx.restore();
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size, binsRef, levelRef, motion]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size, display: "block", flexShrink: 0 }}
      aria-hidden="true"
    />
  );
}

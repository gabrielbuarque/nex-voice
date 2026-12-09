let chimeCtx: AudioContext | undefined;

export function playChime(kind: "wake" | "send" | "cancel") {
  try {
    if (!chimeCtx || chimeCtx.state === "closed") chimeCtx = new AudioContext();
    if (chimeCtx.state === "suspended") void chimeCtx.resume();
    const now = chimeCtx.currentTime;
    if (kind === "wake") {
      tone(chimeCtx, 523.25, now, 0.09, 0.055);
      tone(chimeCtx, 783.99, now + 0.065, 0.14, 0.06);
    } else if (kind === "send") {
      tone(chimeCtx, 659.25, now, 0.07, 0.045);
      tone(chimeCtx, 987.77, now + 0.05, 0.12, 0.05);
    } else {
      tone(chimeCtx, 260, now, 0.09, 0.045);
    }
  } catch {
    // best-effort
  }
}

function tone(ctx: AudioContext, freq: number, startAt: number, duration: number, peakGain: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.01);
}

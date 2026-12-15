/**
 * client 14/12 «النوتيفيكيشن بنغمة»: a short two-note chime when a notification comes in, also while the tab is in
 * the background. Made with Web Audio (no sound file). Browsers only let a page make sound after the person has
 * clicked or typed in it once, so the sound is armed on the first click / key of the visit.
 */
const MUTE_KEY = "places.sound";
let ctx: AudioContext | null = null;

export const soundOn = () => typeof window !== "undefined" && window.localStorage.getItem(MUTE_KEY) !== "off";
export const setSound = (on: boolean) => window.localStorage.setItem(MUTE_KEY, on ? "on" : "off");

/** Called once by the app shell: the first click or key opens the audio. */
export function armChime() {
  const unlock = () => {
    try { ctx ??= new AudioContext(); void ctx.resume(); } catch { /* no Web Audio: silent */ }
  };
  window.addEventListener("pointerdown", unlock, { once: true, capture: true });
  window.addEventListener("keydown", unlock, { once: true, capture: true });
}

export function chime() {
  if (!soundOn() || !ctx || ctx.state !== "running") return;
  const at = ctx.currentTime;
  for (const [i, freq] of [880, 1318.5].entries()) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const start = at + i * 0.16;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.4);
  }
}

/**
 * The "clack" of a stone on the board, made by the browser itself (Web Audio API): no sound file to
 * download and no license to worry about.
 *
 * Two parts, both fading out fast:
 *   - a short burst of noise through a band-pass filter: the hard "click" of stone on wood
 *   - a low sine tone: the wooden board's "thump"
 *
 * Browsers only allow sound after the user has done something on the page (a click), so the
 * AudioContext is created on the first stone, which always comes after a click.
 */
let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

export function playStoneSound(): void {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return; // on the server, or very old browsers
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  const now = ctx.currentTime;

  // 1. the click: 60 ms of random noise, only the frequencies around 2.2 kHz
  if (!noise) {
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.06), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const click = ctx.createBufferSource();
  click.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2200;
  band.Q.value = 1.2;
  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(0.6, now);
  clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05); // fades out in 50 ms
  click.connect(band).connect(clickGain).connect(ctx.destination);
  click.start(now);

  // 2. the thump: a low tone, falling a little in pitch, gone after 90 ms
  const tone = ctx.createOscillator();
  tone.frequency.setValueAtTime(180, now);
  tone.frequency.exponentialRampToValueAtTime(90, now + 0.09);
  const toneGain = ctx.createGain();
  toneGain.gain.setValueAtTime(0.25, now);
  toneGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
  tone.connect(toneGain).connect(ctx.destination);
  tone.start(now);
  tone.stop(now + 0.1);
}

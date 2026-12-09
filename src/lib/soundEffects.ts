/**
 * Procedural Web Audio API foley synthesizer for tactile UI feedback.
 * Zero external audio assets required; works offline in both Tauri WebView and browser.
 */

let sharedAudioCtx: AudioContext | null = null;
let cachedNoiseBuffer: AudioBuffer | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new AudioCtx();
    cachedNoiseBuffer = null;
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Generates a 0.6s pink-ish noise buffer (warmer and more paper-like than harsh white noise).
 */
function getPaperNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.6);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  // Paul Kellet's pink noise filter approximation
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }

  cachedNoiseBuffer = buffer;
  return buffer;
}

/**
 * Plays a tactile 3-stage sound synchronized with the paper-fold & toss-to-archive animation:
 * 1. Crisp double paper crease/fold (0ms – 190ms)
 * 2. Light paper toss whoosh (200ms – 420ms)
 * 3. Soft tray drop thud + gentle pleasant chime on landing (~470ms)
 */
export function playPaperArchiveSound(landingDelayMs = 470): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime + 0.005;
    const noiseBuf = getPaperNoiseBuffer(ctx);

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.85, now);
    master.connect(ctx.destination);

    // ---- Stage 1A: First paper fold crease (0ms -> 95ms) ----
    {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;

      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(1100, now);

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(3200, now);
      bp.frequency.exponentialRampToValueAtTime(1650, now + 0.095);
      bp.Q.setValueAtTime(1.8, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      src.connect(hp);
      hp.connect(bp);
      bp.connect(gain);
      gain.connect(master);

      src.start(now, 0.02, 0.11);
    }

    // ---- Stage 1B: Second crisp fold snap (95ms -> 195ms) ----
    {
      const t1 = now + 0.095;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2700, t1);
      bp.frequency.exponentialRampToValueAtTime(1350, t1 + 0.095);
      bp.Q.setValueAtTime(2.1, t1);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t1);
      gain.gain.linearRampToValueAtTime(0.21, t1 + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.001, t1 + 0.098);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(master);

      src.start(t1, 0.18, 0.11);
    }

    // ---- Stage 2: Soft paper toss whoosh (195ms -> 410ms) ----
    {
      const t2 = now + 0.195;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1150, t2);
      bp.frequency.exponentialRampToValueAtTime(420, t2 + 0.21);
      bp.Q.setValueAtTime(1.3, t2);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t2);
      gain.gain.linearRampToValueAtTime(0.11, t2 + 0.055);
      gain.gain.exponentialRampToValueAtTime(0.001, t2 + 0.22);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(master);

      src.start(t2, 0.28, 0.24);
    }

    // ---- Stage 3: Soft landing plop + gentle chime ----
    const tLand = now + Math.max(0.28, landingDelayMs / 1000);
    {
      // Soft tactile tray thump (pitched sine drop)
      const thumpOsc = ctx.createOscillator();
      thumpOsc.type = "sine";
      thumpOsc.frequency.setValueAtTime(340, tLand);
      thumpOsc.frequency.exponentialRampToValueAtTime(145, tLand + 0.065);

      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.0001, tLand);
      thumpGain.gain.linearRampToValueAtTime(0.14, tLand + 0.008);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, tLand + 0.075);

      thumpOsc.connect(thumpGain);
      thumpGain.connect(master);

      thumpOsc.start(tLand);
      thumpOsc.stop(tLand + 0.085);

      // Subtle warm confirmation chime (C6 -> E6 soft harmonic)
      const notes = [
        { freq: 880, offset: 0.0, peak: 0.055, dur: 0.14 },
        { freq: 1318.5, offset: 0.032, peak: 0.045, dur: 0.18 },
      ];
      for (const note of notes) {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(note.freq, tLand + note.offset);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, tLand + note.offset);
        g.gain.linearRampToValueAtTime(note.peak, tLand + note.offset + 0.01);
        g.gain.exponentialRampToValueAtTime(
          0.0008,
          tLand + note.offset + note.dur
        );

        osc.connect(g);
        g.connect(master);

        osc.start(tLand + note.offset);
        osc.stop(tLand + note.offset + note.dur + 0.01);
      }
    }
  } catch {
    // Audio playback is strictly best-effort; never interrupt task completion
  }
}

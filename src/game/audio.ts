let ctx: AudioContext | null = null;

// Master volume scalars (0..1). Multiplied into per-sound vol.
let sfxVolume = 1;
let musicVolume = 0.6; // 0..1 user-facing
const MUSIC_PEAK = 0.08; // cap so 100% slider ≈ 0.08 gain

export function getAudio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC =
      (window as unknown as { AudioContext?: typeof AudioContext })
        .AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AC) ctx = new AC();
  }
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

export function setSfxVolume(v: number) {
  sfxVolume = Math.max(0, Math.min(1, v));
}

export function setMusicVolume(v: number) {
  musicVolume = Math.max(0, Math.min(1, v));
  if (musicNodes && ctx) {
    const now = ctx.currentTime;
    const target = Math.max(0.0001, musicVolume * MUSIC_PEAK);
    musicNodes.master.gain.cancelScheduledValues(now);
    musicNodes.master.gain.setValueAtTime(musicNodes.master.gain.value, now);
    musicNodes.master.gain.linearRampToValueAtTime(target, now + 0.15);
  }
}

export function beep(
  freq: number,
  time = 0.1,
  type: OscillatorType = "sine",
  vol = 0.06,
) {
  const ac = getAudio();
  if (!ac || sfxVolume <= 0) return;
  try {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = 0.0001;
    osc.connect(gain).connect(ac.destination);
    const now = ac.currentTime;
    gain.gain.linearRampToValueAtTime(vol * sfxVolume, now + 0.01);
    gain.gain.linearRampToValueAtTime(0.0001, now + time);
    osc.start(now);
    osc.stop(now + time + 0.02);
  } catch {
    /* noop */
  }
}

export function sweep(from: number, to: number, time = 0.25, vol = 0.05) {
  const ac = getAudio();
  if (!ac || sfxVolume <= 0) return;
  try {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "triangle";
    osc.frequency.value = from;
    gain.gain.value = 0.0001;
    osc.connect(gain).connect(ac.destination);
    const now = ac.currentTime;
    osc.frequency.linearRampToValueAtTime(to, now + time);
    gain.gain.linearRampToValueAtTime(vol * sfxVolume, now + 0.02);
    gain.gain.linearRampToValueAtTime(0.0001, now + time);
    osc.start(now);
    osc.stop(now + time + 0.02);
  } catch {
    /* noop */
  }
}

// ---------- LO-FI CHILLWAVE MUSIC ----------

type MusicNodes = {
  master: GainNode;
  compressor: DynamicsCompressorNode;
  hp: BiquadFilterNode;
  crackleSrc: AudioBufferSourceNode;
  crackleGain: GainNode;
  padLp: BiquadFilterNode;
  padLfo: OscillatorNode;
  padLfoGain: GainNode;
  schedulerId: number | null;
  nextNoteTime: number;
  step: number; // 16th-note step index
  stopFlag: boolean;
};

let musicNodes: MusicNodes | null = null;

// A minor lo-fi progression. Each chord = [root midi, third, fifth, seventh]
// Am7, Fmaj7, Cmaj7, G  (2 bars per chord = 8 bars total).
const PROGRESSION: number[][] = [
  [57, 60, 64, 67], // Am7  A C E G
  [53, 57, 60, 64], // Fmaj7 F A C E
  [48, 52, 55, 59], // Cmaj7 C E G B
  [55, 59, 62, 65], // G7   G B D F
];

const BPM = 72;
const SECONDS_PER_16TH = 60 / BPM / 4;
const STEPS_PER_BAR = 16;
const BARS_PER_CHORD = 2;
const TOTAL_STEPS = PROGRESSION.length * BARS_PER_CHORD * STEPS_PER_BAR;

function midiToFreq(m: number) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function makeNoiseBuffer(ac: AudioContext, seconds = 4): AudioBuffer {
  const len = Math.floor(ac.sampleRate * seconds);
  const buf = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      // sparse vinyl crackle: mostly silent with occasional pops
      const r = Math.random();
      data[i] =
        r < 0.985
          ? (Math.random() - 0.5) * 0.05
          : (Math.random() - 0.5) * 0.9;
    }
  }
  return buf;
}

function playPadVoice(
  ac: AudioContext,
  dest: AudioNode,
  midi: number,
  startAt: number,
  durSec: number,
) {
  const freq = midiToFreq(midi);
  const g = ac.createGain();
  const o1 = ac.createOscillator();
  const o2 = ac.createOscillator();
  o1.type = "sawtooth";
  o2.type = "sawtooth";
  o1.frequency.value = freq;
  o2.frequency.value = freq;
  o1.detune.value = -7;
  o2.detune.value = 7;
  g.gain.value = 0.0001;
  o1.connect(g);
  o2.connect(g);
  g.connect(dest);
  const peak = 0.12;
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.linearRampToValueAtTime(peak, startAt + 0.6);
  g.gain.linearRampToValueAtTime(0.0001, startAt + durSec + 1.2);
  o1.start(startAt);
  o2.start(startAt);
  o1.stop(startAt + durSec + 1.4);
  o2.stop(startAt + durSec + 1.4);
}

function playBellNote(
  ac: AudioContext,
  dest: AudioNode,
  midi: number,
  startAt: number,
  vel = 0.08,
) {
  const freq = midiToFreq(midi);
  const osc = ac.createOscillator();
  const bp = ac.createBiquadFilter();
  const g = ac.createGain();
  osc.type = "triangle";
  osc.frequency.value = freq;
  bp.type = "bandpass";
  bp.frequency.value = freq * 2;
  bp.Q.value = 4;
  g.gain.value = 0.0001;
  osc.connect(bp).connect(g).connect(dest);
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.linearRampToValueAtTime(vel, startAt + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.45);
  osc.start(startAt);
  osc.stop(startAt + 0.5);
}

function playBassNote(
  ac: AudioContext,
  dest: AudioNode,
  midi: number,
  startAt: number,
  durSec: number,
) {
  const freq = midiToFreq(midi - 12); // octave down
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  g.gain.value = 0.0001;
  osc.connect(g).connect(dest);
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.linearRampToValueAtTime(0.22, startAt + 0.08);
  g.gain.linearRampToValueAtTime(0.0001, startAt + durSec);
  osc.start(startAt);
  osc.stop(startAt + durSec + 0.05);
}

function scheduleStep(
  ac: AudioContext,
  dest: AudioNode,
  step: number,
  when: number,
) {
  const chordIdx = Math.floor(step / (STEPS_PER_BAR * BARS_PER_CHORD));
  const chord = PROGRESSION[chordIdx % PROGRESSION.length];
  const stepInChord = step % (STEPS_PER_BAR * BARS_PER_CHORD);
  const stepInBar = step % STEPS_PER_BAR;

  // Pad: trigger on chord change (step 0 of chord) — sustain through 2 bars
  if (stepInChord === 0) {
    const chordDur = SECONDS_PER_16TH * STEPS_PER_BAR * BARS_PER_CHORD;
    // Voice the chord up an octave for a soft pad
    playPadVoice(ac, dest, chord[0] + 12, when, chordDur);
    playPadVoice(ac, dest, chord[1] + 12, when, chordDur);
    playPadVoice(ac, dest, chord[2] + 12, when, chordDur);
    playPadVoice(ac, dest, chord[3] + 12, when, chordDur);
  }

  // Bass: root on beat 1 of each bar
  if (stepInBar === 0) {
    const barDur = SECONDS_PER_16TH * STEPS_PER_BAR;
    playBassNote(ac, dest, chord[0], when, barDur * 0.95);
  }

  // Arpeggio / bell: on 8th notes (every other 16th), with occasional rests
  if (stepInBar % 2 === 0) {
    // skip some for breathing room
    if (Math.random() < 0.78) {
      const idx = (stepInBar / 2) % chord.length;
      const oct = Math.random() < 0.3 ? 24 : 12;
      const note = chord[idx] + oct;
      const vel = 0.05 + Math.random() * 0.04;
      // slight humanize
      playBellNote(ac, dest, note, when + (Math.random() - 0.5) * 0.01, vel);
    }
  }
}

export function startMusic() {
  const ac = getAudio();
  if (!ac || musicNodes) return;
  try {
    // Master chain: instruments -> padLp/dry sum -> hp -> compressor -> master -> destination
    const master = ac.createGain();
    master.gain.value = 0.0001;

    const compressor = ac.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 12;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.01;
    compressor.release.value = 0.2;

    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 80;

    // pad/bell bus through a lowpass with LFO for movement
    const padLp = ac.createBiquadFilter();
    padLp.type = "lowpass";
    padLp.frequency.value = 1100;
    padLp.Q.value = 0.7;

    const padLfo = ac.createOscillator();
    padLfo.type = "sine";
    padLfo.frequency.value = 0.08; // very slow
    const padLfoGain = ac.createGain();
    padLfoGain.gain.value = 300; // ±300Hz around 1100
    padLfo.connect(padLfoGain).connect(padLp.frequency);
    padLfo.start();

    // Vinyl crackle bed
    const crackleSrc = ac.createBufferSource();
    crackleSrc.buffer = makeNoiseBuffer(ac, 4);
    crackleSrc.loop = true;
    const crackleHp = ac.createBiquadFilter();
    crackleHp.type = "highpass";
    crackleHp.frequency.value = 1500;
    const crackleGain = ac.createGain();
    crackleGain.gain.value = 0.15;
    crackleSrc.connect(crackleHp).connect(crackleGain);

    // Wire bus
    padLp.connect(hp);
    crackleGain.connect(hp);
    hp.connect(compressor).connect(master).connect(ac.destination);

    crackleSrc.start();

    // Fade in
    const now = ac.currentTime;
    const target = Math.max(0.0001, musicVolume * MUSIC_PEAK);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(target, now + 3.0);

    const nodes: MusicNodes = {
      master,
      compressor,
      hp,
      crackleSrc,
      crackleGain,
      padLp,
      padLfo,
      padLfoGain,
      schedulerId: null,
      nextNoteTime: now + 0.1,
      step: 0,
      stopFlag: false,
    };
    musicNodes = nodes;

    // Look-ahead scheduler
    const LOOK_AHEAD = 0.15; // seconds
    const tick = () => {
      if (!ctx || !musicNodes || musicNodes.stopFlag) return;
      const ac2 = ctx;
      while (musicNodes.nextNoteTime < ac2.currentTime + LOOK_AHEAD) {
        scheduleStep(ac2, padLp, musicNodes.step, musicNodes.nextNoteTime);
        musicNodes.nextNoteTime += SECONDS_PER_16TH;
        musicNodes.step = (musicNodes.step + 1) % TOTAL_STEPS;
      }
      musicNodes.schedulerId = window.setTimeout(tick, 50);
    };
    tick();
  } catch {
    /* noop */
  }
}

export function stopMusic() {
  const ac = ctx;
  if (!ac || !musicNodes) return;
  const nodes = musicNodes;
  nodes.stopFlag = true;
  if (nodes.schedulerId != null) {
    clearTimeout(nodes.schedulerId);
    nodes.schedulerId = null;
  }
  try {
    const now = ac.currentTime;
    const fadeOut = 2.0;
    nodes.master.gain.cancelScheduledValues(now);
    nodes.master.gain.setValueAtTime(nodes.master.gain.value, now);
    nodes.master.gain.linearRampToValueAtTime(0.0001, now + fadeOut);
    setTimeout(() => {
      try {
        nodes.crackleSrc.stop();
        nodes.padLfo.stop();
      } catch {
        /* noop */
      }
    }, fadeOut * 1000 + 100);
  } catch {
    /* noop */
  }
  musicNodes = null;
}

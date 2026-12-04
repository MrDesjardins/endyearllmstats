// Generates a light, royalty-free background track (WAV) for the wrap-up video, with no dependencies.
// Arrangement: intro (pad) → A (melody + gentle broken chords) → B (new progression, livelier arpeggios, soft drums)
// → A' (melody returns an octave up, with a counter-line) → closing chord. The melody is composed bar by bar from
// rhythm motifs and chord tones (seeded, so every render is identical), and the arpeggio pattern changes each bar.
// Usage (also called by video.mjs): node music.mjs <out.wav> <seconds> [bpm]
import fs from 'node:fs';

export function makeMusic(out, seconds, bpm = 100) {
  const SR = 44100, N = Math.ceil((seconds + 3) * SR);
  const L = new Float32Array(N), Rch = new Float32Array(N);
  const beat = 60 / bpm, bar = beat * 4;
  const hz = m => 440 * 2 ** ((m - 69) / 12);
  let seed = 20261231;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = a => a[Math.floor(rand() * a.length)];
  const jitter = () => (rand() - 0.5) * 0.012; // humanised timing
  const vel = () => 0.85 + rand() * 0.3;

  // Chords: [bass root, ...chord tones] (MIDI). A = C G/B Am Em F C/E Dm7 G, B = F G Em Am Dm G C Csus
  const A = [[48, 60, 64, 67], [47, 59, 62, 67], [45, 57, 60, 64], [40, 59, 64, 67], [41, 57, 60, 65], [40, 60, 64, 67], [38, 57, 60, 62, 65], [43, 59, 62, 67]];
  const B = [[41, 57, 60, 65], [43, 59, 62, 67], [40, 59, 64, 67], [45, 57, 60, 64], [38, 57, 62, 65], [43, 59, 62, 65, 67], [48, 60, 64, 67], [48, 60, 65, 67]];
  const totalBars = Math.max(6, Math.round(seconds / bar));
  const plan = []; // [chord, section]
  for (let b = 0; b < totalBars; b++) {
    const outroBar = b === totalBars - 1;
    const sec = b < 2 ? 'intro' : outroBar ? 'end' : b < 10 ? 'A' : b < 18 ? 'B' : 'A2';
    const prog = sec === 'B' ? B : A;
    const idx = sec === 'intro' ? b * 4 : outroBar ? 0 : (b - (sec === 'B' ? 10 : sec === 'A2' ? 18 : 2)) % 8;
    plan.push({ chord: (sec === 'end' ? [[48, 60, 64, 67, 72]] : prog)[sec === 'end' ? 0 : idx % 8], sec, idx });
  }

  const voice = (t0, dur, f, amp, pan, kind) => {
    const s0 = Math.max(0, Math.floor(t0 * SR)), n = Math.floor(dur * SR);
    for (let i = 0; i < n && s0 + i < N; i++) {
      const t = i / SR; let v;
      if (kind === 'bell') { // FM electric piano: bright attack, mellows quickly
        const env = Math.exp(-t * 2.6) * Math.min(1, t * 300);
        v = Math.sin(2 * Math.PI * f * t + 1.3 * Math.exp(-t * 5) * Math.sin(2 * Math.PI * f * 2 * t)) * env;
      } else if (kind === 'pluck') { // soft, short, rounder than the bell
        const env = Math.exp(-t * 7) * Math.min(1, t * 500);
        v = (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 3 * t) * Math.exp(-t * 18)) * env;
      } else if (kind === 'pad') {
        const a = Math.min(1, t / 0.8), r = Math.min(1, Math.max(0, (dur - t) / 0.8));
        v = (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.004 * t) + 0.25 * Math.sin(2 * Math.PI * f * 1.996 * t)) / 1.75 * a * r;
      } else { // bass
        const env = Math.min(1, t * 200) * Math.exp(-t * 1.8) * Math.min(1, Math.max(0, (dur - t) / 0.05));
        v = (Math.sin(2 * Math.PI * f * t) + 0.2 * Math.sin(4 * Math.PI * f * t)) * env;
      }
      L[s0 + i] += v * amp * (1 - pan); Rch[s0 + i] += v * amp * (1 + pan);
    }
  };
  const kick = t0 => {
    const s0 = Math.floor(t0 * SR); let ph = 0;
    for (let i = 0; i < 0.3 * SR && s0 + i < N; i++) {
      const t = i / SR; ph += 2 * Math.PI * (48 + 60 * Math.exp(-t * 35)) / SR;
      const v = Math.sin(ph) * Math.exp(-t * 10) * 0.22; L[s0 + i] += v; Rch[s0 + i] += v;
    }
  };
  const shaker = (t0, amp) => {
    const s0 = Math.floor(t0 * SR); let prev = 0;
    for (let i = 0; i < 0.05 * SR && s0 + i < N; i++) {
      const x = rand() * 2 - 1, hp = x - prev; prev = x;
      const v = hp * Math.exp(-i / SR * 80) * Math.min(1, i / (0.004 * SR)) * amp; L[s0 + i] += v * 0.7; Rch[s0 + i] += v * 1.1;
    }
  };

  // Melody: rhythm motifs (in beats; negative = rest), pitches walk through chord tones / C-major scale.
  const SCALE = [0, 2, 4, 5, 7, 9, 11];
  const inScale = m => SCALE.includes(((m % 12) + 12) % 12);
  const motifs = [[1, 1, 2], [0.5, 0.5, 1, 2], [1.5, 0.5, 2], [-1, 1, 1, 1], [2, 1, 1], [1, 0.5, 0.5, 2], [-0.5, 0.5, 1, 1, 1], [3, 1]];
  let last = 72;
  const melodyBar = (b, t0, chord, octave, amp, phraseEnd) => {
    const rhythm = phraseEnd ? pick([[2, 2], [1, 3], [4]]) : pick(motifs);
    let t = 0;
    const tones = chord.slice(1).map(m => m + octave);
    rhythm.forEach((d, k) => {
      const len = Math.abs(d);
      if (d > 0) {
        let target;
        const strong = t === 0 || t === 2 || k === rhythm.length - 1;
        if (strong) target = tones.reduce((a, c) => { const cands = [c - 12, c, c + 12]; const best = cands.reduce((x, y) => Math.abs(y - last) < Math.abs(x - last) ? y : x); return Math.abs(best - last) < Math.abs(a - last) ? best : a; }, 999);
        else { const step = pick([-2, -1, 1, 2, 2, -3, 3]); target = last + step; while (!inScale(target)) target += step > 0 ? 1 : -1; }
        target = Math.max(64 + octave - 12, Math.min(84 + octave - 12, target));
        if (phraseEnd && k === rhythm.length - 1) target = tones[0] + (Math.abs(tones[0] + 12 - last) < Math.abs(tones[0] - last) ? 12 : 0);
        voice(t0 + t * beat + jitter(), len * beat + 0.6, hz(target), amp * vel(), -0.1, 'bell');
        last = target;
      }
      t += len;
    });
  };

  const ARPS = [[0, 1, 2, 3, 2, 1, 0, 1], [0, 2, 1, 3, 0, 2, 1, 3], [3, 2, 1, 0, 1, 2, 3, 2], [0, 1, 2, -1, 3, 2, 1, -1], [0, -1, 2, 1, -1, 3, -1, 2], [1, 3, 2, 3, 0, 3, 2, 3]];
  plan.forEach(({ chord, sec, idx }, b) => {
    const t0 = b * bar, tones = chord.slice(1);
    // Pad: every bar except where it would smear the ending
    if (sec !== 'end') for (const m of tones) voice(t0, bar + 0.5, hz(m - 12), sec === 'intro' ? 0.05 : 0.035, 0, 'pad');
    // Bass
    if (sec !== 'intro') {
      if (sec === 'B') { voice(t0, beat * 1.5, hz(chord[0]), 0.13, 0, 'bass'); voice(t0 + beat * 1.5, beat * 0.5, hz(chord[0] + 12), 0.07, 0, 'bass'); voice(t0 + beat * 2, beat * 2, hz(chord[0] + 7), 0.1, 0, 'bass'); }
      else voice(t0, sec === 'end' ? bar * 1.5 : beat * 3.5, hz(chord[0]), 0.13, 0, 'bass');
    }
    // Broken chords / arpeggios
    if (sec === 'intro') tones.forEach((m, k) => voice(t0 + k * beat * 0.75 + beat, beat * 3, hz(m + 12), 0.035, k % 2 ? 0.4 : -0.4, 'pluck'));
    if (sec === 'A' || sec === 'A2') { // quarters, alternating shapes
      const SHAPES = [[0, 1, 2, 1], [0, 2, -1, 3], [2, 1, 0, -1], [0, -1, 1, 2], [3, 2, 1, 2], [0, 2, 3, -1]];
      const shape = idx % 4 === 3 ? [0, -1, -1, -1] : SHAPES[(idx * 3 + (sec === 'A2' ? 1 : 0)) % SHAPES.length];
      shape.forEach((ti, k) => ti >= 0 && voice(t0 + k * beat + jitter(), beat * 1.5, hz(tones[ti % tones.length] + 12), 0.03 * vel(), k % 2 ? 0.45 : -0.45, 'pluck'));
    }
    if (sec === 'B' && idx !== 7) { // 8ths, a different pattern every bar
      ARPS[(idx * 5 + b) % ARPS.length].forEach((ti, k) => { if (ti >= 0) voice(t0 + k * beat / 2 + jitter(), beat, hz(tones[ti % tones.length] + 12), (k % 2 ? 0.026 : 0.034) * vel(), k % 2 ? 0.5 : -0.5, 'pluck'); });
    }
    // Melody: 4-bar phrases (A, B, A'), resting on the last beat of each phrase
    const phraseEnd = idx % 4 === 3;
    if (sec === 'A') melodyBar(b, t0, chord, 0, 0.07, phraseEnd);
    if (sec === 'B') melodyBar(b, t0, chord, idx % 4 === 1 || idx % 4 === 2 ? 0 : 0, 0.065, phraseEnd);
    if (sec === 'A2') { melodyBar(b, t0, chord, 12, 0.055, phraseEnd); if (idx % 2 === 0) voice(t0 + beat * 2, beat * 2 + 0.5, hz(tones[1]), 0.03, 0.3, 'bell'); }
    if (sec === 'end') { tones.forEach((m, k) => voice(t0 + k * 0.06, 4, hz(m + 12), 0.045, k % 2 ? 0.3 : -0.3, 'bell')); voice(t0, 4, hz(tones[0]), 0.04, 0, 'pad'); }
    // Drums: soft, only in B and A'
    if (sec === 'B' || sec === 'A2') {
      kick(t0); if (sec === 'B') kick(t0 + 2.5 * beat); else kick(t0 + 2 * beat);
      for (let k = 0; k < 8; k++) if (k % 2 || sec === 'B') shaker(t0 + k * beat / 2 + jitter(), k % 2 ? 0.035 : 0.018);
      if (idx === 7) for (let k = 0; k < 4; k++) shaker(t0 + 3 * beat + k * beat / 4, 0.02 + k * 0.008); // little fill into the next section
    }
  });

  // Reverb: feedback comb filters, mixed in quietly.
  const wetL = new Float32Array(N), wetR = new Float32Array(N);
  for (const [d, g] of [[1557, 0.8], [1617, 0.79], [1491, 0.78], [1422, 0.77]]) {
    for (let i = d; i < N; i++) { wetL[i] += (L[i - d] + wetL[i - d] * g) * 0.25; wetR[i] += (Rch[i - d] + wetR[i - d] * g) * 0.25; }
  }
  let peak = 0;
  for (let i = 0; i < N; i++) { L[i] += wetL[i] * 0.25; Rch[i] += wetR[i] * 0.25; peak = Math.max(peak, Math.abs(L[i]), Math.abs(Rch[i])); }
  const gain = 0.6 / (peak || 1);
  const buf = Buffer.alloc(44 + N * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(Math.round(Math.tanh(L[i] * gain) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.tanh(Rch[i] * gain) * 32767), 46 + i * 4);
  }
  fs.writeFileSync(out, buf);
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const [out = 'music.wav', sec = '60', bpm = '100'] = process.argv.slice(2);
  makeMusic(out, +sec, +bpm);
  console.log(`wrote ${out}`);
}

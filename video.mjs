// Turns the card PNGs into a 1080x1920 portrait MP4: each card holds still, cards change with a soft
// crossfade on the beat, over a light generated soundtrack (music.mjs) or your own track.
// Usage: node video.mjs [--year 2026] [--music track.mp3] [--bpm 100] [--no-music]
// Needs ffmpeg on PATH and the PNGs from `node wrapped.mjs --png`.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { makeMusic } from './music.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const YEAR = +opt('--year', new Date().getFullYear());
const BPM = +opt('--bpm', 100);
const FPS = 30, W = 1080, H = 1920;
const beat = 60 / BPM, T = beat; // crossfade lasts one beat

const dir = path.join(ROOT, `wrapped-${YEAR}-png`);
const pngs = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^\d+\.png$/.test(f)).sort() : [];
if (!pngs.length) { console.error(`No PNGs in ${dir}. Run: node wrapped.mjs --png`); process.exit(1); }

// Durations in beats, so every change lands on the music grid: cover 8, cards 6, closing card 12.
const dur = pngs.map((_, i) => beat * (i === 0 ? 8 : i === pngs.length - 1 ? 12 : 6));
const total = dur.reduce((s, d) => s + d, 0) - T * (pngs.length - 1);

const inputs = [], chains = [];
pngs.forEach((f, i) => {
  inputs.push('-loop', '1', '-framerate', String(FPS), '-t', dur[i].toFixed(3), '-i', path.join(dir, f));
  chains.push(`[${i}:v]scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p[v${i}]`);
});
let last = 'v0', acc = dur[0];
for (let i = 1; i < pngs.length; i++) {
  chains.push(`[${last}][v${i}]xfade=transition=fade:duration=${T.toFixed(3)}:offset=${(acc - T).toFixed(3)}[x${i}]`);
  last = `x${i}`; acc += dur[i] - T;
}
chains.push(`[${last}]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 1.2).toFixed(3)}:d=1.2[vout]`);

let music = opt('--music', null);
if (!music && !args.includes('--no-music')) {
  // The music starts half a beat early so the first card change sits on a downbeat.
  music = makeMusic(path.join(os.tmpdir(), `llm-wrapped-${YEAR}.wav`), total + 1, BPM);
}

const out = path.join(ROOT, `wrapped-${YEAR}.mp4`);
const cmd = ['-y', '-loglevel', 'error', ...inputs];
if (music) cmd.push('-i', music);
cmd.push('-filter_complex', chains.join(';'), '-map', '[vout]');
if (music) cmd.push('-map', `${pngs.length}:a`, '-af', `volume=0.8,afade=t=in:d=1,afade=t=out:st=${(total - 2.5).toFixed(2)}:d=2.5`,
  '-c:a', 'aac', '-b:a', '192k', '-t', total.toFixed(3));
cmd.push('-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-tune', 'stillimage', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', out);

console.log(`Rendering ${pngs.length} cards, ${total.toFixed(1)}s at ${BPM} BPM${music ? '' : ' (no music)'}…`);
const r = spawnSync('ffmpeg', cmd, { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`  wrote ${out}`);

// Runs the whole pipeline: Cursor download → scan + report + PNGs → MP4.
// Usage: node yearend.mjs [--year 2026]   (pass --year when running after Dec 31)
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const args = process.argv.slice(2);
const year = args.includes('--year') ? ['--year', args[args.indexOf('--year') + 1]] : [];
const run = (script, extra = [], optional = false) => {
  console.log(`\n> node ${script} ${[...extra, ...year].join(' ')}`);
  const r = spawnSync(process.execPath, ['--no-warnings', path.join(ROOT, script), ...extra, ...year], { stdio: 'inherit', cwd: ROOT });
  if (r.status !== 0) {
    if (optional) console.log(`  (${script} failed; continuing without it)`);
    else process.exit(r.status ?? 1);
  }
};
run('cursor-fetch.mjs', [], true); // optional: needs Cursor installed and signed in
run('wrapped.mjs', ['--png']);
run('video.mjs');
console.log(`\nDone: wrapped-<year>.html, wrapped-<year>-png/ and wrapped-<year>.mp4 in ${ROOT}`);

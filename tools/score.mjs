// Local judge. Runs main.ts twice on a set, compares the two runs byte for byte, then runs the kit's official scorer.
//   node tools/score.mjs [set ...]      set = "practice" (default) or a directory name under sets/
//   KIT=<unpacked kit> overrides the kit's place; ONCE=1 skips the second (determinism) run.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = process.env.KIT ?? resolve(ROOT, '../../kits/png-squeeze/kit/png-squeeze-01-run-20261127-kit');
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['practice'];

function dirsOf(name) {
  const base = name === 'practice' ? join(KIT, 'practice') : join(ROOT, 'sets', name);
  return { input: join(base, 'input'), reference: join(base, 'reference') };
}

function run(input, out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  const r = spawnSync(process.execPath, ['--max-old-space-size=400', '--import', 'file://' + join(ROOT, 'tools/cpu.mjs').replace(/\\/g, '/'), join(ROOT, 'main.ts')], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: input, MAKEFUN_OUTPUT_DIR: out },
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  const wall = (performance.now() - t0) / 1000;
  const m = /@@CPU (\S+) (\S+)/.exec(r.stderr ?? '');
  const err = (r.stderr ?? '').replace(/@@CPU.*\n/, '');
  if (err.trim()) process.stderr.write(err);
  if (r.status !== 0) throw new Error('main.ts exited ' + r.status);
  return { wall, cpu: m ? Number(m[1]) : NaN, rss: m ? Number(m[2]) : NaN, stdout: r.stdout };
}

const summary = [];
for (const name of names) {
  const { input, reference } = dirsOf(name);
  if (!existsSync(input)) throw new Error('no set ' + name + ' at ' + input);
  const outA = join(ROOT, 'out', name, 'a');
  const outB = join(ROOT, 'out', name, 'b');
  const a = run(input, outA);
  if (a.stdout.trim()) console.log(a.stdout.trim());
  let same = 'skipped';
  let b = null;
  if (!process.env.ONCE) {
    b = run(input, outB);
    same = 'identical';
    for (const id of readdirSync(input).sort()) {
      const x = readFileSync(join(outA, id, 'image.png'));
      const y = readFileSync(join(outB, id, 'image.png'));
      if (!x.equals(y)) same = 'DIFFERENT (' + id + ')';
    }
  }
  const scores = join(ROOT, 'out', name, 'scores');
  const s = spawnSync(process.execPath, [join(KIT, 'program/scorer/score.ts')], {
    env: { ...process.env, MAKEFUN_OUTPUT_DIR: outA, MAKEFUN_REFERENCE_DIR: reference, MAKEFUN_SCORES_DIR: scores },
    encoding: 'utf8',
  });
  if (s.status !== 0) throw new Error('scorer failed: ' + s.stderr);
  const sc = JSON.parse(readFileSync(join(scores, 'scores.json'), 'utf8'));
  const checks = JSON.parse(readFileSync(join(scores, 'checks.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(reference, 'manifest.json'), 'utf8'));
  console.log(`== ${name}: score ${sc.score}  answered ${sc.answered}/${sc.instances}  passed ${sc.passed}`);
  for (const c of checks) {
    const key = manifest.instances.find((i) => i.id === c.key).key;
    const bytes = readFileSync(join(outA, c.key, 'image.png')).length;
    console.log(`   ${c.key} ${key.theme.padEnd(5)} ${String(c.earned.toFixed(1)).padStart(6)} pts  ${String(bytes).padStart(7)} B  ratio ${(bytes / key.scale_bytes).toFixed(4)}  ${c.pass ? '' : 'UNANSWERED '}${/^exact/.test(c.detail ?? '') ? '' : c.detail}`);
  }
  console.log(`   wall ${a.wall.toFixed(1)} s  cpu ${a.cpu} s  rss ${a.rss} MB${b ? `  (2nd run wall ${b.wall.toFixed(1)} s)` : ''}  two runs: ${same}`);
  summary.push(`${name} ${sc.score}`);
}
if (summary.length > 1) console.log('== ' + summary.join(' | '));

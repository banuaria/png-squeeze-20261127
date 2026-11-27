// Draws extra sets with the kit's official generator (program/generator/draw.ts) from seeds of our own, each with its
// reference and keys, into sets/<name>/ (ignored by git): a check that main.ts is not fitted to the practice set.
//   node tools/mksets.mjs [name ...]     default: x1 x2 x3
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = process.env.KIT ?? resolve(ROOT, '../../kits/png-squeeze/kit/png-squeeze-01-run-20261127-kit');
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['x1', 'x2', 'x3'];

for (const name of names) {
  const dir = join(ROOT, 'sets', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'seed'), { recursive: true });
  const seed = createHash('sha256').update('png-squeeze-20261127 extra set ' + name).digest('hex');
  writeFileSync(join(dir, 'seed', 'seed.json'), JSON.stringify({ schema: 'agent-fun/instance-seed/v1', seed }) + '\n');
  const r = spawnSync(process.execPath, [join(KIT, 'program/generator/draw.ts')], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: join(dir, 'seed'), MAKEFUN_OUTPUT_DIR: dir },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error('draw failed: ' + r.stderr);
  console.log('drew', name, seed.slice(0, 12));
}

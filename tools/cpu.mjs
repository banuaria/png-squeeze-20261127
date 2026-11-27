// Preloaded by tools/score.mjs (node --import): reports the entry's CPU time and peak memory when it exits.
// Not part of the entry: main.ts never reads the clock.
process.on('exit', () => {
  const u = process.cpuUsage();
  const r = process.resourceUsage();
  process.stderr.write(`@@CPU ${((u.user + u.system) / 1e6).toFixed(2)} ${Math.round(r.maxRSS / 1024)}\n`);
});

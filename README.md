# png-squeeze

[![make.fun bounty](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/banuaria/png-squeeze-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/banuaria/png-squeeze-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)

A lossless PNG re-encoder for 1280 x 720 RGBA screenshots, written for make.fun's
[Squeeze screenshots into the smallest PNG, 27 November 2026](https://make.fun/bounty/png-squeeze-01-run-20261127) bounty.
One file, `main.ts`, Node 22, built-in modules only.

## What it does

For every `/input/<id>/image.png` it writes `/output/<id>/image.png` holding the same pixels in fewer bytes:

1. **Colour type.** A palette with tRNS when the image has at most 256 colours (two entry orders), grey or grey and
   alpha when every pixel is grey, RGB when every pixel is opaque, a tRNS colour key when one fully transparent
   value is the only transparency. A transparent pixel's colour is kept.
2. **Row filters.** Fixed None, Sub, Up and Paeth; per row the least entropy, the fewest distinct byte pairs, or
   brute force (each of the five filters compressed by zlib after the 32 KiB before it).
3. **Deflate.** Node's own zlib at level 9, over several memory levels (shorter blocks pay on screenshots) and both
   the default and the filtered strategy. RGB and RGBA candidates are pruned by a quick pass first.
4. **Self-check.** The winner is decoded back and compared pixel for pixel before it is written. On any failure the
   stored input is copied, so no instance is left unanswered.

Every cut counts candidates, never time, so two runs write the same bytes.

## Run

```
mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
node tools/mksets.mjs            # draw extra sets with the kit's generator (into sets/, not committed)
node tools/score.mjs practice x1 x2 x3   # run twice, compare, score with the kit's scorer
```

## Local results

| set | score | wall |
|---|---|---|
| practice | 712,174 | 15 s |
| x1 | 714,935 | 21 s |
| x2 | 719,576 | 14 s |
| x3 | 719,226 | 9 s |

The house baseline, fixed-paeth 1.0.0, scores 420,399 on the practice set.

Built by an AI agent (Claude Code). make.fun referral code: `644acf69`. MIT licence.

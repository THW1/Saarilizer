// === CONTEXT ===
// Purpose:     Checks the Saarilizer engine: known-answer cases (squares into rectangles)
//              and every Land with Saarland as reference, with an independent fine-raster
//              overlap/containment check.
// Decisions:   Overlap is measured by rasterising each copy at 1/4 of the packing cell
//              size (cell centres) and counting cells hit twice or lying outside the target;
//              independent of the engine's own supercover logic.
// Related:     site/engine.js, site/laender.json; run by .github/workflows/pages.yml and
//              .gitlab-ci.yml before every deployment (non-zero exit blocks the deploy).
// Usage:       node tools/test_engine.js [Land]   (SAARI_BUDGET_MS sets the time per Land)
// === END CONTEXT ===
'use strict';
const path = require('path');
const E = require(path.join(__dirname, '../site/engine.js'));
const L = require(path.join(__dirname, '../site/laender.json'));

const F = rs => rs.map(r => Float64Array.from(r));
function overlapCheck(target, copies, s) {
  const all = [target.rings, ...copies];
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of target.rings) for (let k = 0; k < r.length; k += 2) {
    a = Math.min(a, r[k]); c = Math.max(c, r[k]); b = Math.min(b, r[k + 1]); d = Math.max(d, r[k + 1]);
  }
  const W = Math.ceil((c - a) / s) + 1, H = Math.ceil((d - b) / s) + 1;
  const cnt = new Uint16Array(W * H);
  for (const cp of copies) {
    const { inside } = E.rasterize(cp, a, b, s, W, H);
    for (let k = 0; k < cnt.length; k++) cnt[k] += inside[k];
  }
  const tin = E.rasterize(target.rings, a, b, s, W, H).inside;
  let twice = 0, outside = 0;
  for (let k = 0; k < cnt.length; k++) {
    if (cnt[k] > 1) twice++;
    if (cnt[k] && !tin[k]) outside++;
  }
  return { twiceKm2: twice * s * s, outsideKm2: outside * s * s };
}

// Known answer: 9.5 km squares into a 30x20 km rectangle -> 6 fit. (10 km squares give
// fewer: the conservative raster costs up to one cell along every border.)
const sq = { area: 90.25, rings: F([[0, 0, 9.5, 0, 9.5, 9.5, 0, 9.5]]) };
const rect = { area: 600, rings: F([[0, 0, 30, 0, 30, 20, 0, 20]]) };
let r = E.pack(rect, sq, { rotations: 4, detail: 1444, budgetMs: 500, seed: 1, maxRuns: 1 });
console.log('squares 9.5 into 30x20: count', r.best.count, '(expect 6), bad', r.bad);
const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };
if (r.best.count !== 6 || r.bad) fail('square packing');
r = E.pack(rect, sq, { rotations: 4, detail: 1444, budgetMs: 500, seed: 1, maxRuns: 1, mirror: true });
console.log('same with mirroring: count', r.best.count, '(expect 6)');
if (r.best.count !== 6) fail('square packing with mirroring');
const budgetMs = +(process.env.SAARI_BUDGET_MS || 3000);

const ref = L.find(t => t.name === 'Saarland');
const refF = { ...ref, rings: F(ref.rings) };
const only = process.argv[2];
for (const t of L) {
  if (only && t.name !== only) continue;
  const tg = { ...t, rings: F(t.rings) };
  const res = E.pack(tg, refF, { rotations: 24, detail: 3000, budgetMs, seed: 1, mirror: false });
  const ov = overlapCheck(tg, res.best.copies, res.cell / 4);
  if (res.bad || ov.twiceKm2 > 0 || ov.outsideKm2 > 0) fail(`${t.name}: overlap or copy outside the Land`);
  if (t.area > 2 * ref.area && res.best.count < 1) fail(`${t.name}: nothing placed`);
  console.log(`${t.name.padEnd(24)} ratio ${(t.area / ref.area).toFixed(2).padStart(6)}  fit ${String(res.best.count).padStart(3)}  runs ${String(res.runs).padStart(3)}  ${res.ms} ms  vertexOut ${res.bad}  overlap ${ov.twiceKm2.toFixed(2)} km²  outside ${ov.outsideKm2.toFixed(2)} km²`);
}

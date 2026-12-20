// === CONTEXT ===
// Purpose:     Packing-quality benchmark: copies placed per Land (Saarland as reference) at a
//              fixed time budget, and the efficiency count / ratio. Used to compare engine versions.
// Usage:       node tools/bench.js [engine.js path] [budget ms] [seed]
// Related:     site/engine.js, site/laender.json
// === END CONTEXT ===
'use strict';
const path = require('path');
const E = require(path.resolve(process.argv[2] || path.join(__dirname, '../site/engine.js')));
const L = require(path.join(__dirname, '../site/laender.json'));
const budgetMs = +(process.argv[3] || 3000), seed = +(process.argv[4] || 1);
const F = rs => rs.map(r => Float64Array.from(r));
const ref = L.find(t => t.code === 'DE-SL'), refF = { ...ref, rings: F(ref.rings) };
let sumN = 0, sumR = 0;
for (const t of L) {
  const ratio = t.area / ref.area;
  if (ratio < 2) continue;
  const res = E.pack({ ...t, rings: F(t.rings) }, refF, { rotations: 24, detail: 3000, budgetMs, seed, ...JSON.parse(process.env.SAARI_OPTS || '{}') });
  sumN += res.best.count; sumR += ratio;
  console.log(`${t.name.padEnd(24)} ratio ${ratio.toFixed(2).padStart(6)}  fit ${String(res.best.count).padStart(3)}  eff ${(100 * res.best.count / ratio).toFixed(0).padStart(3)} %  runs ${res.runs}  bad ${res.bad}`);
}
console.log(`TOTAL copies ${sumN}  sum of ratios ${sumR.toFixed(1)}  overall eff ${(100 * sumN / sumR).toFixed(1)} %`);

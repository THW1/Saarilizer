// === CONTEXT ===
// Purpose:     Checks the Saarilizer engine: known-answer cases (squares into rectangles)
//              and every Land with Saarland as reference, with an independent fine-raster
//              overlap/containment check.
// Decisions:   Overlap is measured by rasterising each copy at 1/4 of the packing cell
//              size (cell centres) and counting cells hit twice or lying outside the target;
//              independent of the engine's own supercover logic.
// Related:     site/engine.js, site/data/DEU.json; run by .github/workflows/pages.yml
//              before every deployment (non-zero exit blocks the deploy).
// Usage:       node tools/test_engine.js [Land]   (SAARI_BUDGET_MS sets the time per Land)
// === END CONTEXT ===
'use strict';
const path = require('path');
const E = require(path.join(__dirname, '../site/engine.js'));
// German Länder from the per-country data file (ids DE-xx, German names).
const L = require(path.join(__dirname, '../site/data/DEU.json')).subs
  .map(u => ({ ...u, code: u.id, name: u.name.de }));

const F = rs => rs.map(r => Float64Array.from(r));
// Data files store components (parts); a whole territory is all parts' rings.
const flat = t => t.parts.flatMap(p => p.rings);
const asRef = t => ({ ...t, parts: t.parts.map(p => ({ area: p.area, rings: F(p.rings) })) });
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
const refF = asRef(ref);
const only = process.argv[2];
for (const t of L) {
  if (only && t.name !== only) continue;
  const tg = { ...t, rings: F(flat(t)) };
  const res = E.pack(tg, refF, { rotations: 24, detail: 3000, budgetMs, seed: 1, mirror: false });
  const ov = overlapCheck(tg, res.best.copies, res.cell / 4);
  if (res.bad || ov.twiceKm2 > 0 || ov.outsideKm2 > 0) fail(`${t.name}: overlap or copy outside the Land`);
  if (t.area > 2 * ref.area && res.best.count < 1) fail(`${t.name}: nothing placed`);
  console.log(`${t.name.padEnd(24)} ratio ${(t.area / ref.area).toFixed(2).padStart(6)}  fit ${String(res.best.count).padStart(3)}  runs ${String(res.runs).padStart(3)}  ${res.ms} ms  vertexOut ${res.bad}  overlap ${ov.twiceKm2.toFixed(2)} km²  outside ${ov.outsideKm2.toFixed(2)} km²`);
}

// Other references, including multi-part ones (Bremen: 2 parts, Mecklenburg-Vorpommern: 3 kept).
for (const [tn, rn] of [['Niedersachsen', 'Bremen'], ['Brandenburg', 'Berlin'], ['Schleswig-Holstein', 'Hamburg'],
                        ['Bayern', 'Mecklenburg-Vorpommern'], ['Bayern', 'Hessen']]) {
  const t = L.find(x => x.name === tn), rf = L.find(x => x.name === rn);
  const tg = { ...t, rings: F(flat(t)) };
  for (const partsPolicy of ['free', 'main']) {
    const res = E.pack(tg, asRef(rf), { rotations: 24, detail: 3000, budgetMs, seed: 1, partsPolicy });
    const ov = overlapCheck(tg, res.best.copies, res.cell / 4);
    const perPart = res.best.part.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {});
    const complete = Object.values(perPart).every(n => n === res.best.count);
    if (res.bad || ov.twiceKm2 > 0 || ov.outsideKm2 > 0) fail(`${rn} in ${tn}: overlap or outside`);
    if (!complete) fail(`${rn} in ${tn}: incomplete copy sets ${JSON.stringify(perPart)}`);
    console.log(`${(rn + ' in ' + tn).padEnd(40)} ${partsPolicy.padEnd(5)} ratio ${(t.area / rf.area).toFixed(2).padStart(6)}  fit ${String(res.best.count).padStart(3)}  parts ${res.parts}  overlap ${ov.twiceKm2.toFixed(2)}  outside ${ov.outsideKm2.toFixed(2)}`);
  }
}

// International: countries and foreign regions (whole countries as multi-part territories).
const C = id => require(path.join(__dirname, `../site/data/${id}.json`));
const unit = (cid, uid) => { const c = C(cid); return uid ? c.subs.find(u => u.id === uid) : c; };
for (const [tg0, rf0, label] of [[unit('FRA'), unit('DEU', 'DE-SL'), 'Saarland in France'],
                                 [unit('DEU'), unit('LUX'), 'Luxembourg in Germany'],
                                 [unit('USA', 'US-TX'), unit('DEU'), 'Germany in Texas'],
                                 [unit('RUS'), unit('DEU'), 'Germany in Russia']]) {
  const tg = { rings: F(flat(tg0)), parts: asRef(tg0).parts };
  const res = E.pack(tg, asRef(rf0), { rotations: 24, detail: 3000, budgetMs: Math.max(budgetMs, 1500), seed: 1 });
  const ov = overlapCheck(tg, res.best.copies, res.cell / 4);
  if (res.bad || ov.twiceKm2 > 0 || ov.outsideKm2 > 0) fail(`${label}: overlap or outside`);
  console.log(`${label.padEnd(40)} ratio ${(tg0.area / rf0.area).toFixed(2).padStart(7)}  fit ${String(res.best.count).padStart(4)}  complete ${res.best.complete}  cell ${res.cell.toFixed(2)} km  overlap ${ov.twiceKm2.toFixed(2)}  outside ${ov.outsideKm2.toFixed(2)}`);
}

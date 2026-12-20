// === CONTEXT ===
// Purpose:     Sanity checks on the generated territory data (site/data) so a data rebuild
//              cannot silently break the page: files present, ids unique, areas plausible,
//              names filled, German Länder complete with official areas.
// Related:     tools/prep_world.py (writes the data), site/index.html (reads it);
//              run in CI before the engine tests.
// Usage:       node tools/test_data.js
// === END CONTEXT ===
'use strict';
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '../site/data');
const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
let errors = 0;
const fail = m => { console.error('FAIL:', m); errors++; };
const ids = new Set();
let regions = 0;
for (const c of idx) {
  if (ids.has(c.id)) fail(`duplicate id ${c.id}`);
  ids.add(c.id);
  const file = path.join(dir, `${c.id}.json`);
  if (!fs.existsSync(file)) { fail(`missing file for ${c.id}`); continue; }
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (doc.special) {  // solar-system easter egg: spheres, no outlines
    for (const u of doc.subs) {
      if (!(u.sphere && u.area > 1e5 && Math.abs(u.area - 4 * Math.PI * u.radius ** 2) < 1)) fail(`${u.id}: bad sphere`);
      if (ids.has(u.id)) fail(`duplicate id ${u.id}`);
      ids.add(u.id);
    }
    continue;
  }
  for (const t of [doc, ...doc.subs]) {
    if (!(t.area >= 5)) fail(`${t.id}: area ${t.area} below 5 km²`);
    if (!t.parts.length || !t.parts.every(p => p.rings.length && p.rings.every(r => r.length >= 6 && r.length % 2 === 0))) fail(`${t.id}: bad rings`);
    if (!t.name || !t.name.de || !t.name.en) fail(`${t.id}: missing name`);
  }
  for (const u of doc.subs) {
    regions++;
    if (ids.has(u.id)) fail(`duplicate id ${u.id}`);
    ids.add(u.id);
  }
  if (doc.subs.length !== c.subs.length) fail(`${c.id}: index lists ${c.subs.length} regions, file ${doc.subs.length}`);
}
const de = JSON.parse(fs.readFileSync(path.join(dir, 'DEU.json'), 'utf8'));
if (de.subs.length !== 16 || !de.subs.every(u => u.official > 0)) fail('Germany: expected 16 Länder with official areas');
if (!de.subs.some(u => u.id === 'DE-SL')) fail('Saarland (DE-SL) missing');
console.log(`${idx.length} countries, ${regions} regions checked, ${errors} errors`);
process.exitCode = errors ? 1 : 0;

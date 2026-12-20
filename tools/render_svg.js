// Debug render of one packing result to SVG (target, copies). Usage: node render_svg.js <Land> <detail> <ms> <out.svg>
'use strict';
const path = require('path'), fs = require('fs');
const E = require(path.join(__dirname, '../site/engine.js'));
// German Länder from the per-country data file (ids DE-xx, German names).
const L = require(path.join(__dirname, '../site/data/DEU.json')).subs
  .map(u => ({ ...u, code: u.id, name: u.name.de }));
const F = rs => rs.map(r => Float64Array.from(r));
// Data files store components (parts); a whole territory is all parts' rings.
const flat = t => t.parts.flatMap(p => p.rings);
const asRef = t => ({ ...t, parts: t.parts.map(p => ({ area: p.area, rings: F(p.rings) })) });
const [name, detail, ms, out] = process.argv.slice(2);
const t = L.find(x => x.name === name), ref = L.find(x => x.name === 'Saarland');
const res = E.pack({ ...t, rings: F(flat(t)) }, asRef(ref), { rotations: 24, detail: +detail, budgetMs: +ms, seed: 1, step: +(process.argv[6]||1), band: +(process.argv[7]||0.12), slack: +(process.argv[8]||0.02) });
let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
for (const r of flat(t)) for (let k = 0; k < r.length; k += 2) { a = Math.min(a, r[k]); c = Math.max(c, r[k]); b = Math.min(b, r[k + 1]); d = Math.max(d, r[k + 1]); }
const P = rs => rs.map(r => 'M' + Array.from({ length: r.length / 2 }, (_, k) => `${(r[2 * k] - a).toFixed(2)} ${(d - r[2 * k + 1]).toFixed(2)}`).join('L') + 'Z').join('');
const cols = ['#0d7680', '#990f3d', '#c47a00'];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -5 ${c - a + 10} ${d - b + 10}" width="800"><rect x="-5" y="-5" width="${c - a + 10}" height="${d - b + 10}" fill="#fff"/><path d="${P(flat(t))}" fill="#eee" stroke="#000" stroke-width="0.6" fill-rule="evenodd"/>${res.best.copies.map((cp, i) => `<path d="${P(cp)}" fill="${cols[i % 3]}" fill-opacity="0.6" stroke="#000" stroke-width="0.3"/>`).join('')}</svg>`;
fs.writeFileSync(out, svg);
console.log(name, 'fit', res.best.count, 'runs', res.runs, 'cell', res.cell.toFixed(3));

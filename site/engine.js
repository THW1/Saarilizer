// === CONTEXT ===
// Purpose:     Packing engine of the Saarilizer: places as many whole copies of a reference
//              territory as it can into a target territory (translation + rotation, optional
//              mirroring), within a time budget. Runs as a Web Worker; also loadable in Node
//              for tests (module.exports).
// Decisions:   Raster greedy instead of NFP + genetic algorithm (SVGnest style): one part
//              shape with many copies, messy multipolygons and holes; raster handles all of
//              them with one code path (design report, "Packing algorithm").
//              Exact conservative raster: the reference mask is its SUPERCOVER (every cell the
//              polygon touches), the target's free cells are those FULLY inside the target.
//              Disjoint cell sets therefore imply no overlap and full containment, without
//              any vector clipping library.
//              Feasibility test uses horizontal runs of the mask plus per-row prefix sums of
//              blocked cells: O(runs) per test instead of O(cells).
//              Placement order: lowest row first (bottom-left), and within a short band of
//              rows the candidate with most blocked neighbour cells wins ("tight fit").
//              Restarts rotate the whole target by a random angle and shift the rotation
//              set by a random offset; the best count is kept.
// Constraints: Plain ES2017, no imports: must run inside a Blob/file Web Worker and in Node.
//              Coordinates are planar km (LAEA per territory, see tools/prep_laender.py).
// Invariants:  Blocked cells only ever grow during one run, so a row in which no orientation
//              fits stays unusable; the row pointer in packOnce relies on that.
//              Mask row 0 is the lowest row of the shape, so anchor gy compares shapes of
//              different orientations by their lowest point.
// Related:     index.html (posts {target, reference, options}, draws "progress"/"done");
//              laender.json (rings as flat [x0,y0,x1,y1,...] arrays, km).
// Tests:       node tools/test_engine.js
// Limitations: Count is a lower bound (heuristic). Cell size trades accuracy for speed:
//              each copy loses about half a cell along its border.
// === END CONTEXT ===
'use strict';

function rotPts(rings, ang, mirror) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return rings.map(r => {
    const o = new Float64Array(r.length);
    for (let k = 0; k < r.length; k += 2) {
      const x = mirror ? -r[k] : r[k], y = r[k + 1];
      o[k] = c * x - s * y; o[k + 1] = s * x + c * y;
    }
    return o;
  });
}

function bbox(rings) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of rings) for (let k = 0; k < r.length; k += 2) {
    if (r[k] < a) a = r[k]; if (r[k] > c) c = r[k];
    if (r[k + 1] < b) b = r[k + 1]; if (r[k + 1] > d) d = r[k + 1];
  }
  return [a, b, c, d];
}

// Even-odd fill by cell centres -> inside; edge traversal (supercover) -> edge.
function rasterize(rings, X0, Y0, s, W, H) {
  const inside = new Uint8Array(W * H), edge = new Uint8Array(W * H);
  const xs = [];
  for (let j = 0; j < H; j++) {
    const yc = Y0 + (j + 0.5) * s;
    xs.length = 0;
    for (const r of rings) {
      const n = r.length;
      for (let k = 0; k < n; k += 2) {
        const x1 = r[k], y1 = r[k + 1], x2 = r[(k + 2) % n], y2 = r[(k + 3) % n];
        if ((y1 <= yc) !== (y2 <= yc)) xs.push(x1 + (yc - y1) * (x2 - x1) / (y2 - y1));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - X0) / s - 0.5));
      const i1 = Math.min(W - 1, Math.floor((xs[k + 1] - X0) / s - 0.5));
      for (let i = i0; i <= i1; i++) inside[j * W + i] = 1;
    }
  }
  const mark = (i, j) => { if (i >= 0 && j >= 0 && i < W && j < H) edge[j * W + i] = 1; };
  for (const r of rings) {
    const n = r.length;
    for (let k = 0; k < n; k += 2) {
      traverse((r[k] - X0) / s, (r[k + 1] - Y0) / s,
        (r[(k + 2) % n] - X0) / s, (r[(k + 3) % n] - Y0) / s, mark);
    }
  }
  return { inside, edge };
}

// Amanatides-Woo grid walk in cell units. At exact corner crossings both side
// cells are marked too, so the walk is a true supercover (no corner clipping missed).
function traverse(x0, y0, x1, y1, mark) {
  let i = Math.floor(x0), j = Math.floor(y0);
  const iE = Math.floor(x1), jE = Math.floor(y1);
  const dx = x1 - x0, dy = y1 - y0, sx = Math.sign(dx), sy = Math.sign(dy);
  const tdx = dx ? 1 / Math.abs(dx) : Infinity, tdy = dy ? 1 / Math.abs(dy) : Infinity;
  let tx = dx ? (sx > 0 ? i + 1 - x0 : x0 - i) * tdx : Infinity;
  let ty = dy ? (sy > 0 ? j + 1 - y0 : y0 - j) * tdy : Infinity;
  mark(i, j);
  for (let guard = 0; (i !== iE || j !== jE) && guard < 100000; guard++) {
    if (tx < ty) { i += sx; tx += tdx; }
    else if (ty < tx) { j += sy; ty += tdy; }
    else { mark(i + sx, j); mark(i, j + sy); i += sx; j += sy; tx += tdx; ty += tdy; }
    mark(i, j);
  }
}

// One orientation of the reference: rotated rings, raster mask as runs, contact ring.
function makeOrientation(refRings, ang, mirror, s) {
  const rings = rotPts(refRings, ang, mirror);
  const [a, b, c, d] = bbox(rings);
  const lx0 = Math.floor(a / s) * s, ly0 = Math.floor(b / s) * s;
  const W = Math.ceil((c - lx0) / s) + 1, H = Math.ceil((d - ly0) / s) + 1;
  const { inside, edge } = rasterize(rings, lx0, ly0, s, W, H);
  const m = new Uint8Array(W * H);
  let cells = 0;
  for (let k = 0; k < m.length; k++) if (inside[k] || edge[k]) { m[k] = 1; cells++; }
  const runs = [], halo = [];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      if (!m[j * W + i]) continue;
      let e = i; while (e + 1 < W && m[j * W + e + 1]) e++;
      runs.push(j, i, e); i = e;
    }
  }
  // 4-neighbour halo, including cells just outside the mask's box (offsets may be -1 or W/H).
  const at = (i, j) => i >= 0 && j >= 0 && i < W && j < H && m[j * W + i];
  for (let j = -1; j <= H; j++) for (let i = -1; i <= W; i++) {
    if (at(i, j)) continue;
    if (at(i - 1, j) || at(i + 1, j) || at(i, j - 1) || at(i, j + 1)) halo.push(i, j);
  }
  // Shrink box to used rows/cols so anchors start at the shape's lowest/leftmost cell.
  let minI = W, minJ = H, maxI = 0, maxJ = 0;
  for (let k = 0; k < runs.length; k += 3) {
    minJ = Math.min(minJ, runs[k]); maxJ = Math.max(maxJ, runs[k]);
    minI = Math.min(minI, runs[k + 1]); maxI = Math.max(maxI, runs[k + 2]);
  }
  for (let k = 0; k < runs.length; k += 3) { runs[k] -= minJ; runs[k + 1] -= minI; runs[k + 2] -= minI; }
  for (let k = 0; k < halo.length; k += 2) { halo[k] -= minI; halo[k + 1] -= minJ; }
  return {
    ang, mirror, rings, runs: Int32Array.from(runs), halo: Int32Array.from(halo), cells,
    w: maxI - minI + 1, h: maxJ - minJ + 1, ox: lx0 + minI * s, oy: ly0 + minJ * s,
  };
}

function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// One greedy run for a fixed global rotation phi of the target.
function packOnce(targetRings, refRings, opt, phi, angOff) {
  const s = opt.cell;
  const tr = rotPts(targetRings, phi, false);
  const [a, b, c, d] = bbox(tr);
  const X0 = a - s, Y0 = b - s, W = Math.ceil((c - X0) / s) + 2, H = Math.ceil((d - Y0) / s) + 2;
  const { inside, edge } = rasterize(tr, X0, Y0, s, W, H);
  const blocked = new Uint8Array(W * H);
  for (let k = 0; k < blocked.length; k++) blocked[k] = inside[k] && !edge[k] ? 0 : 1;
  const W1 = W + 1, pre = new Int32Array(W1 * H);
  const rebuildRow = j => {
    let acc = 0; const o = j * W1, r = j * W;
    pre[o] = 0;
    for (let i = 0; i < W; i++) { acc += blocked[r + i]; pre[o + i + 1] = acc; }
  };
  for (let j = 0; j < H; j++) rebuildRow(j);

  const oris = [];
  const n = opt.rotations;
  for (const mir of opt.mirror ? [false, true] : [false]) {
    for (let k = 0; k < n; k++) oris.push(makeOrientation(refRings, angOff + 2 * Math.PI * k / n, mir, s));
  }
  const fits = (o, gx, gy) => {
    const R = o.runs;
    for (let k = 0; k < R.length; k += 3) {
      const o2 = (gy + R[k]) * W1;
      if (pre[o2 + gx + R[k + 2] + 1] - pre[o2 + gx + R[k + 1]]) return false;
    }
    return true;
  };
  const contact = (o, gx, gy) => {
    const Hl = o.halo; let c2 = 0;
    for (let k = 0; k < Hl.length; k += 2) {
      const i = gx + Hl[k], j = gy + Hl[k + 1];
      if (i < 0 || j < 0 || i >= W || j >= H || blocked[j * W + i]) c2++;
    }
    return c2 / Hl.length;
  };
  const placed = [];
  let rowPtr = 0;
  const step = opt.step || 1;
  const band = Math.max(2, Math.round((opt.band ?? 0.12) * Math.sqrt(oris[0].cells)));
  // Search on the coarse lattice, then polish the winner on the full cell grid.
  const refine = p => {
    let b = p;
    for (let dy = 1 - step; dy < step; dy++) for (let dx = 1 - step; dx < step; dx++) {
      const gx = p.gx + dx, gy = p.gy + dy;
      if (gx < 0 || gy < 0 || gx + p.o.w > W || gy + p.o.h > H || !fits(p.o, gx, gy)) continue;
      const sc = contact(p.o, gx, gy);
      if (sc > b.sc) b = { o: p.o, gx, gy, sc };
    }
    return b;
  };
  for (;;) {
    // Bottom-left band: only anchors whose lowest row lies within `band` rows of the
    // lowest feasible row compete; the share of blocked halo cells wins.
    // Rejected: letting ALL feasible anchors compete on contact (global tight fit) —
    // it fills border pockets first and lost 20-25 % copies on Bayern/Hessen in tests.
    let pool = [], top = -1, firstRow = -1;
    for (let gy = rowPtr; gy < H; gy += step) {
      if (firstRow >= 0 && gy >= firstRow + band) break;
      let rowHas = false;
      for (const o of oris) {
        if (gy + o.h > H) continue;
        for (let gx = 0; gx + o.w <= W; gx += step) {
          if (!fits(o, gx, gy)) continue;
          rowHas = true;
          const sc = contact(o, gx, gy);
          if (sc > top - opt.slack) {
            if (sc > top) { top = sc; pool = pool.filter(p => p.sc > top - opt.slack); }
            pool.push({ o, gx, gy, sc });
          }
        }
      }
      if (rowHas && firstRow < 0) firstRow = gy;
      if (!rowHas && firstRow < 0) rowPtr = gy + step;
    }
    if (!pool.length) break;
    // On restarts, ties (or near-ties within opt.slack) are broken at random. slack > 0
    // cost copies in tests (Bayern 15 -> 14, Hessen 4 -> 3), so the default is 0.
    let best = pool[0];
    if (opt.rnd && pool.length > 1) best = pool[Math.floor(opt.rnd() * pool.length)];
    else for (const p of pool) if (p.sc > best.sc) best = p;
    best = refine(best);
    const { o, gx, gy } = best, R = o.runs;
    for (let k = 0; k < R.length; k += 3) {
      const j = gy + R[k];
      for (let i = gx + R[k + 1]; i <= gx + R[k + 2]; i++) blocked[j * W + i] = 1;
      rebuildRow(j);
    }
    placed.push({ o, tx: X0 + gx * s - o.ox, ty: Y0 + gy * s - o.oy });
  }
  // Back to the target's original frame: rotate placed rings by -phi.
  const cphi = Math.cos(-phi), sphi = Math.sin(-phi);
  const copies = placed.map(p => p.o.rings.map(r => {
    const out = new Float64Array(r.length);
    for (let k = 0; k < r.length; k += 2) {
      const x = r[k] + p.tx, y = r[k + 1] + p.ty;
      out[k] = cphi * x - sphi * y; out[k + 1] = sphi * x + cphi * y;
    }
    return out;
  }));
  return { count: placed.length, copies, mirrored: placed.map(p => p.o.mirror) };
}

function pointIn(rings, x, y) {
  let c = false;
  for (const r of rings) {
    const n = r.length;
    for (let k = 0, l = n - 2; k < n; l = k, k += 2) {
      const yi = r[k + 1], yj = r[l + 1];
      if ((yi > y) !== (yj > y) && x < (r[l] - r[k]) * (y - yi) / (yj - yi) + r[k]) c = !c;
    }
  }
  return c;
}

// Independent sanity check: every copy vertex must lie inside the target (up to 1 m).
function validate(targetRings, copies) {
  let bad = 0;
  for (const cp of copies) for (const r of cp) for (let k = 0; k < r.length; k += 2) {
    if (!pointIn(targetRings, r[k], r[k + 1])) {
      let ok = false;
      for (const [dx, dy] of [[1e-3, 0], [-1e-3, 0], [0, 1e-3], [0, -1e-3]]) {
        if (pointIn(targetRings, r[k] + dx, r[k + 1] + dy)) { ok = true; break; }
      }
      if (!ok) bad++;
    }
  }
  return bad;
}

// Runs restarts until the time budget is spent; reports each improvement.
function pack(target, reference, opt, report) {
  const t0 = Date.now();
  const rnd = mulberry32(opt.seed || 1);
  opt.cell = Math.sqrt(reference.area / opt.detail);
  let best = null, runs = 0;
  do {
    const phi = runs === 0 ? 0 : rnd() * 2 * Math.PI;
    const off = runs === 0 ? 0 : rnd() * 2 * Math.PI / opt.rotations;
    const o2 = runs === 0 ? { ...opt, rnd: null, slack: 0 } : { ...opt, rnd, slack: opt.slack ?? 0 };
    const r = packOnce(target.rings, reference.rings, o2, phi, off);
    runs++;
    if (!best || r.count > best.count) { best = r; report && report({ type: 'progress', best, runs, ms: Date.now() - t0 }); }
    if (opt.maxRuns && runs >= opt.maxRuns) break;
  } while (Date.now() - t0 < opt.budgetMs);
  const bad = validate(target.rings, best.copies);
  return { type: 'done', best, runs, ms: Date.now() - t0, bad, cell: opt.cell };
}

if (typeof module !== 'undefined') {
  module.exports = { pack, packOnce, rasterize, makeOrientation, validate, pointIn };
} else {
  self.onmessage = e => {
    const { target, reference, options } = e.data;
    const toArr = rs => rs.map(r => Float64Array.from(r));
    const t = { ...target, rings: toArr(target.rings) }, ref = { ...reference, rings: toArr(reference.rings) };
    const res = pack(t, ref, options, m => self.postMessage(m));
    self.postMessage(res);
  };
}

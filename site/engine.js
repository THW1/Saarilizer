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
//              Two greedy rules, alternated over restarts (M2):
//              - bottom-left: lowest row first; within a short band of rows the candidate
//                with most blocked neighbour cells wins ("tight fit"); fast.
//              - min-conflict: place the copy that rules out the fewest other feasible
//                placements (least-degree rule for maximum independent sets); slower, best
//                on large targets (Bayern 15 -> 16).
//              Restarts rotate the whole target by a random angle and shift the rotation
//              set by a random offset; the best count is kept.
//              Rejected in M2 (no gain on tools/bench.js): double-lattice seed + greedy fill,
//              ruin-and-recreate, finer cells (detail 6000), 36 rotations.
// Constraints: Plain ES2017, no imports: must run inside a Blob/file Web Worker and in Node.
//              Coordinates are planar km (LAEA per territory, see tools/prep_world.py).
// Invariants:  Blocked cells only ever grow during one run, so a row in which no orientation
//              fits stays unusable; the row pointer in greedy() relies on that. Likewise
//              greedyMinConflict() only ever clears feasibility flags.
//              Mask row 0 is the lowest row of the shape, so anchor gy compares shapes of
//              different orientations by their lowest point.
// Related:     index.html (posts {target, reference, options}, draws "progress"/"done");
//              data/*.json (parts with rings as flat [x0,y0,x1,y1,...] arrays, km).
// Tests:       node tools/test_engine.js (correctness), node tools/bench.js (quality)
// Limitations: Count is a lower bound (heuristic). Cell size trades accuracy for speed:
//              each copy loses about half a cell along its border. Quality plateaus near
//              51 % of the area ratio over the Länder benchmark (68 copies, sum of ratios 133).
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

// CTX: Border-cell walk; the no-overlap and containment guarantee rests on it marking every touched cell.
// Used-by: site/engine.js::rasterize
// Invariant: true supercover (corner crossings mark both neighbours); never stop before the end cell.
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
  // Exactly |iE-i| + |jE-j| unit steps reach the end cell (a corner step counts as two);
  // the bound only stops runaway float drift and can never cut a real walk short.
  const steps = Math.abs(iE - i) + Math.abs(jE - j) + 2;
  for (let guard = 0; (i !== iE || j !== jE) && guard < steps; guard++) {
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
  let sx = 0, sy = 0;
  for (let k = 0; k < runs.length; k += 3) {
    const len = runs[k + 2] - runs[k + 1] + 1;
    sx += len * (runs[k + 1] + runs[k + 2]) / 2; sy += len * runs[k];
  }
  return {
    ang, mirror, rings, runs: Int32Array.from(runs), halo: Int32Array.from(halo), cells,
    cx: Math.round(sx / cells), cy: Math.round(sy / cells),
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

function makeOris(refRings, opt, angOff, part = 0) {
  const oris = [];
  for (const mir of opt.mirror ? [false, true] : [false]) {
    for (let k = 0; k < opt.rotations; k++) {
      const o = makeOrientation(refRings, angOff + 2 * Math.PI * k / opt.rotations, mir, opt.cell);
      o.part = part;
      oris.push(o);
    }
  }
  return oris;
}

// Raster board of one target at global rotation phi: blocked cells, per-row prefix sums of
// blocked cells, and the copies placed so far (orientation + anchor cell).
function makeBoard(targetRings, s, phi) {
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
  const mark = (o, gx, gy, v) => {
    const R = o.runs;
    for (let k = 0; k < R.length; k += 3) {
      const j = gy + R[k];
      blocked.fill(v, j * W + gx + R[k + 1], j * W + gx + R[k + 2] + 1);
      rebuildRow(j);
    }
  };
  const B = { W, H, placed: [], counts: [] };
  B.fits = (o, gx, gy) => {
    const R = o.runs;
    for (let k = 0; k < R.length; k += 3) {
      const o2 = (gy + R[k]) * W1;
      if (pre[o2 + gx + R[k + 2] + 1] - pre[o2 + gx + R[k + 1]]) return false;
    }
    return true;
  };
  B.contact = (o, gx, gy) => {
    const Hl = o.halo; let c2 = 0;
    for (let k = 0; k < Hl.length; k += 2) {
      const i = gx + Hl[k], j = gy + Hl[k + 1];
      if (i < 0 || j < 0 || i >= W || j >= H || blocked[j * W + i]) c2++;
    }
    return c2 / Hl.length;
  };
  B.place = (o, gx, gy) => {
    mark(o, gx, gy, 1); B.placed.push({ o, gx, gy });
    B.counts[o.part] = (B.counts[o.part] || 0) + 1;
  };
  B.countPart = part => B.counts[part] || 0;
  // Removes the last n placed copies of one part. Their cells were free in the base
  // raster (fits() demands it), so clearing them restores the base state exactly.
  B.removeLast = (part, n) => {
    for (let k = B.placed.length - 1; k >= 0 && n > 0; k--) {
      const p = B.placed[k];
      if (p.o.part !== part) continue;
      mark(p.o, p.gx, p.gy, 0); B.placed.splice(k, 1); B.counts[part]--; n--;
    }
  };
  // Placed copies as rings in the target's original frame (rotated back by -phi).
  B.copies = () => {
    const cp = Math.cos(-phi), sp = Math.sin(-phi);
    return B.placed.map(p => p.o.rings.map(r => {
      const tx = X0 + p.gx * s - p.o.ox, ty = Y0 + p.gy * s - p.o.oy;
      const out = new Float64Array(r.length);
      for (let k = 0; k < r.length; k += 2) {
        const x = r[k] + tx, y = r[k + 1] + ty;
        out[k] = cp * x - sp * y; out[k + 1] = sp * x + cp * y;
      }
      return out;
    }));
  };
  return B;
}

// Greedy fill. Bottom-left band: only anchors whose lowest row lies within `band` rows of
// the lowest feasible row compete; the share of blocked halo cells wins.
// Rejected: letting ALL feasible anchors compete on contact (global tight fit) — it fills
// border pockets first and lost 20-25 % copies on Bayern/Hessen in tests.
// opt.cap stops after that many copies of this part are on the board; opt.until (ms
// timestamp) stops at a deadline.
function greedy(B, oris, opt) {
  const { W, H } = B;
  const band = Math.max(2, Math.round((opt.band ?? 0.12) * Math.sqrt(oris[0].cells)));
  let rowPtr = 0, have = opt.cap ? B.countPart(oris[0].part) : 0;
  for (;;) {
    if (opt.cap && have >= opt.cap) return;
    if (opt.until && Date.now() > opt.until) return;
    let pool = [], top = -1, firstRow = -1;
    for (let gy = rowPtr; gy < H; gy++) {
      if (firstRow >= 0 && gy >= firstRow + band) break;
      let rowHas = false;
      for (const o of oris) {
        if (gy + o.h > H) continue;
        for (let gx = 0; gx + o.w <= W; gx++) {
          if (!B.fits(o, gx, gy)) continue;
          rowHas = true;
          const sc = B.contact(o, gx, gy);
          if (sc > top - opt.slack) {
            if (sc > top) { top = sc; pool = pool.filter(p => p.sc > top - opt.slack); }
            pool.push({ o, gx, gy, sc });
          }
        }
      }
      if (rowHas && firstRow < 0) firstRow = gy;
      if (!rowHas && firstRow < 0) rowPtr = gy + 1;
    }
    if (!pool.length) return;
    // Ties (or near-ties within opt.slack) are broken at random when opt.rnd is set.
    let best = pool[0];
    if (opt.rnd && pool.length > 1) best = pool[Math.floor(opt.rnd() * pool.length)];
    else for (const p of pool) if (p.sc > best.sc) best = p;
    B.place(best.o, best.gx, best.gy);
    have++;
  }
}

// Min-conflict greedy: every feasible placement (orientation + anchor) is known; place the
// one that rules out the fewest other feasible placements, estimated as the number of
// feasible placements whose centre lies within +-D cells of its centre (summed-area table).
// This is the classic least-degree rule for maximum independent sets.
function greedyMinConflict(B, oris, opt, rnd) {
  const { W, H } = B, N = W * H;
  const D = Math.round((opt.conflictRadius ?? 0.9) * Math.sqrt(oris[0].cells));
  const feas = oris.map(() => new Uint8Array(N));
  const cnt = new Int32Array(N);
  oris.forEach((o, k) => {
    if (opt.until && Date.now() > opt.until) return;
    for (let gy = 0; gy + o.h <= H; gy++) for (let gx = 0; gx + o.w <= W; gx++) {
      if (B.fits(o, gx, gy)) { feas[k][gy * W + gx] = 1; cnt[(gy + o.cy) * W + gx + o.cx]++; }
    }
  });
  const W1 = W + 1, sat = new Int32Array(W1 * (H + 1));
  const buildSat = () => {
    for (let j = 0; j < H; j++) {
      let row = 0;
      for (let i = 0; i < W; i++) { row += cnt[j * W + i]; sat[(j + 1) * W1 + i + 1] = sat[j * W1 + i + 1] + row; }
    }
  };
  const box = (x, y) => {
    const xa = Math.max(0, x - D), xb = Math.min(W, x + D + 1), ya = Math.max(0, y - D), yb = Math.min(H, y + D + 1);
    return sat[yb * W1 + xb] - sat[ya * W1 + xb] - sat[yb * W1 + xa] + sat[ya * W1 + xa];
  };
  const slack = opt.conflictSlack ?? 0;
  for (;;) {
    if (opt.until && Date.now() > opt.until) return;
    buildSat();
    let bestSc = Infinity, pool = [];
    oris.forEach((o, k) => {
      const f = feas[k];
      for (let a = 0; a < N; a++) {
        if (!f[a]) continue;
        const gx = a % W, gy = (a - gx) / W;
        const sc = box(gx + o.cx, gy + o.cy);
        if (sc <= bestSc * (1 + slack)) {
          if (sc < bestSc) { bestSc = sc; pool = pool.filter(p => p[0] <= bestSc * (1 + slack)); }
          pool.push([sc, k, gx, gy]);
        }
      }
    });
    if (!pool.length) return;
    const pk = rnd && pool.length > 1 ? pool[Math.floor(rnd() * pool.length)] : pool.reduce((p, q) => (q[0] < p[0] ? q : p));
    const o0 = oris[pk[1]];
    B.place(o0, pk[2], pk[3]);
    // Only placements whose box overlaps the new copy's box can have become infeasible.
    oris.forEach((o, k) => {
      const f = feas[k];
      for (let gy = Math.max(0, pk[3] - o.h + 1); gy <= Math.min(H - o.h, pk[3] + o0.h - 1); gy++) {
        for (let gx = Math.max(0, pk[2] - o.w + 1); gx <= Math.min(W - o.w, pk[2] + o0.w - 1); gx++) {
          const a = gy * W + gx;
          if (f[a] && !B.fits(o, gx, gy)) { f[a] = 0; cnt[(gy + o.cy) * W + gx + o.cx]--; }
        }
      }
    });
  }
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

// Independent sanity check: copy vertices must lie inside the target (up to 1 m).
// The guarantee itself comes from the raster construction; this check only catches bugs.
// On huge inputs (thousands of copies in Russia) every stride-th vertex is checked so the
// check stays under ~3e7 point-edge tests.
// ringsOf(i) gives the target rings copy i must lie in (its own target part: parts may sit in
// different planes, e.g. the globe faces of the solar-system egg).
function validate(ringsOf, copies) {
  if (Array.isArray(ringsOf)) { const all = ringsOf; ringsOf = () => all; }
  const tv = Math.max(...copies.map((_, i) => ringsOf(i).reduce((n, r) => n + r.length / 2, 0)), 1);
  const cv = copies.reduce((n, cp) => n + cp.reduce((m, r) => m + r.length / 2, 0), 0);
  const stride = Math.max(1, Math.ceil(cv * tv / 3e7));
  let bad = 0, i = 0;
  copies.forEach((cp, ci) => { const targetRings = ringsOf(ci); for (const r of cp) for (let k = 0; k < r.length; k += 2) {
    if (i++ % stride) continue;
    if (!pointIn(targetRings, r[k], r[k + 1])) {
      let ok = false;
      for (const [dx, dy] of [[1e-3, 0], [-1e-3, 0], [0, 1e-3], [0, -1e-3]]) {
        if (pointIn(targetRings, r[k] + dx, r[k + 1] + dy)) { ok = true; break; }
      }
      if (!ok) bad++;
    }
  } });
  return bad;
}

// Restarts until the time budget is spent, alternating the two greedy rules: run 0 is
// bottom-left (fast first answer), run 1 min-conflict, both at phi = 0; later runs use a
// random global rotation phi, a random rotation offset and randomised tie-breaks.
// Rejected (tested in M2, no gain on the Länder benchmark): a double-lattice seed followed
// by greedy fill (interior too small next to the border), and ruin-and-recreate around a
// random copy (never improved a greedy-complete layout).
// Multi-part references (M3, design report "Non-compact territories"): parts below
// opt.minPartShare of the area are dropped; opt.partsPolicy 'free' (default) packs the
// main part first, then each further part anywhere, capped at the main count, trading
// main copies for space when parts run short; a copy counts once all its parts are
// placed, surplus parts are removed. 'main' packs the main part only.
// Multi-part targets (M4): every target component big enough for some reference part
// gets its own board, so far-apart parts (France with its overseas départements) do not
// blow up one bounding box. Each improvement is reported.
// CTX: Entry point and result contract shared with the page and the tools.
// Used-by: site/engine.js::self.onmessage, site/index.html::run, tools/test_engine.js, tools/bench.js
// Invariant: best.copies/part/set/board/mirrored are parallel arrays; best.board indexes
//            target.parts as passed in (the page maps globe copies back to faces with it).
function pack(target, reference, opt0, report) {
  let opt = { ...opt0 };  // never write into the caller's options
  const t0 = Date.now();
  const rnd = mulberry32(opt.seed || 1);
  const all = reference.parts || [{ area: reference.area, rings: reference.rings }];
  const total = all.reduce((t, p) => t + p.area, 0);
  let parts = all.filter((p, k) => k === 0 || p.area / total >= (opt.minPartShare ?? 0.005));
  if (opt.partsPolicy === 'main') parts = parts.slice(0, 1);
  const usedShare = parts.reduce((t, p) => t + p.area, 0) / total;
  const minPart = Math.min(...parts.map(p => p.area));
  const allT = target.parts || [{ area: Infinity, rings: target.rings }];
  const tidx = allT.map((p, i) => i).filter(i => allT[i].area >= minPart);
  const tparts = tidx.map(i => allT[i]);
  // Cell size: about opt.detail cells per main reference part, but no target board above
  // opt.maxBoardCells (a small reference in a large target, e.g. Bremen in Niedersachsen,
  // would otherwise need millions of cells and one run would outlast the time budget).
  const boxArea = Math.max(1, ...tparts.map(p => { const [a, b, c, d] = bbox(p.rings); return (c - a) * (d - b); }));
  opt.cell = Math.max(Math.sqrt(parts[0].area / opt.detail), Math.sqrt(boxArea / (opt.maxBoardCells || 250000)));
  const countAll = (Bs, k) => Bs.reduce((n, B) => n + B.countPart(k), 0);
  const removeAll = (Bs, k, n) => {
    for (let i = Bs.length - 1; i >= 0 && n > 0; i--) { const c = Math.min(n, Bs[i].countPart(k)); Bs[i].removeLast(k, c); n -= c; }
  };
  let best = null, runs = 0;
  do {
    const first = runs < 2;
    // Every run stops at the deadline; a cut-off run is still a valid (just smaller)
    // layout. The first run gets the whole budget, so a huge ratio (thousands of copies)
    // still shows a partial answer in time; `complete` tells the page.
    opt = { ...opt, until: t0 + opt.budgetMs };
    const phi = first ? 0 : rnd() * 2 * Math.PI;
    const off = first ? 0 : rnd() * 2 * Math.PI / opt.rotations;
    const oris = parts.map((p, k) => makeOris(p.rings, opt, off, k));
    const Bs = tparts.map(p => makeBoard(p.rings, opt.cell, phi));
    const rule = runs % 2 === 1 && opt.minConflict !== false ? 'min-conflict' : 'bottom-left';
    const bl = first ? { ...opt, rnd: null, slack: 0 } : { ...opt, rnd, slack: opt.slack ?? 0 };
    Bs.forEach((B, i) => {
      if (tparts[i].area < parts[0].area) return;
      if (rule === 'min-conflict') {
        greedyMinConflict(B, oris[0], first ? opt : { ...opt, conflictSlack: opt.conflictSlack ?? 0.05 }, first ? null : rnd);
      } else {
        greedy(B, oris[0], bl);
      }
    });
    // Further parts go into the gaps (any board). If they run short, give up half of the
    // missing main copies (the last placed, i.e. one compact area) and fill again.
    for (let round = 0; round < 6 && parts.length > 1; round++) {
      const nMain = countAll(Bs, 0);
      if (!nMain) break;
      for (let k = 1; k < parts.length; k++) {
        for (const B of Bs) {
          const need = nMain - countAll(Bs, k);
          if (need <= 0) break;
          greedy(B, oris[k], { ...bl, cap: B.countPart(k) + need });
        }
      }
      const m = Math.min(...parts.map((_, k) => countAll(Bs, k)));
      if (m === nMain) break;
      removeAll(Bs, 0, Math.ceil((nMain - m) / 2));
    }
    const sets = Math.min(...parts.map((_, k) => countAll(Bs, k)));
    parts.forEach((_, k) => removeAll(Bs, k, countAll(Bs, k) - sets));
    runs++;
    const complete = Date.now() <= t0 + opt.budgetMs;
    if (!best || sets > best.count) {
      const seen = parts.map(() => 0), placed = Bs.flatMap(B => B.placed);
      best = {
        count: sets, rule, complete, copies: Bs.flatMap(B => B.copies()), mirrored: placed.map(p => p.o.mirror),
        part: placed.map(p => p.o.part), set: placed.map(p => seen[p.o.part]++),
        // Index into target.parts (after the size filter is undone below) per copy, so the
        // page can map copies back, e.g. onto the sphere faces of the solar-system egg.
        board: Bs.flatMap((B, i) => B.placed.map(() => tidx[i])),
      };
      report && report({ type: 'progress', best, runs, ms: Date.now() - t0 });
    }
    if (opt.maxRuns && runs >= opt.maxRuns) break;
  } while (Date.now() - t0 < opt.budgetMs);
  const bad = validate(i => allT[best.board[i]].rings, best.copies);
  return { type: 'done', best, runs, ms: Date.now() - t0, bad, cell: opt.cell,
    parts: parts.length, usedShare };
}

if (typeof module !== 'undefined') {
  module.exports = { pack, makeBoard, greedy, greedyMinConflict, mulberry32, makeOris, rasterize, makeOrientation, validate, pointIn };
} else {
  // CTX: Worker message contract. Depends: site/index.html::run (posts {target: {parts},
  // reference: {area, parts}, options}); replies 'progress' messages, then one 'done'.
  self.onmessage = e => {
    const { target, reference, options } = e.data;
    const toArr = rs => rs.map(r => Float64Array.from(r));
    const t = { rings: toArr(target.parts.flatMap(p => p.rings)),
      parts: target.parts.map(p => ({ area: p.area, rings: toArr(p.rings) })) };
    const ref = { ...reference, parts: reference.parts.map(p => ({ area: p.area, rings: toArr(p.rings) })) };
    const res = pack(t, ref, options, m => self.postMessage(m));
    self.postMessage(res);
  };
}

// Two-phase Rubik's Cube solver (Kociemba-style), written for the make.fun
// rubiks-cube-solver bounty. Deterministic: search effort is budgeted by
// node count, never by the clock, so two runs write identical bytes.
//
// Phase 1 drives twist, flip and UD-slice coordinates to the subgroup
// <U,D,R2,L2,F2,B2>; phase 2 solves inside that subgroup. Many phase-1
// solutions are enumerated (also on the inverse cube) and the shortest
// combined solution wins.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Cubie move definitions: corners URF UFL ULB UBR DFR DLF DBL DRB,
// edges UR UF UL UB DR DF DL DB FR FL BL BR. Quarter turns U R F D L B.
const MOVE_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const MOVE_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const MOVE_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const MOVE_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (Kociemba order U R F D L B, 9 each) per cubie.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseCube(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const cols = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLOR.indexOf(cols);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    if (j >= 0) { ep[i] = j; eo[i] = 0; } else { ep[i] = EDGE_COLOR.indexOf(b + a); eo[i] = 1; }
  }
  return { cp, co, ep, eo };
}

function applyMove(c, m) {
  const face = (m / 3) | 0, times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) {
      const from = MOVE_CP[face][to];
      cp[to] = c.cp[from];
      co[to] = (c.co[from] + MOVE_CO[face][to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = MOVE_EP[face][to];
      ep[to] = c.ep[from];
      eo[to] = (c.eo[from] + MOVE_EO[face][to]) & 1;
    }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
  return c;
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

function inverseCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
function twistCoord(co) {
  let x = 0;
  for (let i = 0; i < 7; i++) x = x * 3 + co[i];
  return x;
}
function flipCoord(eo) {
  let x = 0;
  for (let i = 0; i < 11; i++) x = x * 2 + eo[i];
  return x;
}
const CHOOSE = [];
for (let n = 0; n < 13; n++) {
  CHOOSE.push(new Array(13).fill(0));
  CHOOSE[n][0] = 1;
  for (let k = 1; k <= n; k++) CHOOSE[n][k] = CHOOSE[n - 1][k - 1] + CHOOSE[n - 1][k];
}
function sliceCoord(ep) {
  // combinadic rank of the positions holding UD-slice edges (8..11)
  let rank = 0, seen = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) { seen++; rank += CHOOSE[i][seen]; }
  }
  return rank;
}
const SLICE_SOLVED = 494; // positions 8,9,10,11

function permRank(p) {
  let rank = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank = rank * (n - i) + smaller;
  }
  return rank;
}
function permUnrank(rank, n, offset) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i + offset);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320][n - 1 - i];
    const idx = (rank / fact) | 0;
    rank -= idx * fact;
    p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}

// ---------- move tables ----------
function buildTables() {
  const twistMove = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = new Array(8).fill(0);
    let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const c = applyMove({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: co.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) }, m);
      twistMove[t * 18 + m] = twistCoord(c.co);
    }
  }
  const flipMove = new Int32Array(2048 * 18);
  for (let t = 0; t < 2048; t++) {
    const eo = new Array(12).fill(0);
    let x = t, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x & 1; sum += eo[i]; x >>= 1; }
    eo[11] = sum & 1;
    for (let m = 0; m < 18; m++) {
      const c = applyMove({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: eo.slice() }, m);
      flipMove[t * 18 + m] = flipCoord(c.eo);
    }
  }
  const sliceMove = new Int32Array(495 * 18);
  for (let t = 0; t < 495; t++) {
    // unrank combination positions
    const pos = [];
    let r = t;
    for (let k = 4; k >= 1; k--) {
      let p = k - 1;
      while (CHOOSE[p + 1][k] <= r) p++;
      pos.push(p);
      r -= CHOOSE[p][k];
    }
    pos.reverse();
    const ep = new Array(12);
    let ud = 0, sl = 8;
    for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? sl++ : ud++;
    for (let m = 0; m < 18; m++) {
      const c = applyMove({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep.slice(), eo: new Array(12).fill(0) }, m);
      sliceMove[t * 18 + m] = sliceCoord(c.ep);
    }
  }
  // phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  const cornerMove = new Int32Array(40320 * 10);
  for (let t = 0; t < 40320; t++) {
    const cp = permUnrank(t, 8, 0);
    for (let i = 0; i < 10; i++) {
      const c = applyMove({ cp: cp.slice(), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) }, P2[i]);
      cornerMove[t * 10 + i] = permRank(c.cp);
    }
  }
  const udMove = new Int32Array(40320 * 10);
  for (let t = 0; t < 40320; t++) {
    const ep = permUnrank(t, 8, 0).concat([8, 9, 10, 11]);
    for (let i = 0; i < 10; i++) {
      const c = applyMove({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep.slice(), eo: new Array(12).fill(0) }, P2[i]);
      udMove[t * 10 + i] = permRank(c.ep.slice(0, 8));
    }
  }
  const slicePermMove = new Int32Array(24 * 10);
  for (let t = 0; t < 24; t++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(t, 4, 8));
    for (let i = 0; i < 10; i++) {
      const c = applyMove({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: ep.slice(), eo: new Array(12).fill(0) }, P2[i]);
      slicePermMove[t * 10 + i] = permRank(c.ep.slice(8).map((v) => v - 8));
    }
  }
  return { twistMove, flipMove, sliceMove, cornerMove, udMove, slicePermMove, P2 };
}

// BFS pruning table over pairs (a, b) with move tables ta (na x nm), tb (nb x nm).
function pruneTable(na, nb, ta, tb, nm, goalA, goalB) {
  const table = new Int8Array(na * nb).fill(-1);
  const queue = new Int32Array(na * nb);
  let head = 0, tail = 0;
  const start = goalA * nb + goalB;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / nb) | 0, b = cur % nb;
    const d = table[cur] + 1;
    for (let m = 0; m < nm; m++) {
      const nxt = ta[a * nm + m] * nb + tb[b * nm + m];
      if (table[nxt] < 0) { table[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return table;
}

const T = buildTables();
const flipSlicePrune = pruneTable(2048, 495, T.flipMove, T.sliceMove, 18, 0, SLICE_SOLVED);
const twistSlicePrune = pruneTable(2187, 495, T.twistMove, T.sliceMove, 18, 0, SLICE_SOLVED);
const cornerSlicePrune = pruneTable(40320, 24, T.cornerMove, T.slicePermMove, 10, 0, 0);
const udSlicePrune = pruneTable(40320, 24, T.udMove, T.slicePermMove, 10, 0, 0);

// ---------- search ----------
let nodeBudget = 0;

function phase2Search(cp, ud, sp, maxDepth) {
  // IDA*: returns move list (phase-2 move indices) of length <= maxDepth, or null.
  const h0 = Math.max(cornerSlicePrune[cp * 24 + sp], udSlicePrune[ud * 24 + sp]);
  for (let bound = h0; bound <= maxDepth; bound++) {
    const path = [];
    const found = dfs2(cp, ud, sp, bound, -1, path);
    if (found) return path.slice();
    if (nodeBudget <= 0) return null;
  }
  return null;
}
function dfs2(cp, ud, sp, remaining, prevFace, path) {
  if (nodeBudget-- <= 0) return false;
  const h = Math.max(cornerSlicePrune[cp * 24 + sp], udSlicePrune[ud * 24 + sp]);
  if (h > remaining) return false;
  if (remaining === 0) return cp === 0 && ud === 0 && sp === 0;
  for (let i = 0; i < 10; i++) {
    const face = (T.P2[i] / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === (prevFace + 3) % 6 && face < prevFace) continue;
    path.push(i);
    if (dfs2(T.cornerMove[cp * 10 + i], T.udMove[ud * 10 + i], T.slicePermMove[sp * 10 + i], remaining - 1, face, path)) return true;
    path.pop();
    if (nodeBudget <= 0) return false;
  }
  return false;
}

function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (out.length && ((out[out.length - 1] / 3) | 0) === face) {
      const total = (out[out.length - 1] % 3) + 1 + (m % 3) + 1;
      out.pop();
      if (total % 4 !== 0) out.push(face * 3 + (total % 4) - 1);
    } else out.push(m);
  }
  return out;
}

function solveOne(cube, budget) {
  nodeBudget = budget;
  let best = null;
  for (const variant of [cube, inverseCube(cube)]) {
    const twist = twistCoord(variant.co);
    const flip = flipCoord(variant.eo);
    const slice = sliceCoord(variant.ep);
    const h1 = Math.max(flipSlicePrune[flip * 495 + slice], twistSlicePrune[twist * 495 + slice]);
    for (let depth = h1; depth <= 12; depth++) {
      if (best && depth >= best.length) break;
      if (nodeBudget <= 0) break;
      const path = [];
      dfs1(variant, twist, flip, slice, depth, -1, path, (p1) => {
        // phase-2 state after p1
        const c = cloneCube(variant);
        for (const m of p1) applyMove(c, m);
        const cp = permRank(c.cp);
        const ud = permRank(c.ep.slice(0, 8));
        const sp = permRank(c.ep.slice(8).map((v) => v - 8));
        const maxP2 = best ? best.length - p1.length - 1 : 18;
        if (maxP2 < 0) return;
        const p2 = phase2Search(cp, ud, sp, maxP2);
        if (p2) {
          let sol = simplify(p1.concat(p2.map((i) => T.P2[i])));
          if (variant !== cube) {
            // invert: reverse order, invert each power
            sol = sol.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
          }
          if (!best || sol.length < best.length) best = sol;
        }
      });
    }
    if (nodeBudget <= 0) break;
  }
  return best;
}

function dfs1(variant, twist, flip, slice, remaining, prevFace, path, onGoal) {
  if (nodeBudget-- <= 0) return;
  const h = Math.max(flipSlicePrune[flip * 495 + slice], twistSlicePrune[twist * 495 + slice]);
  if (h > remaining) return;
  if (remaining === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) onGoal(path.slice());
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === (prevFace + 3) % 6 && face < prevFace) continue;
    path.push(m);
    dfs1(variant, T.twistMove[twist * 18 + m], T.flipMove[flip * 18 + m], T.sliceMove[slice * 18 + m], remaining - 1, face, path, onGoal);
    path.pop();
    if (nodeBudget <= 0) return;
  }
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const BUDGET_PER_CUBE = 30000000;
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = parseCube(s);
  const sol = solveOne(cube, BUDGET_PER_CUBE) ?? [];
  const text = sol.map((m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]).join(' ');
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text + '\n');
}

// Rubik's Cube solver: Kociemba's two-phase algorithm, implemented from
// scratch in this session for this competition.
//
// A scrambled cube is solved in two stages. Phase 1 moves it into the
// subgroup G1 (corners and edges oriented, middle-slice edges back in the
// middle slice) with any of the 18 face turns. Phase 2 finishes it from
// inside G1, using only turns that stay in G1 (quarter turns of U and D,
// half turns of R, L, F and B). Both phases are iterative-deepening
// depth-first searches (IDA*), guided by pruning tables that hold the
// exact distance-to-goal of cube coordinates. Every table is built at
// start-up by breadth-first search from the solved cube, so the program
// ships no precomputed data at all: only this source file.
//
// The search is deterministic: every limit is a node count, never a wall
// clock, so two runs write identical bytes. After a first solution is
// found, the remaining node budget is spent looking for a shorter one.
//
// Compared with the previous run's solver, this version builds much
// cheaper pruning tables (the slice coordinate enters the pair tables
// only through its combination part, 495 values instead of the full
// 11,880), which cuts table building from ~20 s to ~2 s, and spends the
// saved time on a larger search budget. It also searches in three passes:
// a loose first pass that only needs an answer, a focused pass hunting
// for 21 moves or fewer, and a fallback pass at 22 moves. (A single
// improvement pass at 22 was tried and scored worse: capping the tails
// at 21 from the start focuses the phase-2 effort where it pays.)
//
// Usage (as the competition runs it): node main.ts, reading
// $MAKEFUN_INPUT_DIR/<id>/cube.txt and writing
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt for every instance id.
// Plain JavaScript in a .ts file: no dependencies, nothing installed.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- faces

const FACES = 'URFDLB';
// move m = face * 3 + power: power 0 = quarter turn, 1 = half turn,
// 2 = counter-quarter turn. 18 moves in total.
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
}
// Opposite face of each face: U<->D, R<->L, F<->B.
const OPP = [3, 4, 5, 0, 1, 2];
// Phase-2 moves only: U, U2, U', D, D2, D', R2, L2, F2, B2.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------------------------------------------------------------- cubies
//
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7); edges UR, UF, UL,
// UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11). A cube is cp/co/ep/eo.
// The six quarter turns, as cubie permutations plus orientation deltas:
// applying a turn sends the cubie at position `from` to position `to`,
// where from = cp[to] / ep[to], and adds co[to] / eo[to] to its twist.

// prettier-ignore
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
// prettier-ignore
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
// prettier-ignore
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],  // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],  // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],  // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],  // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],  // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],  // B
];
// prettier-ignore
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (0-based into the 54-letter string, faces U R F D L B,
// nine facelets each) of each corner and each edge, in the order above.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
// prettier-ignore
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
// prettier-ignore
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Apply one quarter turn of `face` to a cubie state (arrays are mutated).
function turnOnce(cp, co, ep, eo, face) {
  const p = BASIC_CP[face];
  const o = BASIC_CO[face];
  const q = BASIC_EP[face];
  const r = BASIC_EO[face];
  const ncp = new Array(8);
  const nco = new Array(8);
  for (let i = 0; i < 8; i++) {
    ncp[i] = cp[p[i]];
    nco[i] = (co[p[i]] + o[i]) % 3;
  }
  const nep = new Array(12);
  const neo = new Array(12);
  for (let i = 0; i < 12; i++) {
    nep[i] = ep[q[i]];
    neo[i] = (eo[q[i]] + r[i]) % 2;
  }
  for (let i = 0; i < 8; i++) {
    cp[i] = ncp[i];
    co[i] = nco[i];
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = nep[i];
    eo[i] = neo[i];
  }
}

// Apply move m (face*3+power) to a cubie state.
function applyMove(cp, co, ep, eo, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnOnce(cp, co, ep, eo, face);
}

// The cube a 54-letter facelet string names, or null when it names none.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
//
// Phase 1 tracks three coordinates of the cube:
//   twist: corner orientation, 3^7 = 2187 values (the 8th follows)
//   flip:  edge orientation, 2^11 = 2048 values
//   sliceComb: which positions the four middle-slice edges (FR, FL, BL,
//          BR) occupy: C(12,4) = 495 values, solved = 0
// Phase 1 is done exactly when twist = flip = sliceComb = 0: that is
// the subgroup G1, where the middle edges are back in the middle slice
// (in any order among themselves), all corners and edges oriented.
// (The full slice coordinate, positions plus order, is NOT the G1 test:
// requiring the middle edges in order as well as in the slice would
// shrink the target set and cost extra moves.)
// Phase 2 tracks, inside G1, three more coordinates:
//   cp:    corner permutation, 8! = 40320 values
//   ep:    permutation of the eight U/D-slice edges, 8! = 40320 values
//   mp:    permutation of the four middle-slice edges, 4! = 24 values
// Phase 2 is done exactly when cp = ep = mp = 0 (with twist/flip/slice 0).

const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];

function twistIndex(co) {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}
function twistFromIndex(idx) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = idx % 3;
    sum += co[i];
    idx = (idx / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipIndex(eo) {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}
function flipFromIndex(idx) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = idx % 2;
    sum += eo[i];
    idx = (idx / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

// Binomial coefficients C(n, k) for n <= 12.
const CHOOSE = [];
for (let n = 0; n <= 12; n++) {
  CHOOSE.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) CHOOSE[n][k] = 1;
    else if (k > n) CHOOSE[n][k] = 0;
    else CHOOSE[n][k] = CHOOSE[n - 1][k - 1] + CHOOSE[n - 1][k];
  }
}

// Rank of a sorted 4-subset of {0..11}: sum of C(p_j, j+1) over its
// elements p_0 < p_1 < p_2 < p_3. Unrank by the greedy inverse.
function combRank(pos) {
  return CHOOSE[pos[3]][4] + CHOOSE[pos[2]][3] + CHOOSE[pos[1]][2] + CHOOSE[pos[0]][1];
}
function combUnrank(rank) {
  const pos = new Array(4);
  let r = rank;
  let prev = 11;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 <= prev && CHOOSE[p + 1][k] <= r) p++;
    pos[k - 1] = p;
    r -= CHOOSE[p][k];
    prev = p - 1;
  }
  return pos;
}

// Lehmer code of a permutation of 0..n-1, and its inverse.
function permIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (rest / f) | 0;
    rest -= d * f;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}

// The combination rank is reversed (494 - rank) so that the solved
// arrangement, middle edges in positions 8..11, is index 0, like every
// other coordinate's solved state.
function sliceCombIndex(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - combRank(pos);
}
function sliceCombFromIndex(idx) {
  const pos = combUnrank(494 - idx);
  const ep = new Array(12);
  const ud = [0, 1, 2, 3, 4, 5, 6, 7];
  let u = 0;
  let m = 0;
  for (let i = 0; i < 12; i++) {
    if (m < 4 && pos[m] === i) {
      ep[i] = 8 + m;
      m++;
    } else {
      ep[i] = ud[u++];
    }
  }
  return ep;
}
function cpIndex(cp) {
  return permIndex(cp);
}
function epIndex(ep) {
  return permIndex(ep.slice(0, 8));
}
function mpIndex(ep) {
  return permIndex(ep.slice(8, 12).map((v) => v - 8));
}

// A solved cube except for one coordinate, for building move tables.
function cubeWith({ co, eo, ep, cp } = {}) {
  return {
    cp: cp ? cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7],
    co: co ? co.slice() : [0, 0, 0, 0, 0, 0, 0, 0],
    ep: ep ? ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: eo ? eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// ---------------------------------------------------------------- move tables
//
// moveTable[coord * 18 + m] = the coordinate after move m. Each table is
// built by applying the move to a cube that carries only that coordinate.

function buildMoveTable(size, fromIndex, toIndex) {
  const table = new Uint16Array(size * 18);
  for (let idx = 0; idx < size; idx++) {
    const c = fromIndex(idx);
    for (let m = 0; m < 18; m++) {
      const cp = c.cp.slice();
      const co = c.co.slice();
      const ep = c.ep.slice();
      const eo = c.eo.slice();
      applyMove(cp, co, ep, eo, m);
      table[idx * 18 + m] = toIndex({ cp, co, ep, eo });
    }
  }
  return table;
}

let TWIST_MOVE;
let FLIP_MOVE;
let SLICE_COMB_MOVE;
let CP_MOVE;
let EP_MOVE;
let MP_MOVE;
// EDGE_PERM18[m][i]: after move m, the edge at position i is the one that
// was at position EDGE_PERM18[m][i]. A plain permutation, valid for every
// move, used to carry the raw edge array through phase 1 (the phase-2
// edge coordinates are only defined inside G1, so they cannot be tracked
// through phase 1 by a move table).
let EDGE_PERM18;

function buildMoveTables() {
  TWIST_MOVE = buildMoveTable(2187, (i) => cubeWith({ co: twistFromIndex(i) }), (c) => twistIndex(c.co));
  FLIP_MOVE = buildMoveTable(2048, (i) => cubeWith({ eo: flipFromIndex(i) }), (c) => flipIndex(c.eo));
  SLICE_COMB_MOVE = buildMoveTable(495, (i) => cubeWith({ ep: sliceCombFromIndex(i) }), (c) => sliceCombIndex(c.ep));
  CP_MOVE = buildMoveTable(40320, (i) => cubeWith({ cp: permFromIndex(i, 8) }), (c) => cpIndex(c.cp));
  EP_MOVE = buildMoveTable(
    40320,
    (i) => cubeWith({ ep: permFromIndex(i, 8).concat([8, 9, 10, 11]) }),
    (c) => epIndex(c.ep),
  );
  MP_MOVE = buildMoveTable(
    24,
    (i) => cubeWith({ ep: [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIndex(i, 4).map((v) => v + 8)) }),
    (c) => mpIndex(c.ep),
  );
  // Compose the edge permutation of each of the 18 moves from the six
  // quarter turns: perm[m][i] = the old position of the edge now at i.
  EDGE_PERM18 = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    let perm = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let k = 0; k < times; k++) {
      const q = BASIC_EP[face];
      const next = new Array(12);
      for (let i = 0; i < 12; i++) next[i] = perm[q[i]];
      perm = next;
    }
    EDGE_PERM18.push(perm);
  }
}

// ---------------------------------------------------------------- pruning tables
//
// prune[state] = exact distance from that coordinate state to its goal,
// found by breadth-first search from the solved state. A search may prune
// any node whose depth plus its pruning value exceeds the depth limit:
// the value never overestimates, so pruning never discards a solution.

// BFS over a pair of coordinates, encoded as a * sizeB + b.
function bfsPrunePair(sizeA, sizeB, moves, moveA, moveB) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  // moveA scaled by sizeB once, so the inner loop adds instead of
  // multiplying, and both rows are hoisted out of the move loop.
  const moveAS = new Int32Array(sizeA * 18);
  for (let i = 0; i < sizeA * 18; i++) moveAS[i] = moveA[i] * sizeB;
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const d = dist[s] + 1;
    const rowA = a * 18;
    const rowB = b * 18;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const n = moveAS[rowA + m] + moveB[rowB + m];
      if (dist[n] === 255) {
        dist[n] = d;
        queue[tail++] = n;
      }
    }
  }
  return dist;
}

const ALL_MOVES = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);

let TWIST_FLIP_PRUNE; // 2187 * 2048, phase 1 orientation distance
let FLIP_SLICE_COMB_PRUNE; // 2048 * 495, edge orientation + slice positions
let TWIST_SLICE_COMB_PRUNE; // 2187 * 495, corner orientation + slice positions
let CP_MP_PRUNE; // 40320 * 24, phase 2 corner+middle distance
let EP_MP_PRUNE; // 40320 * 24, phase 2 U/D-edge+middle distance

function buildPruneTables() {
  TWIST_FLIP_PRUNE = bfsPrunePair(2187, 2048, ALL_MOVES, TWIST_MOVE, FLIP_MOVE);
  FLIP_SLICE_COMB_PRUNE = bfsPrunePair(2048, 495, ALL_MOVES, FLIP_MOVE, SLICE_COMB_MOVE);
  TWIST_SLICE_COMB_PRUNE = bfsPrunePair(2187, 495, ALL_MOVES, TWIST_MOVE, SLICE_COMB_MOVE);
  CP_MP_PRUNE = bfsPrunePair(40320, 24, PHASE2_MOVES, CP_MOVE, MP_MOVE);
  EP_MP_PRUNE = bfsPrunePair(40320, 24, PHASE2_MOVES, EP_MOVE, MP_MOVE);
}

// Two nested depth-first searches. The outer search (phase 1) walks the
// 18 moves, skipping any move on the same face as the previous one, and
// any move on the opposite face that would break the canonical order of
// that axis (only U then D, R then L, F then B are kept): two turns on
// opposite faces commute, so every sequence can be reordered into the
// canonical order without getting longer, and the tree shrinks by about
// a third. Phase 1 is run by iterative deepening on its own depth: for
// each depth d1, the search enumerates the phase-1 sequences of exactly
// that length, and only at the endpoints that land in G1 does it try
// phase 2. Trying phase 2 at every G1 node along the way burns the
// budget on long tails from shallow nodes, while the same state is
// reached as an endpoint of its own depth's pass, with the right tail
// limit there. The inner search (phase 2) tries to finish the cube
// within the remaining depth, using only the 10 G1 moves, with the same
// same/opposite-face rule, the first phase-2 move also restricted
// against the last phase-1 move. Both searches prune with their pruning
// tables, which never overestimate the remaining distance.
//
// The phase-1 depth is capped at 15: a short solution never needs a
// longer phase 1 with a tail under 6, and the enumeration past that is
// not affordable. (An earlier version capped it at 13 and tested G1
// with the full slice coordinate, which shrank the target set and cost
// extra moves; both are fixed here.)

const D1_CAP = 15;

let nodes = 0; // nodes visited in the current attempt
let nodeCap = 0; // attempt stops once nodes passes this
let aborted = false;

function phase2Depth(cp, ep, mp) {
  const a = CP_MP_PRUNE[cp * 24 + mp];
  const b = EP_MP_PRUNE[ep * 24 + mp];
  return a > b ? a : b;
}

function search2(depth, limit, lastFace, cp, ep, mp, path) {
  if (cp === 0 && ep === 0 && mp === 0) return true;
  if (depth === limit) return false;
  if (depth + phase2Depth(cp, ep, mp) > limit) return false;
  for (let k = 0; k < PHASE2_MOVES.length; k++) {
    const m = PHASE2_MOVES[k];
    const face = (m / 3) | 0;
    if (lastFace >= 0 && (face === lastFace || (face === OPP[lastFace] && face < lastFace))) continue;
    if (++nodes > nodeCap) {
      aborted = true;
      return false;
    }
    const ncp = CP_MOVE[cp * 18 + m];
    const nep = EP_MOVE[ep * 18 + m];
    const nmp = MP_MOVE[mp * 18 + m];
    path.push(m);
    if (search2(depth + 1, limit, face, ncp, nep, nmp, path)) return true;
    path.pop();
    if (aborted) return false;
  }
  return false;
}

function phase1Depth(twist, flip, sliceComb) {
  // The three pair tables: each refines the single coordinates.
  let best = TWIST_FLIP_PRUNE[twist * 2048 + flip];
  const e = FLIP_SLICE_COMB_PRUNE[flip * 495 + sliceComb];
  if (e > best) best = e;
  const f = TWIST_SLICE_COMB_PRUNE[twist * 495 + sliceComb];
  if (f > best) best = f;
  return best;
}

// Try phase 2 from a G1 node reached in `depth` phase-1 moves, whose
// last move was on `lastFace`. Tails are tried from the lower bound
// upward, only while the total would still improve on the best solution
// found so far. path1: the phase-1 moves so far; epBuf holds one edge
// array per depth, so the phase-2 coordinates are read from the cube
// the search actually holds at this node.
let bestSol = null;
let bestLen = 23;
let hardLimit = 22;
let epBuf = null;
// When set, the search stops as soon as the first solution is recorded:
// the loose first pass only needs an answer, not a good one.
let stopAtFirst = false;
let stopNow = false;

// Per-depth scratch arrays for the greedy candidate lists in search1:
// heuristic, move, twist, flip, sliceComb, cp.
let ordH = null;
let ordM = null;
let ordT = null;
let ordF = null;
let ordC = null;
let ordG = null;

function startPhase2(depth, lastFace, cp, path1) {
  const epArr = epBuf[depth];
  const ep = epIndex(epArr);
  const mp = mpIndex(epArr);
  const h2 = phase2Depth(cp, ep, mp);
  for (let d2 = h2; depth + d2 < bestLen; d2++) {
    const tail = [];
    if (search2(0, d2, lastFace, cp, ep, mp, tail)) {
      bestSol = path1.concat(tail);
      bestLen = bestSol.length;
      if (stopAtFirst) stopNow = true;
      return;
    }
    if (aborted) return;
  }
}

// The phase-1 depth-first search to exactly d1Limit phase-1 moves.
// path1: phase-1 moves so far. epBuf holds one edge array per depth, so
// a descendant never overwrites an ancestor's array.
function search1(depth, d1Limit, lastFace, twist, flip, sliceComb, cp, path1) {
  if (depth === d1Limit) {
    if (twist === 0 && flip === 0 && sliceComb === 0) startPhase2(depth, lastFace, cp, path1);
    return;
  }
  if (depth + phase1Depth(twist, flip, sliceComb) > d1Limit) return;
  const epArr = epBuf[depth];
  const nextEp = epBuf[depth + 1];
  // Greedy move order: try first the moves whose child is closest to G1.
  // This steers the depth-first search along near-shortest paths into G1
  // instead of wandering the tree in a fixed order. Ties break by move
  // number, so the order is deterministic. The candidate lists live in
  // per-depth scratch arrays, so no array is allocated per node.
  const oh = ordH[depth];
  const om = ordM[depth];
  const ot = ordT[depth];
  const of = ordF[depth];
  const oc = ordC[depth];
  const og = ordG[depth];
  let nCand = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (lastFace >= 0 && (face === lastFace || (face === OPP[lastFace] && face < lastFace))) continue;
    const ntwist = TWIST_MOVE[twist * 18 + m];
    const nflip = FLIP_MOVE[flip * 18 + m];
    oh[nCand] = phase1Depth(ntwist, nflip, SLICE_COMB_MOVE[sliceComb * 18 + m]);
    om[nCand] = m;
    ot[nCand] = ntwist;
    of[nCand] = nflip;
    oc[nCand] = CP_MOVE[cp * 18 + m];
    og[nCand] = SLICE_COMB_MOVE[sliceComb * 18 + m];
    nCand++;
  }
  // Selection sort by (key, move): at most 15 candidates, and the sort
  // is in place in the scratch arrays.
  for (let a = 0; a < nCand; a++) {
    let best = a;
    for (let b = a + 1; b < nCand; b++) {
      if (oh[b] < oh[best] || (oh[b] === oh[best] && om[b] < om[best])) best = b;
    }
    if (best !== a) {
      let t;
      t = oh[a]; oh[a] = oh[best]; oh[best] = t;
      t = om[a]; om[a] = om[best]; om[best] = t;
      t = ot[a]; ot[a] = ot[best]; ot[best] = t;
      t = of[a]; of[a] = of[best]; of[best] = t;
      t = oc[a]; oc[a] = oc[best]; oc[best] = t;
      t = og[a]; og[a] = og[best]; og[best] = t;
    }
  }
  for (let k = 0; k < nCand; k++) {
    const m = om[k];
    const face = (m / 3) | 0;
    if (++nodes > nodeCap) {
      aborted = true;
      return;
    }
    const ntwist = ot[k];
    const nflip = of[k];
    const ncp = oc[k];
    const nsliceComb = og[k];
    const perm = EDGE_PERM18[m];
    for (let i = 0; i < 12; i++) nextEp[i] = epArr[perm[i]];
    path1.push(m);
    search1(depth + 1, d1Limit, face, ntwist, nflip, nsliceComb, ncp, path1);
    path1.pop();
    if (aborted || stopNow) return;
  }
}

// One bounded search: the best solution of at most maxLen moves found
// within cap nodes, or null. Phase 1 is searched by iterative deepening
// on its own depth, from its lower bound up to D1_CAP (and never past
// the point where even a zero-move tail could still improve on the best
// solution so far). beatLen, when given, is the length to beat: the
// search only records solutions shorter than it, and never longer than
// maxLen.
function boundedSearch(cube, maxLen, cap, beatLen, firstOnly) {
  const twist = twistIndex(cube.co);
  const flip = flipIndex(cube.eo);
  const sliceComb = sliceCombIndex(cube.ep);
  const cp = cpIndex(cube.cp);
  if (twist === 0 && flip === 0 && sliceComb === 0 && cp === 0 && epIndex(cube.ep) === 0 && mpIndex(cube.ep) === 0) {
    return { best: [], spent: 0 };
  }
  nodes = 0;
  nodeCap = cap;
  aborted = false;
  stopAtFirst = firstOnly === true;
  stopNow = false;
  bestSol = null;
  bestLen = beatLen === undefined ? maxLen + 1 : Math.min(beatLen, maxLen + 1);
  hardLimit = maxLen;
  epBuf = [];
  ordH = [];
  ordM = [];
  ordT = [];
  ordF = [];
  ordC = [];
  ordG = [];
  for (let d = 0; d < 16; d++) {
    epBuf.push(new Array(12));
    ordH.push(new Array(18));
    ordM.push(new Array(18));
    ordT.push(new Array(18));
    ordF.push(new Array(18));
    ordC.push(new Array(18));
    ordG.push(new Array(18));
  }
  for (let i = 0; i < 12; i++) epBuf[0][i] = cube.ep[i];
  const lb = phase1Depth(twist, flip, sliceComb);
  const d1Max = Math.max(lb, Math.min(bestLen - 1, D1_CAP));
  for (let d1 = lb; d1 <= d1Max; d1++) {
    search1(0, d1, -1, twist, flip, sliceComb, cp, []);
    if (aborted || stopNow) break;
    if (d1 + 1 >= bestLen) break;
  }
  return { best: bestSol, spent: nodes };
}

// Solve one cube with a node budget, returning the best solution found.
// Three passes. First, a loose search (at most 26 moves) that only needs
// an answer, so a hard cube never scores nothing. Second, the bulk of the
// budget hunts for 21 moves or fewer, with phase-2 tails capped by that
// bound so each G1 node costs far less to test. Third, if nothing of 21
// or fewer turned up, the rest of the budget tries 22 moves.
function solveCube(cube, budget) {
  let spent = 0;
  let best = null;
  const quickCap = Math.min(400000, Math.floor(budget / 4));
  const quick = boundedSearch(cube, 26, quickCap, undefined, true);
  spent += quick.spent;
  if (quick.best !== null) best = quick.best;
  if (spent < budget) {
    const cap2 = Math.floor((budget - spent) * 0.65);
    const r = boundedSearch(cube, 21, cap2, best === null ? undefined : best.length, false);
    spent += r.spent;
    if (r.best !== null && (best === null || r.best.length < best.length)) best = r.best;
  }
  if (spent < budget && (best === null || best.length > 21)) {
    const r = boundedSearch(cube, 22, budget - spent, best === null ? undefined : best.length, false);
    spent += r.spent;
    if (r.best !== null && (best === null || r.best.length < best.length)) best = r.best;
  }
  return { best, spent };
}

// ---------------------------------------------------------------- driver
//
// Node budget for the whole run. The tables are built once, then the
// budget is shared across the ten cubes: each cube is offered an equal
// share of what is left, and whatever it does not spend rolls over to
// the cubes after it. Node counts, not wall time, decide everything, so
// the output is identical on every run.
const TOTAL_NODE_BUDGET = 60000000;

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruneTables();
  const ids = readdirSync(inputDir).sort();
  let pool = TOTAL_NODE_BUDGET;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = cubeFromFacelets(text);
    let moves = [];
    if (cube !== null) {
      const share = Math.floor(pool / (ids.length - i));
      const { best, spent } = solveCube(cube, share);
      pool -= spent;
      if (best !== null) moves = best;
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

main();

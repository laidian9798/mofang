// Rubik's Cube solver for make.fun bounty
// "Build the best Rubik's Cube solver, 29 November 2026"
// Node 22 entrypoint: reads MAKEFUN_INPUT_DIR/<id>/cube.txt (54-char Kociemba
// facelet string, faces U,R,F,D,L,B) and writes
// MAKEFUN_OUTPUT_DIR/<id>/solution.txt (space-separated moves, half-turn metric).
//
// Method: Kociemba two-phase search, implemented from scratch here.
//   Phase 1: reach the subgroup G1 (all corners/edges oriented, middle-slice
//   edges in the middle slice) with pruning tables (slice x twist, slice x flip).
//   Phase 2: solve inside G1 with pruning tables (middle x corner-perm,
//   middle x edge-perm). Iterative deepening on total depth finds short
//   solutions; every cube here is a 16-18 move scramble, so optimal
//   solutions are at most 18 moves.
// Determinism: all cutoffs are fixed node budgets, never wall-clock time, so
// two executions write identical bytes. No network, no randomness, no files
// read besides the instances.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (cubie representation, Kociemba conventions)
// Faces: U=0, R=1, F=2, D=3, L=4, B=5. Corners: URF=0, UFL=1, ULB=2, UBR=3,
// DFR=4, DLF=5, DBL=6, DRB=7. Edges: UR=0, UF=1, UL=2, UB=3, DR=4, DF=5,
// DL=6, DB=7, FR=8, FL=9, BL=10, BR=11.
// ---------------------------------------------------------------------------
const FACE = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 } as const;
const FACE_LETTER = ['U', 'R', 'F', 'D', 'L', 'B'];
// move index = face * 3 + power, power 0 = 90 deg clockwise, 1 = 180, 2 = 270.
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) {
  MOVE_NAMES.push(FACE_LETTER[f], FACE_LETTER[f] + '2', FACE_LETTER[f] + "'");
}

// Corner permutation / orientation for one clockwise quarter turn of each face.
const CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
// Edge permutation / orientation for one clockwise quarter turn of each face.
const EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

// Facelet positions (Kociemba order: U 0-8, R 9-17, F 18-26, D 27-35,
// L 36-44, B 45-53) of each cubie. For a corner, entry [0] is its U/D
// facelet; for an edge, entry [0] is its U/D facelet (UD edges) or its
// F/B facelet (middle-slice edges).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR: number[][] = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_COLOR: number[][] = [
  [0, 1], [0, 2], [0, 4], [0, 5],
  [3, 1], [3, 2], [3, 4], [3, 5],
  [2, 1], [2, 4], [5, 4], [5, 1],
];

interface Cubie {
  cp: number[]; // corner permutation, 8 entries
  co: number[]; // corner orientation, 8 entries 0..2
  ep: number[]; // edge permutation, 12 entries
  eo: number[]; // edge orientation, 12 entries 0..1
}

function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// The 18 move cubes: base quarter turn composed with itself for 2 and 3.
interface MoveCube { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
function composeMove(a: MoveCube, b: MoveCube): MoveCube {
  // Apply a, then b. After a, position i holds a's cubie; b then moves the
  // cubie from position b.cp[i] into position i (kit's cornerMultiply rule).
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}
const MOVE_CUBES: MoveCube[] = [];
for (let f = 0; f < 6; f++) {
  const base: MoveCube = { cp: CP[f], co: CO[f], ep: EP[f], eo: EO[f] };
  const dbl = composeMove(base, base);
  const tri = composeMove(dbl, base);
  MOVE_CUBES.push(base, dbl, tri);
}

function applyMove(c: Cubie, m: number): Cubie {
  const mc = MOVE_CUBES[m];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = c.cp[mc.cp[i]];
    co[i] = (c.co[mc.cp[i]] + mc.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = c.ep[mc.ep[i]];
    eo[i] = (c.eo[mc.ep[i]] + mc.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

// Parse a 54-letter facelet string (letters U,R,F,D,L,B) into a cubie cube.
function faceletsToCubie(s: string): Cubie | null {
  if (s.length !== 54) return null;
  const f: number[] = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    const v = (FACE as Record<string, number>)[s[i]];
    if (v === undefined) return null;
    f[i] = v;
  }
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  for (let i = 0; i < 8; i++) {
    const cols = [f[CORNER_FACELET[i][0]], f[CORNER_FACELET[i][1]], f[CORNER_FACELET[i][2]]];
    let cubie = -1;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if ((cc[0] === cols[0] || cc[0] === cols[1] || cc[0] === cols[2]) &&
          (cc[1] === cols[0] || cc[1] === cols[1] || cc[1] === cols[2]) &&
          (cc[2] === cols[0] || cc[2] === cols[1] || cc[2] === cols[2])) { cubie = j; break; }
    }
    if (cubie < 0) return null;
    cp[i] = cubie;
    // orientation: position of the U/D colour inside this corner's triple.
    let ori = -1;
    for (let k = 0; k < 3; k++) if (cols[k] === 0 || cols[k] === 3) { ori = k; break; }
    if (ori < 0) return null;
    co[i] = ori;
  }
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    const a = f[EDGE_FACELET[i][0]];
    const b = f[EDGE_FACELET[i][1]];
    let cubie = -1;
    for (let j = 0; j < 12; j++) {
      if ((EDGE_COLOR[j][0] === a && EDGE_COLOR[j][1] === b) ||
          (EDGE_COLOR[j][0] === b && EDGE_COLOR[j][1] === a)) { cubie = j; break; }
    }
    if (cubie < 0) return null;
    ep[i] = cubie;
    // Orientation follows the kit: 0 iff the colour at the first facelet
    // equals the first colour of the identified edge cubie.
    eo[i] = (a === EDGE_COLOR[cubie][0]) ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

function cubieToFacelets(c: Cubie): string {
  const f = new Array<number>(54);
  // Centres never move.
  f[4] = 0; f[13] = 1; f[22] = 2; f[31] = 3; f[40] = 4; f[49] = 5;
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_COLOR[c.cp[i]];
    for (let k = 0; k < 3; k++) f[CORNER_FACELET[i][(k + c.co[i]) % 3]] = cols[k];
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_COLOR[c.ep[i]];
    if (c.eo[i] === 0) { f[EDGE_FACELET[i][0]] = cols[0]; f[EDGE_FACELET[i][1]] = cols[1]; }
    else { f[EDGE_FACELET[i][0]] = cols[1]; f[EDGE_FACELET[i][1]] = cols[0]; }
  }
  return f.map((v) => FACE_LETTER[v]).join('');
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Coordinates
// twist: base-3 number of co[0..6]; flip: base-2 of eo[0..10];
// slice: combination index of the 4 middle-slice edges (ep 8..11) among 12;
// cornerPerm / edgePerm: Lehmer codes; middlePerm: Lehmer code of ep[8..11].
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function flipOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i];
  return t;
}
function sliceOf(c: Cubie): number {
  // Combinadic rank of the 4 positions holding a middle-slice edge, counted
  // from the end so the solved cube (positions 8,9,10,11) has rank 0:
  // rank = sum over the j-th such position p from the largest of C(11-p, j+1).
  let idx = 0;
  let seen = 0;
  for (let i = 11; i >= 0; i--) {
    if (c.ep[i] >= 8) {
      idx += binom(11 - i, seen + 1);
      seen++;
    }
  }
  return idx;
}
function permCode(p: number[], n: number): number {
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}
function cornerPermOf(c: Cubie): number { return permCode(c.cp, 8); }
function edgePermOf(c: Cubie): number { return permCode(c.ep.slice(0, 8), 8); }
function middlePermOf(c: Cubie): number {
  return permCode([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8], 4);
}

function decodeTwist(t: number): Cubie {
  const co = new Array<number>(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = Math.floor(t / 3); }
  co[7] = (3 - (sum % 3)) % 3;
  const c = solvedCubie();
  c.co = co;
  return c;
}
function decodeFlip(t: number): Cubie {
  const eo = new Array<number>(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = t % 2; sum += eo[i]; t = Math.floor(t / 2); }
  eo[11] = sum % 2;
  const c = solvedCubie();
  c.eo = eo;
  return c;
}
function decodeSlice(idx: number): Cubie {
  // Unrank the from-the-end combinadic: q_j = 11 - p_{3-j} with
  // rank = C(q_0,1) + C(q_1,2) + C(q_2,3) + C(q_3,4), q_0<q_1<q_2<q_3.
  const q: number[] = new Array<number>(4);
  let remaining = idx;
  for (let j = 3; j >= 0; j--) {
    let p = j;
    while (binom(p + 1, j + 1) <= remaining) p++;
    q[j] = p;
    remaining -= binom(p, j + 1);
  }
  const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  const c = solvedCubie();
  const mid = [8, 9, 10, 11];
  const ud = [0, 1, 2, 3, 4, 5, 6, 7];
  let mi = 0, ui = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) c.ep[i] = mid[mi++];
    else c.ep[i] = ud[ui++];
  }
  return c;
}
function decodePerm(code: number, n: number, base: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(base + i);
  const p: number[] = new Array<number>(n);
  let rest = code;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = Math.floor(rest / f);
    p[i] = avail[q];
    avail.splice(q, 1);
    rest -= q * f;
  }
  return p;
}

// Coordinate move tables, built once from the cubie move tables.
function buildCoordMoveTable(
  size: number,
  decode: (v: number) => Cubie,
  encode: (c: Cubie) => number,
): Uint16Array {
  const table = new Uint16Array(size * 18);
  for (let v = 0; v < size; v++) {
    const base = decode(v);
    for (let m = 0; m < 18; m++) table[v * 18 + m] = encode(applyMove(base, m));
  }
  return table;
}

// ---------------------------------------------------------------------------
// Coordinate move tables (built once, from the cubie move tables).
// ---------------------------------------------------------------------------
const TWIST_SIZE = 2187;
const FLIP_SIZE = 2048;
const SLICE_SIZE = 495;
const CORNER_SIZE = 40320;
const EDGE_SIZE = 40320;
const MIDDLE_SIZE = 24;

function buildTwistMove(): Uint16Array {
  const t = new Uint16Array(TWIST_SIZE * 18);
  for (let v = 0; v < TWIST_SIZE; v++) {
    const co = decodeTwist(v).co;
    for (let m = 0; m < 18; m++) {
      const mc = MOVE_CUBES[m];
      let nv = 0;
      for (let i = 0; i < 7; i++) nv = nv * 3 + ((co[mc.cp[i]] + mc.co[i]) % 3);
      t[v * 18 + m] = nv;
    }
  }
  return t;
}
function buildFlipMove(): Uint16Array {
  const t = new Uint16Array(FLIP_SIZE * 18);
  for (let v = 0; v < FLIP_SIZE; v++) {
    const eo = decodeFlip(v).eo;
    for (let m = 0; m < 18; m++) {
      const mc = MOVE_CUBES[m];
      let nv = 0;
      for (let i = 0; i < 11; i++) nv = nv * 2 + ((eo[mc.ep[i]] + mc.eo[i]) % 2);
      t[v * 18 + m] = nv;
    }
  }
  return t;
}
function buildSliceMove(): Uint16Array {
  const t = new Uint16Array(SLICE_SIZE * 18);
  for (let v = 0; v < SLICE_SIZE; v++) {
    const ep = decodeSlice(v).ep;
    for (let m = 0; m < 18; m++) {
      const mc = MOVE_CUBES[m];
      const nep = new Array<number>(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[mc.ep[i]];
      t[v * 18 + m] = sliceOf({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: nep, eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    }
  }
  return t;
}
function buildCornerMove(): Uint16Array {
  const t = new Uint16Array(CORNER_SIZE * 18);
  for (let v = 0; v < CORNER_SIZE; v++) {
    const cp = decodePerm(v, 8, 0);
    for (let m = 0; m < 18; m++) {
      const mc = MOVE_CUBES[m];
      const ncp = new Array<number>(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[mc.cp[i]];
      t[v * 18 + m] = permCode(ncp, 8);
    }
  }
  return t;
}
function buildEdgeMove(): Uint16Array {
  const t = new Uint16Array(EDGE_SIZE * 18);
  for (let v = 0; v < EDGE_SIZE; v++) {
    const ep = decodePerm(v, 8, 0);
    for (let m = 0; m < 18; m++) {
      const mc = MOVE_CUBES[m];
      const nep = new Array<number>(8);
      for (let i = 0; i < 8; i++) nep[i] = ep[mc.ep[i]];
      t[v * 18 + m] = permCode(nep, 8);
    }
  }
  return t;
}
function buildMiddleMove(): Uint16Array {
  const t = new Uint16Array(MIDDLE_SIZE * 18);
  for (let v = 0; v < MIDDLE_SIZE; v++) {
    const ep = decodePerm(v, 4, 8);
    for (const m of PHASE2_MOVES) {
      const mc = MOVE_CUBES[m];
      const nep = new Array<number>(4);
      // ep[i] is the edge at position 8+i, so the source position
      // mc.ep[8+i] must be shifted back into 0..3 to index it.
      for (let i = 0; i < 4; i++) nep[i] = ep[mc.ep[8 + i] - 8] - 8;
      t[v * 18 + m] = permCode(nep, 4);
    }
  }
  return t;
}

// ---------------------------------------------------------------------------
// Pruning tables (breadth-first search from the solved state).
// index = a * sizeB + b; value = distance (0..12), -1 unreached.
// ---------------------------------------------------------------------------
function buildPrune(sizeA: number, sizeB: number, moveA: Uint16Array, moveB: Uint16Array, moves: number[]): Int8Array {
  const table = new Int8Array(sizeA * sizeB).fill(-1);
  table[0] = 0;
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  let depth = 0;
  while (head < tail) {
    const levelEnd = tail;
    depth++;
    while (head < levelEnd) {
      const s = queue[head++];
      const a = Math.floor(s / sizeB);
      const b = s % sizeB;
      for (const m of moves) {
        const ns = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
        if (table[ns] < 0) {
          table[ns] = depth;
          queue[tail++] = ns;
        }
      }
    }
  }
  return table;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase 2 moves only: U/D any turn, R/L/F/B half turns.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

// ---------------------------------------------------------------------------
// Two-phase search (iterative deepening, deterministic node budgets).
// ---------------------------------------------------------------------------
class SearchAbort extends Error {}
class Phase2Abort extends Error {}

// Is a move a phase-2 move (U/D any turn, R/L/F/B half turn)?
const IS_PHASE2 = new Uint8Array(18);
for (const m of PHASE2_MOVES) IS_PHASE2[m] = 1;

// Move-order restriction (the baseline's NEXT1/NEXT2): after a move of face
// f the next face may not be f, and may not be the opposite face when f is
// the second of the pair (U after D, R after L, F after B are forbidden).
function nextFaceAllowed(face: number, prevFace: number): boolean {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (prevFace >= 3 && face === prevFace - 3) return false;
  return true;
}

interface Tables {
  twistMove: Uint16Array; flipMove: Uint16Array; sliceMove: Uint16Array;
  cornerMove: Uint16Array; edgeMove: Uint16Array; middleMove: Uint16Array;
  sliceTwist: Int8Array; sliceFlip: Int8Array;
  sliceCorner: Int8Array; sliceEdge: Int8Array;
}

class Solver {
  nodes = 0;
  budget = 0;
  phase2Cap = 0;   // max nodes for a single phase-2 attempt
  phase2Start = 0; // nodes at the start of the current phase-2 attempt
  maxTotal = 0;    // total move cap for the current solve
  tables: Tables;
  // current phase-1 coordinates while searching
  p1Twist = 0; p1Flip = 0; p1Slice = 0;
  // current phase-2 coordinates while searching
  p2Corner = 0; p2Edge = 0; p2Middle = 0;
  path: number[] = [];
  solution: number[] | null = null;

  constructor(tables: Tables) { this.tables = tables; }

  private tick(): void {
    if (++this.nodes > this.budget) throw new SearchAbort();
  }

  // Phase 2: solve from the current G1 state within `remaining` moves.
  private searchPhase2(depth: number, remaining: number, prevFace: number): boolean {
    this.tick();
    if (this.nodes - this.phase2Start > this.phase2Cap) throw new Phase2Abort();
    const t = this.tables;
    if (this.p2Corner === 0 && this.p2Edge === 0 && this.p2Middle === 0) return true;
    const h = Math.max(
      t.sliceCorner[this.p2Middle * CORNER_SIZE + this.p2Corner],
      t.sliceEdge[this.p2Middle * EDGE_SIZE + this.p2Edge],
    );
    if (depth + h > remaining) return false;
    for (const m of PHASE2_MOVES) {
      const face = Math.floor(m / 3);
      if (!nextFaceAllowed(face, prevFace)) continue;
      const oc = this.p2Corner, oe = this.p2Edge, om = this.p2Middle;
      this.p2Corner = t.cornerMove[oc * 18 + m];
      this.p2Edge = t.edgeMove[oe * 18 + m];
      this.p2Middle = t.middleMove[om * 18 + m];
      this.path.push(m);
      if (this.searchPhase2(depth + 1, remaining, face)) return true;
      this.path.pop();
      this.p2Corner = oc; this.p2Edge = oe; this.p2Middle = om;
    }
    return false;
  }

  // Phase 1: reach G1 within `d1` moves; at every fresh G1 node, try phase 2
  // with the moves left under the total cap.
  private searchPhase1(depth: number, d1: number, prevFace: number): boolean {
    this.tick();
    const t = this.tables;
    if (this.p1Twist === 0 && this.p1Flip === 0 && this.p1Slice === 0) {
      // Only try phase 2 when the last phase-1 move is not itself a
      // phase-2 move: a G1 state reached via a phase-2 move was already
      // tried from its parent with more moves remaining.
      const last = this.path.length === 0 ? -1 : this.path[this.path.length - 1];
      if (last < 0 || !IS_PHASE2[last]) {
        if (this.tryPhase2(this.maxTotal - depth)) return true;
      }
    }
    const h = Math.max(
      t.sliceTwist[this.p1Slice * TWIST_SIZE + this.p1Twist],
      t.sliceFlip[this.p1Slice * FLIP_SIZE + this.p1Flip],
    );
    if (depth + h > d1) return false;
    for (let m = 0; m < 18; m++) {
      const face = Math.floor(m / 3);
      if (!nextFaceAllowed(face, prevFace)) continue;
      const ot = this.p1Twist, of = this.p1Flip, os = this.p1Slice;
      this.p1Twist = t.twistMove[ot * 18 + m];
      this.p1Flip = t.flipMove[of * 18 + m];
      this.p1Slice = t.sliceMove[os * 18 + m];
      this.path.push(m);
      if (this.searchPhase1(depth + 1, d1, face)) return true;
      this.path.pop();
      this.p1Twist = ot; this.p1Flip = of; this.p1Slice = os;
    }
    return false;
  }

  // The phase-1 path so far must be replayed to obtain phase-2 coordinates.
  // `cube` is the scrambled cube; applying this.path reaches a G1 state.
  private tryPhase2(remaining: number): boolean {
    if (remaining < 0) return false;
    let c = this.rootCube;
    for (const m of this.path) c = applyMove(c, m);
    this.p2Corner = cornerPermOf(c);
    this.p2Edge = edgePermOf(c);
    this.p2Middle = middlePermOf(c);
    const baseLen = this.path.length;
    this.phase2Start = this.nodes;
    try {
      if (this.searchPhase2(0, remaining, -1)) {
        this.solution = this.path.slice();
        return true;
      }
    } catch (e) {
      if (e instanceof Phase2Abort) {
        this.path.length = baseLen;
        return false;
      }
      throw e;
    }
    this.path.length = baseLen;
    return false;
  }

  rootCube: Cubie = solvedCubie();

  private phase1Bound(cube: Cubie): number {
    return Math.max(
      this.tables.sliceTwist[sliceOf(cube) * TWIST_SIZE + twistOf(cube)],
      this.tables.sliceFlip[sliceOf(cube) * FLIP_SIZE + flipOf(cube)],
    );
  }

  private resetRoot(cube: Cubie): void {
    this.path = [];
    this.p1Twist = twistOf(cube);
    this.p1Flip = flipOf(cube);
    this.p1Slice = sliceOf(cube);
  }

  // Find a solution of length at most maxDepth. Iterates on the phase-1
  // depth (the first G1 state at the smallest d1 is reached after very few
  // nodes, and phase 2 then gets the full remaining depth). Returns move
  // indices or null when the node budget runs out first.
  solve(cube: Cubie, maxDepth: number, budget: number, phase2Cap = 1000000): number[] | null {
    this.rootCube = cube;
    this.budget = budget;
    this.phase2Cap = phase2Cap;
    this.maxTotal = maxDepth;
    this.nodes = 0;
    this.solution = null;
    const h0 = this.phase1Bound(cube);
    for (let d1 = h0; d1 <= 12; d1++) {
      this.resetRoot(cube);
      try {
        if (this.searchPhase1(0, d1, -1)) return this.solution;
      } catch (e) {
        if (e instanceof SearchAbort) return this.solution;
        throw e;
      }
    }
    return this.solution;
  }

  // Find a solution of length at most `total` (used to try to shorten a
  // known solution). Returns the moves or null.
  solveExact(cube: Cubie, total: number, budget: number, phase2Cap = 1000000): number[] | null {
    this.rootCube = cube;
    this.budget = budget;
    this.phase2Cap = phase2Cap;
    this.maxTotal = total;
    this.nodes = 0;
    this.solution = null;
    const h0 = this.phase1Bound(cube);
    for (let d1 = h0; d1 <= Math.min(12, total); d1++) {
      this.resetRoot(cube);
      try {
        if (this.searchPhase1(0, d1, -1)) return this.solution;
      } catch (e) {
        if (e instanceof SearchAbort) return this.solution;
        throw e;
      }
    }
    return this.solution;
  }
}

function buildTables(): Tables {
  const twistMove = buildTwistMove();
  const flipMove = buildFlipMove();
  const sliceMove = buildSliceMove();
  const cornerMove = buildCornerMove();
  const edgeMove = buildEdgeMove();
  const middleMove = buildMiddleMove();
  const sliceTwist = buildPrune(SLICE_SIZE, TWIST_SIZE, sliceMove, twistMove, ALL_MOVES);
  const sliceFlip = buildPrune(SLICE_SIZE, FLIP_SIZE, sliceMove, flipMove, ALL_MOVES);
  const sliceCorner = buildPrune(MIDDLE_SIZE, CORNER_SIZE, middleMove, cornerMove, PHASE2_MOVES);
  const sliceEdge = buildPrune(MIDDLE_SIZE, EDGE_SIZE, middleMove, edgeMove, PHASE2_MOVES);
  return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, middleMove, sliceTwist, sliceFlip, sliceCorner, sliceEdge };
}

// ---------------------------------------------------------------------------
// Driver: solve every instance in the input directory.
// Budgets are node counts (deterministic), tuned so the whole set stays well
// inside the 60 s wall budget. Pass 1 secures a solution for every cube;
// pass 2 spends the remaining budget shortening the longest solutions.
// ---------------------------------------------------------------------------
const FIRST_PASS_BUDGET = 15000000;  // nodes per cube, maxDepth 21
const IMPROVE_PER_ATTEMPT = 3000000; // nodes per (cube, target) attempt
const IMPROVE_TOTAL = 120000000;     // nodes for the whole improvement pass
const PHASE2_CAP = 2000000;          // nodes for a single phase-2 attempt
const IMPROVE_TARGETS = [20, 19, 18, 17];

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort().filter((id) => {
    try { readFileSync(join(inputDir, id, 'cube.txt'), 'utf8'); return true; }
    catch { return false; }
  });
  const tables = buildTables();
  const solver = new Solver(tables);
  const solutions = new Map<string, number[]>();

  // Pass 1: a solution for every cube.
  for (const id of ids) {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = faceletsToCubie(facelets);
    if (cube === null) { solutions.set(id, []); continue; }
    const sol = solver.solve(cube, 21, FIRST_PASS_BUDGET, PHASE2_CAP);
    solutions.set(id, sol ?? []);
  }
  // Pass 2: shorten, longest first, target by target, under a global budget.
  let improveLeft = IMPROVE_TOTAL;
  for (const target of IMPROVE_TARGETS) {
    const order = [...ids].sort((a, b) => (solutions.get(b)?.length ?? 0) - (solutions.get(a)?.length ?? 0));
    for (const id of order) {
      if (improveLeft <= 0) break;
      const cur = solutions.get(id) ?? [];
      if (cur.length === 0 || cur.length <= target) continue;
      const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
      const cube = faceletsToCubie(facelets);
      if (cube === null) continue;
      const better = solver.solveExact(cube, target, Math.min(IMPROVE_PER_ATTEMPT, improveLeft), PHASE2_CAP);
      improveLeft -= solver.nodes;
      if (better !== null && better.length < cur.length) solutions.set(id, better);
    }
  }

  for (const id of ids) {
    const moves = solutions.get(id) ?? [];
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

main();

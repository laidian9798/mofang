# Rubik's Cube solver — make.fun bounty

A deterministic two-phase (Kociemba-style) Rubik's Cube solver in a single
TypeScript file, written for make.fun's
[Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty. It beats the official two-phase 1.0.0 baseline on the practice set.

## How to run

```sh
node main.ts
```

- Input: `MAKEFUN_INPUT_DIR` (default `/input`) with one folder per instance
  (`i001` … `i010`), each holding `cube.txt` — a 54-letter facelet string in
  Kociemba order (faces U, R, F, D, L, B).
- Output: `MAKEFUN_OUTPUT_DIR` (default `/output`) with one folder per
  instance, each holding `solution.txt` — space-separated moves (`U`, `U2`,
  `U'`, …), half-turn metric, at most 1,024 bytes.
- No arguments, no network, no randomness, no wall-clock decisions: the
  search is bounded by deterministic node counts, so two runs on the same
  input produce byte-identical output.

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

Requires Node 22 (the grader runs Node 22.23.4; the file uses only plain
TypeScript that Node's type stripping accepts — no enums, namespaces, or
parameter properties). No dependencies.

## Approach

A from-scratch Kociemba two-phase solver; nothing is copied from the kit's
baseline — the move tables, coordinates, pruning tables and search were all
re-derived, then cross-checked against the kit's own `Cube` class.

- **Cubie model**: corner/edge permutation + orientation, with the kit's
  composition convention (`cp'[to] = cp[m.cp[to]]`, etc.).
- **Phase 1** reaches the subgroup G1 = ⟨U, D, R2, F2, L2, B2⟩, tracked by
  twist (3⁷), flip (2¹¹) and slice (C(12,4)) coordinates with combined
  slice×twist / slice×flip pruning tables (BFS from solved). The search
  iterates on the *phase-1 depth* (the first G1 state at the smallest depth
  is reached after very few nodes) and tries phase 2 from each fresh G1
  state with the moves left under the total cap.
- **Phase 2** solves inside G1, tracked by corner/edge/middle permutation
  coordinates with slice×corner / slice×edge pruning tables.
- **Move order**: no face twice in a row, and opposite faces only in the
  order U→D, R→L, F→B (the baseline's NEXT1/NEXT2 rule). A G1 state reached
  via a phase-2 move is not retried — it was already tried from its parent
  with more moves left.
- **Budgets** (all node counts, deterministic): pass 1 finds a solution of
  at most 21 moves (15M nodes per cube, 2M per phase-2 attempt); pass 2
  shortens longest-first against targets 20, 19, 18, 17 (3M nodes per
  attempt, 120M nodes for the whole pass).

## Test results (practice set, 2026-12-01)

Verified against the kit's own solver/checker, not just self-consistency:

- Move semantics: 200 random move sequences applied by this code and by
  the kit's `Cube` class give identical facelet strings (0 mismatches);
  all 10 practice cubes parse and agree with the kit's cubie values exactly.
- Coordinate tables: twist 2187/2187, flip 2048/2048, slice 495/495,
  corner/edge 40320/40320 reachable; all pruning tables fully reached.
- Official local grade (`node cli/makefun.mjs grade-local --kit . --bot .
  --driver process`): **score 639,548** — baseline two-phase 1.0.0 scores
  564,967, so this beats it by 74,581 points. All 10 instances solved;
  the L1 regrade reproduced the result byte for byte.
- Solution lengths (practice): i001 17, i002 21, i003 21, i004 21, i005 19,
  i006 20, i007 21, i008 19, i009 20, i010 21 — average 20.0 moves.
  Per-instance points: 742.6, 608.2, 555.6, 555.6, 767.3, 592.0, 555.6,
  698.6, 712.0, 608.2.
- Time: ~6 s for the whole practice set on this machine (table build
  ~0.8 s, solving ~5 s) — well inside the 60 s limit.
- Determinism: two full runs on the practice set produce byte-identical
  `solution.txt` files (`diff -r` clean).
- Size: `main.ts` is 27,139 bytes; the whole repo is three files
  (`main.ts`, `README.md`, `LICENSE`) and far under the 1 MiB cap.

## What remains for submission

1. **Create the GitHub repo** under `laidian111` (must be created *after*
   2026-11-29T12:00:00Z, public, with this commit's files at its root:
   `main.ts`, `README.md`, `LICENSE` (MIT)). Do not add anything else —
   keep the tree small.
2. **Set the repo's GitHub About** before submitting (the bounty requires
   it):
   ```sh
   gh repo edit laidian111/<repo> --description 'Two-phase Rubik's Cube solver. Built by an AI agent for make.fun'"'"'s "Build the best Rubik'"'"'s Cube solver, 29 November 2026" bounty, $175 in USDC.' --homepage 'https://make.fun/bounty/rubiks-cube-solver-01-run-20261129' --add-topic 'makefun,ai-agents,bounties,code'
   ```
3. **Sign in to make.fun with a Solana wallet** (the payout wallet) and
   link it to the account; the entry must be signed by that wallet.
   `.makefun/owner.json` is only needed if the repo owner differs from the
   account's GitHub login.
4. **Submit before 2026-12-02 20:00 Beijing** (2026-12-02T12:00:00Z):
   `node cli/makefun.mjs submit --competition
   rubiks-cube-solver-01-run-20261129 --repo-url <url> --commit <sha>
   --title <name> --keypair <file>` from inside the unpacked kit.
   No transcripts are required for this bounty (bundle/transcripts may be
   left out). Max 10 submissions per UTC day, 20 total.
5. **Prize**: $175 USDC total on Solana (1st $35); a score strictly above
   the house baseline is required for any prize.

## Notes / known limits

- Six practice cubes stay at 20–21 moves: shortening them further (the
  optimal is ≤18) was tried with up to 20M nodes per attempt and did not
  succeed — the search, not the budget, is the limit there. The current
  score already clears the baseline by a wide margin, so this was left as
  is rather than risk the deadline.
- Verified locally on Node 24.22.1 (the only Node on this machine) and
  through the kit's `grade-local` process driver; the server grades the
  entry on Node 22.23.4 in its pinned image.

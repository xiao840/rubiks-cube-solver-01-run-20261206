# Rubik's Cube Solver

A from-scratch two-phase solver for 3x3 Rubik's cubes, written in plain
JavaScript (in a `.ts` file so the harness can run it with Node 22).
It reads a set of scrambled cubes and writes a short move sequence for
each one.

## How to run

```sh
node main.ts
```

Input and output directories come from the environment:

- `MAKEFUN_INPUT_DIR` — directory holding one subdirectory per cube,
  each with a `cube.txt` (54 facelets, Kociemba order U, R, F, D, L, B).
  Default `/input`.
- `MAKEFUN_OUTPUT_DIR` — the solver writes `<id>/solution.txt` for each
  cube. Default `/output`.

No dependencies are installed at runtime; the program only uses the
Node standard library. The search is deterministic: two runs on the same
input produce byte-identical output.

## How it works

Kociemba's two-phase algorithm, implemented from the textbook
description:

- **Coordinates.** Corner orientation (2187), edge orientation (2048),
  middle-slice positions (495), corner permutation (40320), U/D-edge
  permutation (40320) and middle-edge permutation (24), all with move
  tables built at startup from representative cubes.
- **Pruning tables.** Exact breadth-first distances for the pairs
  (twist, flip), (flip, slice-combination), (twist, slice-combination)
  in phase 1 and (corner, middle), (U/D-edge, middle) in phase 2. The
  phase-1 heuristic is the max of its three pair tables. All tables are
  built at startup by breadth-first search from the solved cube, so the
  program ships no precomputed data.
- **Search.** Phase 1 is an iterative-deepening depth-first search that
  stops at the G1 subgroup (oriented cube, middle edges back in the
  middle slice, in any order among themselves); phase 2 is an
  iterative-deepening search inside G1, shortest tail first, tried only
  at the endpoints of each phase-1 depth. A loose first pass (at most 26
  moves, stopping at the first solution) guarantees every cube gets an
  answer; the rest of the budget then improves on it by branch-and-bound,
  first looking for at most 21 moves and then for 22. Moves follow the
  canonical opposite-face order, and all limits are node counts, never
  wall-clock time, so the result is reproducible.
- **Budget.** One node budget (60M nodes) is shared across the whole
  set: each cube is offered an equal share of what is left, and unspent
  nodes roll over to the cubes after it.

## Practice set

On the competition's practice set (10 cubes, 16–18 move scrambles) this
scores **654,405** with the official scorer, against **585,405** for the
house two-phase baseline — all 10 cubes solved, in 19–21 moves, in
about 12 seconds on one CPU. On five self-generated fresh sets of the
same distribution (50 cubes) it averaged about 671,000, beating the
baseline on every set.

## License

MIT. See `LICENSE`.

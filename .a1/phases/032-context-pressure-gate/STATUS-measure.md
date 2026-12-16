# STATUS lane measure (032-context-pressure-gate, Wave 3)

- Wave 3: done. `_shared/lib/context-pressure.cjs`, `_test-fixtures/a1-context-pressure/gen-transcript.cjs`, `measure-checks.cjs`.
- measure-checks: 43 passed, 0 failed (red against base: 0 passed, 43 failed). 15 mutant runs red as listed in `evidence/wave-3.md`.
- Open for Wave 4: the gate entry maps `resolveWindow` result `{ window, source }` to the log keys `window`, `window_source`.

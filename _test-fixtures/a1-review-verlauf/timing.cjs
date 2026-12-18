'use strict';
// Shared timing helper of the a1-review-verlauf checks (not a check file: run-tests.sh only runs *-checks.cjs).
// Class "single-sample absolute wall-clock budget over a 1 MiB input": under CPU load one GC pause or one scheduler slice
// pushes a single sample over a tight budget. Rule: warm up the exact call, take the MIN of three samples, and set the
// budget so that only a quadratic blow-up (seconds on 1 MiB) can reach it.
const LINEAR_BUDGET_MS = 500;
const HANG_BUDGET_MS = 5000; // a refusal that waits on a FIFO or a lock lasts 10 s or until the 60 s CLI timeout
const SAMPLES = 3;

// Warm-up call, then the fastest of `samples` timed calls, in ms.
function minMs(fn, samples) {
  fn();
  let best = Infinity;
  for (let i = 0; i < (samples || SAMPLES); i += 1) {
    const t0 = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return best;
}

module.exports = { LINEAR_BUDGET_MS, HANG_BUDGET_MS, SAMPLES, minMs };

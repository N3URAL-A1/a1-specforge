# Review round 1 (PR #243): Samuel SEC-1/SEC-2, Reinhard MINOR-1/MINOR-3, nits

Known-good hull as in wave-1.md; RH_MODE `bwrap`; every run nested in it.

- SEC-1: the target search is the measured chain target -> reaper -> OSBX_CHILD (depth 2). The reaper must have NSpid with at least two fields ending in 1 AND PPid equal to
  OSBX_CHILD. `OSBX_FWD_DEPTH` is gone. A deeper real chain (a systemd-run level) is unmeasured and only makes the forward fall back; L1-L3 may justify raising it.
  Cases: SGU6 (3 levels: fallback), SGU6b (bait Y under an orphan X with NSpid ...1 under the reaper does not count, the real command still gets the signal), SGU6c (bait only: fallback),
  SGU3b (single-field reaper NSpid: fallback). The old depth mutants n/o became: n reaper's parent check removed (SGU6, SGU6b), o reaper needs one field only (SGU3b).
- SEC-2: `osbx_on_signal` starts the grace killer before `osbx_fwd_signal`. SGU16 asserts the order (killer already set when the forward is called); SGU12 (one killer) stays green; arm s puts the forward first again.
- MINOR-1: SGU17 (comm `(a) b` in stat; find must print `4200002 102`), arm t `${line##*) }` -> `${line#*) }`. MINOR-3: A11b (stub argv has --unshare-pid, never --as-pid-1).
- NITs: indentation, help paragraph wrapped to ~125 columns (phrases intact), redundant cp dropped in sg_hull_copy, reaper NSpid needs >= 2 fields (the mutant arm f now removes only the ends-in-1 check).
- Not touched: SEC-3, SEC-4.

Result (known-good hull): a1-outer-sandbox run-tests.sh 1010 passed / 0 failed / 11 skipped (was 1002; +SGU3b, SGU6b, SGU6c, SGU16, SGU17, A11b, 2 arms, minus nothing), 2m35s;
25 mutant arms of cases-signals.sh all killed; lint-tests exit 0 (new=0 stale=0); gates lint 0; product validate 0; full bin/run-suites.sh 76 PASS, rc 0, 549 s (a1-outer-sandbox 1010).
A first run had arm s red-less (my arm moved a forward that already sat after the killer); the arm was fixed to move it in front, then killed.

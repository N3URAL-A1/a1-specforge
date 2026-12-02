# Goal: Cancel a milestone through the product CLI

## Decisions
- 2026-12-02T16:56:30Z owner (Robert): continue Waves 2-4 although gate-1-build is red, as long as the only red suite is `_test-fixtures/product-modules/run.sh` and its only failing cases are `mc-*` (red-first by plan, FR-017). Any other red stops the run.

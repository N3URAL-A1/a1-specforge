# Part 92 (Wave 6) — SC-005: 20 generated workflows of 200 KB each audit in under 2 s. The workflows
# stay inside the YAML subset and exercise the rules (every second job lacks timeout-minutes, a push
# trigger without branches, a heavy job without draft gate), so the audit does real work and the case
# also proves the findings are produced. Measured as the best of 3 passes (`date +%s%N`) so one noisy
# runner pass does not turn it red; a quadratic parser or rule loop still misses 2 s in all 3.
# RED proof: in ci-yaml.cjs after the line split add raw.forEach((_, i) => raw.slice(0, i).join('\n').length) -> best of 3 is 8961 ms, 92.3 red.
# Sourced by run-tests.sh.

PERF_FILES=20
PERF_BYTES=200000
PERF_LIMIT_MS=2000
PERF_PASSES=3

mk_repo PERF perf-repo
node -e '
const fs = require("fs"); const [dir, nFiles, bytes] = [process.argv[1], +process.argv[2], +process.argv[3]];
const head = "name: perf\n# generated\non:\n  push:\n  pull_request:\nconcurrency:\n  group: g-${{ github.ref }}\n  cancel-in-progress: true\njobs:\n";
for (let f = 0; f < nFiles; f++) {
  let s = head; let k = 0;
  while (s.length < bytes) {
    const timeout = k % 2 === 0 ? "    timeout-minutes: 30\n" : "";
    s += "  job" + k + ":\n    runs-on: ubuntu-latest\n" + timeout + "    steps:\n      - uses: actions/checkout@v4\n"
      + "      - name: build " + k + "\n        # comment line " + k + "\n        run: |\n          set -e\n          npm ci\n          npm test -- --shard " + k + "\n"
      + "      - name: matrix " + k + "\n        with: { node: [18, 20], flag: true }\n        run: echo done\n";
    k++;
  }
  fs.writeFileSync(dir + "/.github/workflows/w" + String(f).padStart(2, "0") + ".yml", s);
}' "$PERF" "$PERF_FILES" "$PERF_BYTES"
expect "92.1 $PERF_FILES generated workflows" "$PERF_FILES" "$(ls "$PERF/.github/workflows" | wc -l | tr -d ' ')"
perf_min_bytes="$(wc -c "$PERF"/.github/workflows/*.yml | sort -n | head -1 | awk '{print $1}')"
[[ "$perf_min_bytes" -ge "$PERF_BYTES" ]] && ok "92.1b every workflow is at least $PERF_BYTES bytes (smallest $perf_min_bytes)" || bad "92.1b smallest workflow is $perf_min_bytes bytes"

best_ms=999999
for _ in $(seq 1 "$PERF_PASSES"); do
  t0="$(date +%s%N)"
  audit_file "$PERF" "$WORK/perf-out.json" --json
  t1="$(date +%s%N)"
  ms=$(( (t1 - t0) / 1000000 ))
  [[ "$ms" -lt "$best_ms" ]] && best_ms="$ms"
done
echo "INFO  92 best of $PERF_PASSES: ${best_ms} ms for $PERF_FILES x ${PERF_BYTES} bytes (limit ${PERF_LIMIT_MS} ms)"
# The JSON holds thousands of findings: read it from the file, never through argv (E2BIG).
perf_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.findings.some(f => f.id === "CI-005"), j.files.filter(f => f.parsed).length].join("/"))' "$WORK/perf-out.json")"
expect "92.2 the audit finds the planted defects (exit 1, CI-005 present, every file parsed)" "1/true/$PERF_FILES" "$RC/$perf_facts"
[[ "$best_ms" -lt "$PERF_LIMIT_MS" ]] && ok "92.3 best pass ${best_ms} ms is under ${PERF_LIMIT_MS} ms" || bad "92.3 best pass ${best_ms} ms is not under ${PERF_LIMIT_MS} ms"

# --- Fix round A: the two shapes the first generator never produced -------------------------------
# 92.4: jobs j0..j200, each needing the two previous ones (the old draftGated walk copied a Set per
# call and had no memo: N=40 ran for more than 90 s). 92.5: 80,000+ jobs `jN: {}` in just under 1 MiB
# (per-job `includes` / linear `lineOf` took 6.6 s). Both are bounded by the same 2 s, best of 3.
# RED proof: 92.4 - put the unmemoised recursion back into detectNoDraftGate (draftGated(ctx, id, seen)
# with `new Set(seen).add(id)`): the run does not finish (measured with `timeout 120`: killed at N=40);
# 92.5 - make entryOf() in ci-yaml.cjs a linear `node.entries.find(...)` (best of 3 is 6 s, 92.5 red).
PERF2_CHAIN_JOBS=200
PERF2_FLAT_BYTES=1040000
mk_repo PERF2 perf-chain
node -e '
const N = +process.argv[2]; let s = "on:\n  pull_request:\n    types: [opened]\njobs:\n";
for (let i = 0; i <= N; i++) {
  const n = [i - 1, i - 2].filter((x) => x >= 0).map((x) => "j" + x);
  s += "  j" + i + ":\n    runs-on: ubuntu-latest\n" + (n.length ? "    needs: [" + n.join(", ") + "]\n" : "") + "    steps:\n      - run: echo\n";
}
require("fs").writeFileSync(process.argv[1] + "/.github/workflows/chain.yml", s);' "$PERF2" "$PERF2_CHAIN_JOBS"
mk_repo PERF3 perf-flat
node -e '
let s = "on:\n  pull_request:\n    types: [opened]\njobs:\n"; let k = 0;
while (s.length < +process.argv[2]) { s += "  j" + k + ": {}\n"; k++; }
require("fs").writeFileSync(process.argv[1] + "/.github/workflows/flat.yml", s);' "$PERF3" "$PERF2_FLAT_BYTES"

# perf_best <repo> <outfile> — best of PERF_PASSES wall-clock ms of a --json audit; sets best_ms and RC.
perf_best() {
  best_ms=999999
  for _ in $(seq 1 "$PERF_PASSES"); do
    t0="$(date +%s%N)"; audit_file "$1" "$2" --json; t1="$(date +%s%N)"
    ms=$(( (t1 - t0) / 1000000 )); [[ "$ms" -lt "$best_ms" ]] && best_ms="$ms"
  done
}
perf_best "$PERF2" "$WORK/perf-chain.json"
echo "INFO  92.4 best of $PERF_PASSES: ${best_ms} ms for $((PERF2_CHAIN_JOBS + 1)) chained jobs (limit ${PERF_LIMIT_MS} ms)"
perf_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.files[0].parsed, j.findings.filter(f => f.id === "CI-006").length].join("/"))' "$WORK/perf-chain.json")"
expect "92.4a the chained workflow parses and every job is flagged CI-006 (exit 1)" "1/true/$((PERF2_CHAIN_JOBS + 1))" "$RC/$perf_facts"
[[ "$best_ms" -lt "$PERF_LIMIT_MS" ]] && ok "92.4 best pass ${best_ms} ms is under ${PERF_LIMIT_MS} ms (two-previous needs chain)" || bad "92.4 best pass ${best_ms} ms is not under ${PERF_LIMIT_MS} ms"

perf_best "$PERF3" "$WORK/perf-flat.json"
echo "INFO  92.5 best of $PERF_PASSES: ${best_ms} ms for a $(wc -c < "$PERF3/.github/workflows/flat.yml" | tr -d ' ') byte workflow of empty jobs (limit ${PERF_LIMIT_MS} ms)"
perf_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.files[0].parsed, j.findings.filter(f => f.id === "CI-005").length >= 80000].join("/"))' "$WORK/perf-flat.json")"
expect "92.5a the flat workflow parses and 80,000+ jobs are flagged CI-005 (exit 1)" "1/true/true" "$RC/$perf_facts"
[[ "$best_ms" -lt "$PERF_LIMIT_MS" ]] && ok "92.5 best pass ${best_ms} ms is under ${PERF_LIMIT_MS} ms (80,000+ jobs)" || bad "92.5 best pass ${best_ms} ms is not under ${PERF_LIMIT_MS} ms"

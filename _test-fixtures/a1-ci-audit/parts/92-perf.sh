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
echo "INFO  92.5 best of $PERF_PASSES: ${best_ms} ms for a $(wc -c < "$PERF3/.github/workflows/flat.yml" | tr -d ' ') byte workflow of empty jobs"
perf_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.files[0].parsed, j.findings.filter(f => f.id === "CI-005").length >= 80000].join("/"))' "$WORK/perf-flat.json")"
expect "92.5a the flat workflow parses and 80,000+ jobs are flagged CI-005 (exit 1)" "1/true/true" "$RC/$perf_facts"
[[ "$best_ms" -lt "$PERF_LIMIT_MS" ]] && ok "92.5 best pass ${best_ms} ms is under ${PERF_LIMIT_MS} ms (80,000+ jobs)" || bad "92.5 best pass ${best_ms} ms is not under ${PERF_LIMIT_MS} ms"

# --- Fix round 3: one long line with a whitespace run (trailing-whitespace regexes were quadratic: 315 s) ---
# 92.6: 1,048,000 whitespace characters between two words, in three line shapes (plain value, value with a
# trailing comment, sequence item), with spaces only and with a space/tab mix. 92.7: ~148,000 empty jobs
# (one space of indent, 4 character ids) = more findings than a spread push can take (stack overflow, exit 2).
# 92.8: `ci docs-paths` with 1000 candidates sharing one first segment and 200,000 segment hits.
# RED proof: 92.6 - stripComment()/ytrim() of ci-yaml.cjs back to `.replace(/[ \t]+$/, '')` (timeout 120 kills it);
# 92.7 - `out.push(...run(ctx))` in evaluate() of ci-audit-rules.cjs (exit 2, RangeError);
# 92.8 - readersFor() rebuilding the segment index per candidate (first line of the function:
#   `if (segKey !== '') { segIdx = segmentIndex(segKey, memo.segHits, memo.isSelf); segKey += '\0' + candidate; }`, with
#   `segHits` added to memo in buildReport) in a git archive snapshot: 3 of 3 runs over the bound, best 6842 ms [6938 6982 6842]
#   (limit 5000; unmutated 1058 ms on the same host), 92.8 red (92.10 turns red too: its metric (full - control) / base is 22.5, limit 10). The lazy path was shown by
#   sed-mutating the constant in a snapshot (PERF_DP_LIMIT_MS=1): three measurements are taken and 92.8 stays red [1128 1058 1060].
PERF_WS=1048000
mk_repo PERF4 perf-ws
perf_ws_case() { # <label> <whitespace-js-expr> <line-template: %W% marks the run>
  node -e '
const ws = (new Function("n", "return " + process.argv[2]))(+process.argv[3]);
const line = process.argv[4].split("\\n").join("\n").split("%W%").join(ws);
require("fs").writeFileSync(process.argv[1] + "/.github/workflows/ws.yml", "on: pull_request\njobs:\n  a:\n" + line + "\n");' "$PERF4" "$2" "$PERF_WS" "$3"
  perf_best "$PERF4" "$WORK/perf-ws.json"
  echo "INFO  92.6 $1 best of $PERF_PASSES: ${best_ms} ms (limit ${PERF_LIMIT_MS} ms)"
  [[ "$best_ms" -lt "$PERF_LIMIT_MS" ]] && ok "92.6 $1: best pass ${best_ms} ms is under ${PERF_LIMIT_MS} ms" || bad "92.6 $1: best pass ${best_ms} ms is not under ${PERF_LIMIT_MS} ms"
  expect "92.6a $1: the audit finishes with exit 1 (findings, not an internal error)" "1" "$RC"
}
perf_ws_case "plain value, spaces" '" ".repeat(n)' '    x: a%W%b'
perf_ws_case "plain value, space/tab mix" '" \t".repeat(n / 2)' '    x: a%W%b'
perf_ws_case "value with trailing comment" '" ".repeat(n)' '    x: a%W%b # c'
perf_ws_case "sequence item" '" ".repeat(n)' '    x:\n      - a%W%b'
perf_ws_case "sequence item with comment, mix" '" \t".repeat(n / 2)' '    x:\n      - a%W%b # c'

mk_repo PERF5 perf-many-findings
node -e '
let s = "on:\n  pull_request:\n    types: [opened]\njobs:\n"; let k = 0;
while (s.length < +process.argv[2]) { s += " " + k.toString(36).padStart(4, "0") + ":\n"; k++; }
require("fs").writeFileSync(process.argv[1] + "/.github/workflows/many.yml", s);' "$PERF5" "$PERF2_FLAT_BYTES"
perf_best "$PERF5" "$WORK/perf-many.json"
echo "INFO  92.7 best of $PERF_PASSES: ${best_ms} ms for $(wc -c < "$PERF5/.github/workflows/many.yml" | tr -d ' ') bytes of one-space-indent empty jobs"
perf_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.files[0].parsed, j.findings.filter(f => f.id === "CI-005").length >= 140000].join("/"))' "$WORK/perf-many.json")"
expect "92.7a 140,000+ jobs: exit 1 with 140,000+ CI-005 findings (no stack overflow)" "1/true/true" "$RC/$perf_facts"
# The proof of 92.7 is 92.7a (no stack overflow). Its time bound is a loose sanity limit: the CI runner needs 1621 ms.
PERF_MANY_LIMIT_MS=8000
[[ "$best_ms" -lt "$PERF_MANY_LIMIT_MS" ]] && ok "92.7 best pass ${best_ms} ms is under ${PERF_MANY_LIMIT_MS} ms" || bad "92.7 best pass ${best_ms} ms is not under ${PERF_MANY_LIMIT_MS} ms"

PERF_DP_CANDIDATES=1000
PERF_DP_HITS=200000
PERF_DP_LIMIT_MS=5000   # CI runner measured 1413-1889 ms
PERF_DP_RETRIES=2       # extra runs, only when the first one is over the bound
mk_gitrepo PERF6 perf-docs-paths
mkdir -p "$PERF6/src"
node -e '
const fs = require("fs"); const [dir, n, hits] = [process.argv[1], +process.argv[2], +process.argv[3]];
for (let i = 0; i < n; i++) fs.writeFileSync(dir + "/src/f" + i + ".json", "{}\n");
fs.writeFileSync(dir + "/big.txt", "see src/ here\n".repeat(hits));' "$PERF6" "$PERF_DP_CANDIDATES" "$PERF_DP_HITS"
gx "$PERF6" add -A
# Lazy min-of-3: green costs one run. Only when the first run is over the bound, up to PERF_DP_RETRIES more runs are
# measured and the minimum counts (an outlier of a noisy runner passes, a real regression is over the bound in all 3).
# Correctness (92.8a) is read from the first run.
dp_time() { # <outfile> — one timed run; sets dp_one_ms and RC
  local a b; a="$(date +%s%N)"; (cd "$PERF6" && node "$TOOLS" ci docs-paths --json 'src/*.json' > "$1" 2>/dev/null); RC=$?; b="$(date +%s%N)"
  dp_one_ms=$(( (b - a) / 1000000 ))
}
dp_time "$WORK/perf-dp.json"; dp_rc="$RC"; dp_ms="$dp_one_ms"; dp_runs="$dp_ms"
dp_n=1
while [[ "$dp_ms" -ge "$PERF_DP_LIMIT_MS" && "$dp_n" -le "$PERF_DP_RETRIES" ]]; do
  dp_time "$WORK/perf-dp-retry.json"; dp_n=$((dp_n + 1))
  # a retry counts only with the expected exit (1 = read); a crashed run is fast and would pass the bound for the wrong reason
  if [[ "$RC" -eq 1 ]]; then dp_runs="$dp_runs $dp_one_ms"; [[ "$dp_one_ms" -lt "$dp_ms" ]] && dp_ms="$dp_one_ms"; else dp_runs="$dp_runs (rc=$RC discarded)"; fi
done
RC="$dp_rc"
echo "INFO  92.8 best ${dp_ms} ms of ${dp_n} run(s) [${dp_runs}] for $PERF_DP_CANDIDATES candidates x $PERF_DP_HITS segment hits (limit ${PERF_DP_LIMIT_MS} ms)"
dp_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.counts.candidates, j.counts.read, j.candidates[0].readers[0]].join("|"))' "$WORK/perf-dp.json")"
expect "92.8a every candidate is read through the segment hits (exit 1 = read), the reader is the big file" "1|$PERF_DP_CANDIDATES|$PERF_DP_CANDIDATES|big.txt:1" "$RC|$dp_facts"
[[ "$dp_ms" -lt "$PERF_DP_LIMIT_MS" ]] && ok "92.8 ${dp_ms} ms is under ${PERF_DP_LIMIT_MS} ms" || bad "92.8 ${dp_ms} ms (best of ${dp_n} run(s) [${dp_runs}]) is not under ${PERF_DP_LIMIT_MS} ms"

# --- Fix round C: glob matching is linear, the reader union is memoised --------------------------------------
# 92.9: `ci docs-paths` with a glob of ten `**/` and a 40-segment path (the former regex translation took 25 s), and
# with `*a` x 10 + `b` on a 60-character name (124 s). Neither pattern matches: exit 2, fail closed, fast.
# 92.10: 1000 candidates `docs/x/f*.md` below one directory and 16,000 tracked files that all contain "docs/x"
# (the per-candidate reader union was O(candidates x reader files)). 92.10 is a relative, control-subtracted bound: see
# its own comment below. 92.9 is one run each, 2 s. No `timeout` wrapper (absent on macOS): a regression runs for up to about
# two minutes and then fails the 2 s bound.
# RED proof (measured with the previous ci-docs-paths.cjs copied back): 92.9 both cases killed by `timeout 30` (exit 124, 30005 ms),
# (92.10: see below).
PERF_GLOB_LIMIT_MS=2000
mk_gitrepo PERF7 perf-glob
node -e '
const fs = require("fs"); const dir = process.argv[1];
const deep = Array.from({ length: 40 }, (_, i) => "d" + i).join("/");
fs.mkdirSync(dir + "/" + deep, { recursive: true });
fs.writeFileSync(dir + "/" + deep + "/y.md", "x\n");
fs.writeFileSync(dir + "/" + "a".repeat(60), "x\n");' "$PERF7"
gx "$PERF7" add -A
glob_run() { # <label> <glob>
  local t0 t1; t0="$(date +%s%N)"; (cd "$PERF7" && node "$TOOLS" ci docs-paths "$2" > /dev/null 2>&1); RC=$?; t1="$(date +%s%N)"; glob_ms=$(( (t1 - t0) / 1000000 ))
  echo "INFO  92.9 $1: ${glob_ms} ms (limit ${PERF_GLOB_LIMIT_MS} ms)"
  expect "92.9a $1: no match, exit 2 (fail closed)" "2" "$RC"
  [[ "$glob_ms" -lt "$PERF_GLOB_LIMIT_MS" ]] && ok "92.9 $1: ${glob_ms} ms is under ${PERF_GLOB_LIMIT_MS} ms" || bad "92.9 $1: ${glob_ms} ms is not under ${PERF_GLOB_LIMIT_MS} ms"
}
glob_run "ten **/ on a 40-segment path" "$(printf '**/%.0s' $(seq 1 10))z.md"
glob_run "ten *a then b on a 60-character name" "$(printf '*a%.0s' $(seq 1 10))b"

PERF_RD_CANDIDATES=1000
PERF_RD_READERS=16000
mk_gitrepo PERF8 perf-readers
mkdir -p "$PERF8/docs/x" "$PERF8/src"
node -e '
const fs = require("fs"); const [dir, c, r] = [process.argv[1], +process.argv[2], +process.argv[3]];
for (let i = 0; i < c; i++) fs.writeFileSync(dir + "/docs/x/f" + i + ".md", "x\n");
for (let i = 0; i < r; i++) fs.writeFileSync(dir + "/src/g" + i + ".txt", "see docs/x here\n");' "$PERF8" "$PERF_RD_CANDIDATES" "$PERF_RD_READERS"
gx "$PERF8" add -A
# Relative bound, independent of the core count. Falk measured (2026-12-03) that the old metric full / base divided a
# core-count-dependent numerator by a latency-dominated denominator: the 1000-candidate run is mostly one `git grep -F`
# with 2001 fixed needles over 17,000 files (16,000 readers plus the 1000 .md candidates) (parallel across cores: 366 ms on 24 cores, ~650 on 4, ~1000 on 2) plus the
# single-threaded per-candidate loop (~490 ms). The old ratio was 5.7-7.5 on 24 cores, 10.3 on 4, up to 12.03 on 2 cores
# (the CI runner behaves like ~2 cores) and failed the limit 12. So subtract a control: the same generator with 1000
# candidates and 16,000 files that contain `see nothing here` (same grep work and needle count, nothing matches, so no
# per-candidate reader work). Metric = (full - control) / base, each the minimum of 3 runs. Memoised union:
# at most about 4.7 (Falk estimate, 24/4/2 cores; measured here 3.2-4.2), pre-memo union (4c02ddab) at least about 18 (Falk
# estimate; measured here 24.8-32.4). Limit 10 leaves ~2x on both sides.
# RED proof (pre-memo ci-docs-paths.cjs from 4c02ddab copied into a git archive snapshot): 92.10 red, metric 24.8 on 24 cores and
# 32.4 under `taskset -c 0-1`; the memoised code gives 4.2 (24 cores) and 3.8 (2 cores), both green.
PERF_RD_RATIO_LIMIT=10
PERF_RD_PASSES=3
mk_gitrepo PERF8C perf-readers-control
mkdir -p "$PERF8C/docs/x" "$PERF8C/src"
node -e '
const fs = require("fs"); const [dir, c, r] = [process.argv[1], +process.argv[2], +process.argv[3]];
for (let i = 0; i < c; i++) fs.writeFileSync(dir + "/docs/x/f" + i + ".md", "x\n");
for (let i = 0; i < r; i++) fs.writeFileSync(dir + "/src/g" + i + ".txt", "see nothing here\n");' "$PERF8C" "$PERF_RD_CANDIDATES" "$PERF_RD_READERS"
gx "$PERF8C" add -A
# rd_best <repo> <glob> <outfile> — best of PERF_RD_PASSES wall-clock ms of `ci docs-paths --json`; sets rd_best_ms and RC (of the last pass).
rd_best() {
  rd_best_ms=999999
  for _ in $(seq 1 "$PERF_RD_PASSES"); do
    t0="$(date +%s%N)"; (cd "$1" && node "$TOOLS" ci docs-paths --json "$2" > "$3" 2>/dev/null); RC=$?; t1="$(date +%s%N)"
    ms=$(( (t1 - t0) / 1000000 )); [[ "$ms" -lt "$rd_best_ms" ]] && rd_best_ms="$ms"
  done
}
rd_best "$PERF8" 'docs/x/f0.md' "$WORK/perf-rd-base.json"; rd_base_ms="$rd_best_ms"; [[ "$rd_base_ms" -lt 1 ]] && rd_base_ms=1
rd_best "$PERF8C" 'docs/x/f*.md' "$WORK/perf-rd-control.json"; rd_control_ms="$rd_best_ms"; rd_control_rc="$RC"
rd_best "$PERF8" 'docs/x/f*.md' "$WORK/perf-rd.json"; rd_ms="$rd_best_ms"
rd_extra_ms=$(( rd_ms - rd_control_ms )); [[ "$rd_extra_ms" -lt 0 ]] && rd_extra_ms=0
rd_ratio_x10=$(( rd_extra_ms * 10 / rd_base_ms ))
rd_ratio="$(( rd_ratio_x10 / 10 )).$(( rd_ratio_x10 % 10 ))"
echo "INFO  92.10 best of $PERF_RD_PASSES: base ${rd_base_ms} ms (1 candidate), control ${rd_control_ms} ms ($PERF_RD_CANDIDATES candidates, no readers), full ${rd_ms} ms ($PERF_RD_CANDIDATES candidates x $PERF_RD_READERS reader files); (full - control) / base = ${rd_ratio} (limit ${PERF_RD_RATIO_LIMIT})"
rd_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const c = j.candidates; process.stdout.write([c.length, c.every((e) => e.reader_count === 16000 && e.readers.length === 5 && e.readers[0] === "src/g0.txt:1")].join("|"))' "$WORK/perf-rd.json")"
# 92.10b: the control really matches nothing (all unread, exit 0), else subtracting it would hide real per-candidate work.
# An absolute guard control < 10 x base was skipped: control/base reaches ~8.6 on 2 cores, no sound margin.
rd_control_facts="$(node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([j.counts.candidates, j.counts.read, j.candidates.every((e) => e.reader_count === 0)].join("|"))' "$WORK/perf-rd-control.json")"
expect "92.10b control: every candidate unread, zero readers (exit 0)" "0|$PERF_RD_CANDIDATES|0|true" "$rd_control_rc|$rd_control_facts"
expect "92.10a every candidate has 16000 readers, five listed, first src/g0.txt:1 (exit 1)" "1|$PERF_RD_CANDIDATES|true" "$RC|$rd_facts"
[[ "$rd_ratio_x10" -lt $(( PERF_RD_RATIO_LIMIT * 10 )) ]] && ok "92.10 (full - control) / base = ${rd_ratio} is under ${PERF_RD_RATIO_LIMIT}" || bad "92.10 (full - control) / base = ${rd_ratio} is not under ${PERF_RD_RATIO_LIMIT}"

#!/usr/bin/env bash
# P1 (SC-005): 200 findings over a 5,000-line file set (25 files of 200 lines) are checked in check mode in under 2 s of wall
# time, node start included. Sourced by run-tests.sh; the measured time is printed and recorded in the wave evidence.

PERF_LIMIT_MS=2000

echo "== P1: 200 BLOCKERs over 25 files of 200 lines, check mode under ${PERF_LIMIT_MS} ms"
fx_repo "$WORK/perf-repo"
for ((f = 1; f <= 25; f++)); do
  body=""
  for ((l = 1; l <= 200; l++)); do body+="  file${f}_line_${l}();"$'\n'; done
  fx_put "src/f${f}.cjs" "$body"
done
fx_commit "perf base"
PERF_BASE="$FX_SHA"
fx_put "src/extra.cjs" $'extra();\n'
fx_commit "perf head"
PERF_HEAD="$FX_SHA"
PERF_WT="$FX_DIR"

PERF_BLOCK="$WORK/perf-block.json"
node -e '
  const blocker = [];
  for (let f = 1; f <= 25; f++) {
    for (let k = 0; k < 8; k++) {
      const line = 10 + k * 20;
      blocker.push({ title: "P" + f + "-" + k, file: "src/f" + f + ".cjs", line, detail: "d",
        evidence: "file" + f + "_line_" + line + "();" });
    }
  }
  process.stdout.write(JSON.stringify({ summary: "perf", blocker, major: [], minor: [] }));
' > "$PERF_BLOCK"

perf_now_ms() { node -e 'process.stdout.write(String(Date.now()))'; }
# One wall-clock sample is exposed to a scheduler slice under load: the MIN of three samples is the figure (the pattern of
# a1-review-verlauf/timing.cjs). The end stamp includes one extra node start (about 40 ms): each sample is a slight overestimate.
PERF_MS=""
for _sample in 1 2 3; do
  start_ms="$(perf_now_ms)"
  PERF_STAGED="$(cli_stage "$PERF_WT" "$PERF_BLOCK")"
  cli_run pf --check --worktree "$PERF_WT" --head "$PERF_HEAD" --base "$PERF_BASE" --reinhard "$PERF_STAGED"
  end_ms="$(perf_now_ms)"
  sample_ms=$(( end_ms - start_ms ))
  if [[ -z "$PERF_MS" || "$sample_ms" -lt "$PERF_MS" ]]; then PERF_MS="$sample_ms"; fi
done
echo "  P1 measured: ${PERF_MS} ms for $(jv "$CLI_OUT" 'j.blockers_checked') BLOCKERs"
cli_eq "P1 200 BLOCKERs checked, all verified" "$CLI_RC/$(jv "$CLI_OUT" 'j.blockers_checked + "/" + j.unverified')" "0/200/0"
if [[ "$PERF_MS" -lt "$PERF_LIMIT_MS" ]]; then pass_case "P1 ${PERF_MS} ms < ${PERF_LIMIT_MS} ms"; else fail_case "P1 ${PERF_MS} ms >= ${PERF_LIMIT_MS} ms"; fi

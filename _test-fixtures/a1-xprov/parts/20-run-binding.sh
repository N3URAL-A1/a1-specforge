#!/usr/bin/env bash
# Part 20 — spec 014 Wave 6: the scan-bound `run`, the pre-spawn re-check and
# gitleaks as a requirement (FR-006, FR-008, FR-011). Sourced by run-tests.sh.
#
# Expectations are literals from the spec (reason codes, details, counts); the
# snapshot state is built with plain git, never with the module under test. Every
# arm runs under its OWN fresh HOME, so scan records and snapshots of other arms
# never leak in. The recording fake runner counts invocations: a fresh argv file
# per call, "invoked" means the file exists. Arm -> the single production change
# that turns it red:
#
#   RB1  hand-made clone snap-x + hand-built inputs -> exit 1 snapshot_not_scanned
#        / not_under_snapshots_dir, 0 invocations, artifacts listing unchanged, log
#        entry.                               Red if `run` takes any snap-* dir.
#   RB2  a copy of a real snapshot at <snapshots>/snap-copy -> no_scan_record.
#                                             Red if the record is not required.
#   RB3  a commit made inside a real snapshot -> record_mismatch.
#                                             Red if the commit is not compared.
#   RB4  snapshot of repo A, cwd in permitted repo B -> repo_mismatch.
#                                             Red if repo_key is not compared.
#   RB5  touch <snapshot>/planted.txt, review run (also on a snapshot built with --base; xprov run no longer serves inspect, spec 038 SEC-7) ->
#        snapshot_changed_after_scan / untracked_or_modified_file.
#                                             Red if there is no status re-check.
#   RB6  update-index --cacheinfo swap -> index_mismatch; edited tracked bytes ->
#        untracked_or_modified_file.          Red if ls-files -s is not compared.
#   RB7  unplanted snapshot -> the runner is reached exactly once (review, also on a base snapshot).
#                                             Red if the binding refuses a good one.
#   RB8  a commit that tracks AGENTS.md (stripped by the snapshot) still runs.
#                                             Red if the status check is "empty".
#   GL1  gate, blocking row, no gitleaks on PATH -> exit 1, step preflight,
#        preflight_failed, detail gitleaks_missing + brew install gitleaks, no
#        snapshot, runner 0; with the stub on PATH the same call reaches the runner.
#   GL2  gate, warning row, no gitleaks -> preflight_failed / gitleaks_missing, runner 0 (SEC-2).
#   GL3  snapshot + run without gitleaks, blocking row -> preflight_failed /
#        gitleaks_missing, 0 invocations; warning row -> the same (SEC-2).
#   GL4  bin/ci-install-gitleaks.sh: checksum mismatch -> non-zero and nothing
#        extracted; match -> extracted and executable.
#   GL5  test.yml: the pinned install step precedes "Fixtures", with the Wave 0
#        version and sha256 literals and the GITHUB_PATH hand-off.
#
# Rule 7: the gitleaks-free PATH replaces every PATH dir that holds a `gitleaks`
# by a shadow dir of symlinks to its other entries; the helper proves
# `! command -v gitleaks` before use and the arm FAILS (never skips) otherwise.

mk_workdir TMP20 tmp20
SAVED_HOME_20="$HOME"
RB_N=0
RB_GITLEAKS_VERSION="8.30.1"
RB_GITLEAKS_SHA256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"
RB_PATH=""

# rb_pin_row <warning|blocking> — sets the plan-review-xprov row of the TREE copy's registry.
rb_pin_row() {
  node -e '
    const fs = require("fs"); const [file, value] = process.argv.slice(1);
    const lines = fs.readFileSync(file, "utf8").split("\n").map((l) =>
      l.startsWith("| `plan-review-xprov` |") ? l.replace(/\| (warning|blocking) \|/, "| " + value + " |") : l);
    fs.writeFileSync(file, lines.join("\n"));
  ' "$TREE/_shared/gates-registry.md" "$1" || bad "rb_pin_row: could not set the registry copy to $1"
}

# rb_arm [enforcement] — fresh HOME, tree, phase repo p20, permit (file + store), compliant Codex home with the auth symlink.
rb_arm() {
  mk_workdir HOME home20; export HOME; mkdir -p "$HOME/.codex"
  printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
  make_tree; rb_pin_row "${1:-blocking}"; make_phase p20
  write_permit "$PHASE_REPO" fixture record/2026-10-09-fixture.md
  make_home; ln -s "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
  RB_PATH=""
}

# rb_snap [base] — snapshot of $PHASE_REPO HEAD with the PLAN.md copy. Sets RB_SOUT, RB_SERR, RB_SRC, RB_SNAP.
rb_snap() {
  local extra=(--plan "$PHASE_PLAN"); [[ -n "${1:-}" ]] && extra+=(--base "$1")
  RB_SOUT="$( [[ -n "$RB_PATH" ]] && export PATH="$RB_PATH"; cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov snapshot --repo "$PHASE_REPO" --commit HEAD "${extra[@]}" 2>"$TMP20/snap-err.txt")"; RB_SRC=$?
  RB_SERR="$(cat "$TMP20/snap-err.txt")"
  RB_SNAP="$(json_get "$RB_SOUT" "j.snapshot || ''")"; [[ "$RB_SNAP" == "UNPARSEABLE" ]] && RB_SNAP=""
}

# rb_run <mode> [flags] — `xprov run` on $RB_SNAP from $RB_CWD (default $PHASE_REPO). Sets RB_OUT, RB_ERR, RB_RC, RB_ARGV.
rb_run() {
  local mode="$1"; shift
  RB_N=$((RB_N + 1)); RB_ARGV="$TMP20/argv-$RB_N.json"
  FAKE_RUNNER_ARGV_FILE="$RB_ARGV" FAKE_RUNNER_CASE=approved fake_runner_env
  XPR="$(xp_request "${RB_CWD:-$PHASE_REPO}" p20)" # spec 038: `xprov run` sends only for a claimed owner request (a granted one where Codex can run)
  RB_OUT="$( [[ -n "$RB_PATH" ]] && export PATH="$RB_PATH"; cd "${RB_CWD:-$PHASE_REPO}" && node "$TREE_TOOLS" xprov run --mode "$mode" --snapshot "$RB_SNAP" --plan "$RB_SNAP.inputs/PLAN.md" --phase p20 --gate "$GATE_PLAN" --request "$XPR" --timeout 7 "$@" 2>"$TMP20/run-err.txt")"; RB_RC=$?
  RB_ERR="$(cat "$TMP20/run-err.txt")"
}

rb_invoked() { if [[ -f "$RB_ARGV" ]]; then echo 1; else echo 0; fi; }
rb_listing() { if [[ -d "$HOME/.a1-xprov/artifacts" ]]; then (cd "$HOME/.a1-xprov/artifacts" && find . | LC_ALL=C sort); else echo "(absent)"; fi; }

# rb_expect <name> <reason> <detail> — the last rb_run was refused with exactly this reason and detail, nothing spawned.
rb_expect() {
  assert_rc "$1 exits 1" 1 "$RB_RC" "$RB_ERR"
  assert_json "$1 reason/detail" "$RB_OUT" "[j.reason, j.reason_detail].join('/')" "$2/$3"
  assert_eq "$1 the fake runner was invoked 0 times" "$(rb_invoked)" "0"
}

# rb_commit <msg> — commit everything in $PHASE_REPO; updates PHASE_HEAD.
rb_commit() { ( cd "$PHASE_REPO" && git add -A && git commit -qm "$1" ); PHASE_HEAD="$(cd "$PHASE_REPO" && git rev-parse HEAD)"; }

# ---------- RB0: git_in refuses an empty or relative directory (the 2026-11 leak: an empty RB_SNAP made `git -C ""` commit into the repo under test) ----------
{
  guard_repo="$TMP20/guard-repo"; mkdir -p "$guard_repo"
  ( cd "$guard_repo" && git init -q && git -c user.name=x -c user.email=x@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m base )
  guard_head() { git -C "$guard_repo" rev-parse HEAD; }
  guard_before="$(guard_head)"
  # the hazard itself, on the scratch repo only: a bare `git -C ""` run with the repo as cwd commits into it
  ( cd "$guard_repo" && git -C "" -c user.name=x -c user.email=x@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m leak ) >/dev/null 2>&1  # l3-allow: the hazard itself, scratch repo only
  [[ "$(guard_head)" != "$guard_before" ]] && ok "RB0 setup: a bare git -C \"\" does commit into the cwd repository (the hazard is real)" || bad "RB0 setup: the hazard did not reproduce"
  guard_before="$(guard_head)"
  for guard_arg in "" "." "relative/dir" "$TMP20/not-a-repo"; do
    ( cd "$guard_repo" && git_in "$guard_arg" -c user.name=x -c user.email=x@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m leak ) >/dev/null 2>&1; guard_rc=$?
    assert_eq "RB0 git_in '${guard_arg:-<empty>}' is refused (exit 1) and the cwd repository keeps its HEAD" "$guard_rc/$([[ "$(guard_head)" == "$guard_before" ]] && echo same || echo moved)" "1/same"
  done
}

# ---------- RB1: a hand-made clone is not a scanned snapshot ----------
{
  rb_arm
  RB_SNAP="$TMP20/snap-x"
  git clone -q "$PHASE_REPO" "$RB_SNAP"
  mkdir -p "$RB_SNAP.inputs"; cp "$PHASE_PLAN" "$RB_SNAP.inputs/PLAN.md"
  printf '{"plan":"%s"}\n' "$(sha256_of "$PHASE_PLAN")" > "$RB_SNAP.inputs/inputs.json"
  xp_request "$PHASE_REPO" p20 >/dev/null # the owner's request is claimed before the listing is taken (the run itself must add nothing)
  before="$(rb_listing)"
  rb_run review
  rb_expect "RB1 hand-made clone" snapshot_not_scanned not_under_snapshots_dir
  assert_eq "RB1 the artifacts listing is unchanged" "$(rb_listing)" "$before"
  grep -q "verdict: fail/snapshot_not_scanned" "$PHASE_DIR/PLAN-REVIEW-LOG.md" 2>/dev/null \
    && ok "RB1 the refusal is logged like the other pre-spawn refusals" || bad "RB1 no fail/snapshot_not_scanned entry in PLAN-REVIEW-LOG.md"
}

# ---------- RB2: a copied snapshot has no record ----------
{
  rb_arm; rb_snap
  assert_rc "RB2 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  copy="$(dirname "$RB_SNAP")/snap-copy"
  cp -R "$RB_SNAP" "$copy"; cp -R "$RB_SNAP.inputs" "$copy.inputs"
  RB_SNAP="$copy"
  rb_run review
  rb_expect "RB2 copied snapshot" snapshot_not_scanned no_scan_record
}

# ---------- RB3: a commit inside the snapshot ----------
{
  rb_arm; rb_snap
  assert_rc "RB3 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  git_in "$RB_SNAP" -c user.name=x -c user.email=x@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m "planted commit"
  rb_run review
  rb_expect "RB3 commit inside the snapshot" snapshot_not_scanned record_mismatch
}

# ---------- RB4: snapshot of repo A, cwd in repo B ----------
{
  rb_arm; rb_snap
  assert_rc "RB4 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  repo_a="$PHASE_REPO"
  make_phase p20; write_permit "$PHASE_REPO" fixture record/2026-10-09-fixture.md   # repo B: its own valid permit
  [[ "$PHASE_REPO" != "$repo_a" ]] || bad "RB4 setup: repo B is repo A"
  RB_CWD="$PHASE_REPO"; rb_run review; unset RB_CWD
  rb_expect "RB4 snapshot of repo A run from repo B" snapshot_not_scanned repo_mismatch
}

# ---------- RB5: a planted file, review and inspect mode ----------
{
  rb_arm; rb_snap
  assert_rc "RB5 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  touch "$RB_SNAP/planted.txt"
  rb_run review
  rb_expect "RB5 planted file, review mode" snapshot_changed_after_scan untracked_or_modified_file

  rb_arm
  base="$PHASE_HEAD"; printf 'export const two = 2;\n' > "$PHASE_REPO/src/two.js"; rb_commit "fixture: wave commit"
  rb_snap "$base"
  assert_rc "RB5b setup: inspect snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  touch "$RB_SNAP/planted.txt"
  rb_run review
  rb_expect "RB5b planted file, review run on a snapshot built with --base" snapshot_changed_after_scan untracked_or_modified_file
}

# ---------- RB6: index swap and edited bytes ----------
{
  rb_arm; rb_snap
  assert_rc "RB6 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  other="$(printf 'something else\n' | git_in "$RB_SNAP" hash-object -w --stdin)"
  git_in "$RB_SNAP" update-index --cacheinfo "100644,$other,src/add.js"
  rb_run review
  rb_expect "RB6 update-index swap" snapshot_changed_after_scan index_mismatch

  rb_arm; rb_snap
  assert_rc "RB6b setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  printf '// edited\n' >> "$RB_SNAP/src/add.js"
  rb_run review
  rb_expect "RB6b edited tracked bytes" snapshot_changed_after_scan untracked_or_modified_file
}

# ---------- RB7: nothing planted -> the runner is reached once ----------
{
  rb_arm; rb_snap
  assert_rc "RB7 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  rb_run review
  assert_rc "RB7 review: an unplanted snapshot runs" 0 "$RB_RC" "$RB_ERR"
  assert_eq "RB7 review: the fake runner was invoked once" "$(rb_invoked)" "1"

  rb_arm
  base="$PHASE_HEAD"; printf 'export const two = 2;\n' > "$PHASE_REPO/src/two.js"; rb_commit "fixture: wave commit"
  rb_snap "$base"
  rb_run review
  assert_rc "RB7 review run on a snapshot built with --base: an unplanted snapshot runs" 0 "$RB_RC" "$RB_ERR"
  assert_eq "RB7 base snapshot: the fake runner was invoked once" "$(rb_invoked)" "1"
}

# ---------- RB8: a tracked AGENTS.md is stripped by the snapshot and still passes ----------
{
  rb_arm
  printf 'repo-local agent notes\n' > "$PHASE_REPO/AGENTS.md"; rb_commit "fixture: tracked AGENTS.md"
  rb_snap
  assert_rc "RB8 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  [[ ! -e "$RB_SNAP/AGENTS.md" ]] && ok "RB8 setup: AGENTS.md was stripped from the snapshot" || bad "RB8 setup: AGENTS.md still in the snapshot"
  rb_run review
  assert_rc "RB8 a snapshot with a stripped tracked file runs" 0 "$RB_RC" "$RB_ERR"
  assert_eq "RB8 the fake runner was invoked once" "$(rb_invoked)" "1"
}

# ---------- GL1: blocking gate without gitleaks ----------
# rb_gate [flags] — `xprov gate --phase p20 …` from $PHASE_REPO under $RB_PATH. Sets G20_OUT, G20_ERR, G20_RC, RB_ARGV.
rb_gate() {
  RB_N=$((RB_N + 1)); RB_ARGV="$TMP20/argv-$RB_N.json"
  FAKE_RUNNER_ARGV_FILE="$RB_ARGV" FAKE_RUNNER_CASE=approved fake_runner_env
  xp_grant_try "$PHASE_REPO" p20 >/dev/null # spec 038: request granted
  G20_OUT="$( [[ -n "$RB_PATH" ]] && export PATH="$RB_PATH"; cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov gate --phase p20 --gate "$GATE_PLAN" --timeout 7 "$@" 2>"$TMP20/gate-err.txt")"; G20_RC=$?
  G20_ERR="$(cat "$TMP20/gate-err.txt")"
}
rb_snaps_left() { ls -d "$HOME/.a1-xprov/snapshots"/snap-* 2>/dev/null | wc -l | tr -d ' '; }

NOGL_PATH="$(rb_nogl_path)"
if [[ -z "$NOGL_PATH" ]]; then
  bad "GL setup: a PATH without gitleaks could not be built (rule 7); the GL arms cannot run"
else
  ok "GL setup: a PATH without gitleaks exists (! command -v gitleaks)"
  {
    rb_arm blocking; RB_PATH="$NOGL_PATH"
    rb_gate
    assert_rc "GL1 blocking gate without gitleaks exits 1" 1 "$G20_RC" "$G20_ERR"
    assert_json "GL1 step preflight, reason preflight_failed" "$G20_OUT" "[j.step, j.reason, j.verdict].join('/')" "preflight/preflight_failed/fail"
    assert_json "GL1 detail names gitleaks_missing and the install hint" "$G20_OUT" "String(j.reason_detail).includes('gitleaks_missing') && String(j.reason_detail).includes('brew install gitleaks')" "true"
    assert_eq "GL1 no snapshot was created" "$(rb_snaps_left)" "0"
    assert_eq "GL1 the fake runner was invoked 0 times" "$(rb_invoked)" "0"

    RB_PATH=""; rb_gate
    assert_rc "GL1 control: the same gate with the stub gitleaks on PATH exits 0" 0 "$G20_RC" "$G20_ERR"
    assert_eq "GL1 control: the fake runner was invoked once" "$(rb_invoked)" "1"
    assert_json "GL1 control: stdout carries gitleaks:true" "$G20_OUT" "j.gitleaks" "true"
  }

  # ---------- GL2: a warning gate needs gitleaks too (SEC-2: every gate that sends to Codex) ----------
  {
    rb_arm warning; RB_PATH="$NOGL_PATH"
    rb_gate
    assert_rc "GL2 warning gate without gitleaks exits 1" 1 "$G20_RC" "$G20_ERR"
    assert_json "GL2 step preflight, preflight_failed, detail gitleaks_missing" "$G20_OUT" "[j.step, j.reason, String(j.reason_detail).includes('gitleaks_missing')].join('/')" "preflight/preflight_failed/true"
    assert_eq "GL2 the fake runner was invoked 0 times" "$(rb_invoked)" "0"
    assert_eq "GL2 no patterns-only warning line (nothing was sent)" "$(grep -c 'patterns-only secret scan' <<<"$G20_ERR")" "0"
  }

  # ---------- GL3: direct snapshot + run ----------
  {
    rb_arm blocking; RB_PATH="$NOGL_PATH"; rb_snap
    assert_rc "GL3 setup: snapshot without gitleaks exits 0" 0 "$RB_SRC" "$RB_SERR"
    assert_json "GL3 setup: the snapshot result says gitleaks:false" "$RB_SOUT" "j.gitleaks" "false"
    rb_run review
    rb_expect "GL3 blocking run on a gitleaks-free snapshot" preflight_failed gitleaks_missing

    rb_arm warning; RB_PATH="$NOGL_PATH"; rb_snap
    rb_run review
    rb_expect "GL3 warning row, gitleaks-free snapshot (SEC-2)" preflight_failed gitleaks_missing
  }
fi
RB_PATH=""

# ---------- GL4: the CI install script ----------
{
  INSTALL_GL="$REPO_ROOT/bin/ci-install-gitleaks.sh"
  [[ -f "$INSTALL_GL" ]] && ok "GL4 bin/ci-install-gitleaks.sh exists" || bad "GL4 bin/ci-install-gitleaks.sh is missing"
  src="$TMP20/gl-src"; mkdir -p "$src"
  printf '#!/bin/sh\necho "fake gitleaks"\n' > "$src/gitleaks"; chmod 755 "$src/gitleaks"
  ( cd "$src" && tar -czf "$TMP20/gitleaks-fixture.tar.gz" gitleaks )
  good_sha="$(sha256_of "$TMP20/gitleaks-fixture.tar.gz")"
  bad_sha="$(printf '%s' "$good_sha" | tr '0-9a-f' '1-9a-f0' )"
  [[ "$bad_sha" != "$good_sha" ]] || bad_sha="0000000000000000000000000000000000000000000000000000000000000000"

  dest_bad="$TMP20/dest-bad"
  bash "$INSTALL_GL" "$RB_GITLEAKS_VERSION" "$bad_sha" "$dest_bad" --archive "$TMP20/gitleaks-fixture.tar.gz" >"$TMP20/gl4.out" 2>"$TMP20/gl4.err"; rc=$?
  assert_rc "GL4 a checksum mismatch exits 1" 1 "$rc" "$(cat "$TMP20/gl4.err")"
  grep -qi "mismatch" "$TMP20/gl4.err" && ok "GL4 the refusal names the checksum mismatch" || bad "GL4 the refusal does not say checksum mismatch: $(cat "$TMP20/gl4.err")"
  [[ ! -e "$dest_bad/gitleaks" ]] && ok "GL4 a checksum mismatch extracts nothing" || bad "GL4 the binary was extracted despite the mismatch"

  dest_ok="$TMP20/dest-ok"
  bash "$INSTALL_GL" "$RB_GITLEAKS_VERSION" "$good_sha" "$dest_ok" --archive "$TMP20/gitleaks-fixture.tar.gz" >"$TMP20/gl4.out" 2>"$TMP20/gl4.err"; rc=$?
  assert_rc "GL4 a matching checksum exits 0" 0 "$rc" "$(cat "$TMP20/gl4.err")"
  [[ -x "$dest_ok/gitleaks" ]] && ok "GL4 the binary is extracted and executable" || bad "GL4 no executable $dest_ok/gitleaks"

  bash "$INSTALL_GL" "$RB_GITLEAKS_VERSION" "not-a-sha" "$TMP20/dest-usage" --archive "$TMP20/gitleaks-fixture.tar.gz" >/dev/null 2>&1; rc=$?
  [[ $rc -ne 0 && ! -e "$TMP20/dest-usage/gitleaks" ]] && ok "GL4 a malformed sha256 argument is refused" || bad "GL4 a malformed sha256 argument was accepted (exit $rc)"
}

# ---------- GL5: the CI workflow step ----------
{
  step="$(node -e '
    const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n");
    const steps = []; let cur = null;
    for (const l of lines) {
      const m = l.match(/^\s*- (?:name|uses):\s*(.*)$/);
      if (m) { cur = { name: m[1].trim(), body: "" }; steps.push(cur); continue; }
      if (cur) cur.body += l + "\n";
    }
    const fx = steps.findIndex((s) => s.name === "Fixtures");
    const gl = steps.findIndex((s) => s.body.includes("bin/ci-install-gitleaks.sh"));
    const body = gl >= 0 ? steps[gl].body : "";
    process.stdout.write(JSON.stringify({ before: fx >= 0 && gl >= 0 && gl < fx, version: body.includes(process.argv[2]), sha: body.includes(process.argv[3]), path: body.includes("GITHUB_PATH") }));
  ' "$REPO_ROOT/.github/workflows/test.yml" "$RB_GITLEAKS_VERSION" "$RB_GITLEAKS_SHA256" 2>&1)"
  assert_json "GL5 the install step runs before Fixtures" "$step" "j.before" "true"
  assert_json "GL5 the step pins the Wave 0 version" "$step" "j.version" "true"
  assert_json "GL5 the step pins the Wave 0 sha256" "$step" "j.sha" "true"
  assert_json "GL5 the step appends the install dir to GITHUB_PATH" "$step" "j.path" "true"
}

# ---------- Wave 6 security-review conditions (Samuel, 2026-10-09) ----------
# Literals from the review: SEC-1 `run --gate` takes only the registered xprov gate (spec 025: plan-review-xprov); SEC-2 the
# snapshot's git metadata (config, hooks, info) is bound by a hash in the scan record and
# every a1 git call on a snapshot pins four keys; SEC-3 the realpath is used from the
# binding on. Arm -> the single production change that turns it red:
#
#   RF1  --gate phantom / reconcile-probe + record gitleaks:false -> exit 2, 0 spawns;
#        plan-review-xprov still runs; the removed wave-inspect-xprov is a usage error too (spec 025).
#                                               Red if any unregistered gate id is accepted.
#   RF2  fsmonitor script appended to the snapshot's .git/config -> snapshot_changed_after_scan
#        / git_meta_mismatch, marker file absent, 0 spawns.
#                                               Red if the config is not bound by a hash.
#   RF3  trustctime=false + checkStat=minimal + same-size edit with the mtime restored ->
#        git_meta_mismatch; hooks/ file and info/exclude line added -> git_meta_mismatch.
#   RF4  in-process: statusSha256 / lsFilesStaged of a clone with a planted fsmonitor start
#        nothing; a same-size edit under trustctime=false is still seen; the runner env
#        carries the four pinned keys.         Red if the git calls are not pinned.
#   RF5  --snapshot given through a symlinked parent -> the runner's --repo and the stdout
#        snapshot are the realpath.            Red if ctx.snapshot stays the flag value.

rf_run_gate() { # <gate> [mode] — like rb_run, with an explicit --gate
  local gate="$1"
  RB_N=$((RB_N + 1)); RB_ARGV="$TMP20/argv-$RB_N.json"
  FAKE_RUNNER_ARGV_FILE="$RB_ARGV" FAKE_RUNNER_CASE=approved fake_runner_env
  XPR="$(xp_request "$PHASE_REPO" p20)" # spec 038: `xprov run` sends only for a claimed owner request (a granted one where Codex can run)
  RB_OUT="$( [[ -n "$RB_PATH" ]] && export PATH="$RB_PATH"; cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov run --mode "${2:-review}" --snapshot "$RB_SNAP" --plan "$RB_SNAP.inputs/PLAN.md" --phase p20 --gate "$gate" --request "$XPR" --timeout 7 2>"$TMP20/run-err.txt")"; RB_RC=$?
  RB_ERR="$(cat "$TMP20/run-err.txt")"
}

# rf_flip_first_byte <file> — same size, other first byte, the original mtime to the nanosecond (touch -r), after the
# index entry stopped being racy (git re-reads a file whose mtime is not older than the index).
rf_flip_first_byte() {
  local ref="$TMP20/flip-ref"
  # deliberate-timeout: file mtime granularity: the index entry must stop being racy
  sleep 1.1; git -C "$(dirname "$1")" update-index --refresh -q >/dev/null 2>&1
  cp -p "$1" "$ref"
  node -e '
    const fs = require("fs"); const f = process.argv[1]; const b = fs.readFileSync(f);
    b[0] = b[0] === 88 ? 89 : 88; fs.writeFileSync(f, b);
  ' "$1"
  touch -r "$ref" "$1"
}

# rf_plant_fsmonitor <dir> <marker> — a core.fsmonitor script that leaves <marker> behind, appended to <dir>/.git/config.
rf_plant_fsmonitor() {
  local script="$2.sh"
  printf '#!/bin/sh\ntouch "%s"\nprintf "\\0"\n' "$2" > "$script"; chmod 755 "$script"
  printf '[core]\n\tfsmonitor = %s\n' "$script" >> "$1/.git/config"
}

# ---------- RF1: only the registered xprov gate may drive `run` ----------
if [[ -n "$NOGL_PATH" ]]; then
  rb_arm blocking; RB_PATH="$NOGL_PATH"; rb_snap
  assert_rc "RF1 setup: snapshot without gitleaks exits 0" 0 "$RB_SRC" "$RB_SERR"
  assert_json "RF1 setup: the record says gitleaks:false" "$RB_SOUT" "j.gitleaks" "false"
  for g in phantom reconcile-probe nonexistent-gate wave-inspect-xprov; do
    rf_run_gate "$g"
    assert_rc "RF1 --gate $g is a usage error" 2 "$RB_RC" "$RB_ERR"
    assert_eq "RF1 --gate $g: the fake runner was invoked 0 times" "$(rb_invoked)" "0"
  done
  RB_PATH=""
fi
{
  rb_arm blocking; rb_snap
  rf_run_gate "$GATE_PLAN"
  assert_rc "RF1 control: --gate $GATE_PLAN still runs" 0 "$RB_RC" "$RB_ERR"
  assert_eq "RF1 control: the fake runner was invoked once" "$(rb_invoked)" "1"
}

# ---------- RF2: a planted fsmonitor never runs and is refused ----------
{
  rb_arm; rb_snap
  assert_rc "RF2 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  marker="$TMP20/fsmon-marker-2"; rm -f "$marker"
  rf_plant_fsmonitor "$RB_SNAP" "$marker"
  rb_run review
  rb_expect "RF2 fsmonitor in the snapshot config" snapshot_changed_after_scan git_meta_mismatch
  [[ ! -e "$marker" ]] && ok "RF2 the fsmonitor script never ran" || bad "RF2 the fsmonitor script ran (marker exists)"
}

# ---------- RF3: trust-flag trick, a planted hook and an exclude line are refused ----------
{
  rb_arm; rb_snap
  assert_rc "RF3 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  f="$RB_SNAP/src/add.js"; size_before="$(wc -c < "$f" | tr -d ' ')"
  rf_flip_first_byte "$f"
  printf '[core]\n\ttrustctime = false\n\tcheckStat = minimal\n' >> "$RB_SNAP/.git/config"
  assert_eq "RF3 setup: the edit has the original size" "$(wc -c < "$f" | tr -d ' ')" "$size_before"
  rb_run review
  rb_expect "RF3 trustctime=false + checkStat=minimal + same-size edit" snapshot_changed_after_scan git_meta_mismatch

  rb_arm; rb_snap
  mkdir -p "$RB_SNAP/.git/hooks"   # the clone is built with an empty template (Wave 10): no hooks/ or info/ of its own
  printf '#!/bin/sh\nexit 0\n' > "$RB_SNAP/.git/hooks/post-checkout"; chmod 755 "$RB_SNAP/.git/hooks/post-checkout"
  rb_run review
  rb_expect "RF3b a hook file added under .git/hooks" snapshot_changed_after_scan git_meta_mismatch

  rb_arm; rb_snap
  mkdir -p "$RB_SNAP/.git/info"
  printf '# planted\n' >> "$RB_SNAP/.git/info/exclude"
  rb_run review
  rb_expect "RF3c a line added to .git/info/exclude" snapshot_changed_after_scan git_meta_mismatch
}

# ---------- RF4: the git calls on a snapshot are pinned ----------
{
  rb_arm; rb_snap
  assert_rc "RF4 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  marker="$TMP20/fsmon-marker-4"; rm -f "$marker"
  f="$RB_SNAP/src/add.js"; size_before="$(wc -c < "$f" | tr -d ' ')"
  before="$(node -e 'process.stdout.write(String(require(process.argv[1] + "/_shared/lib/xprov-snapshot.cjs").statusSha256(process.argv[2])))' "$TREE" "$RB_SNAP")"
  rf_flip_first_byte "$f"   # first: its update-index --refresh would run a planted fsmonitor
  printf '[core]\n\ttrustctime = false\n\tcheckStat = minimal\n' >> "$RB_SNAP/.git/config"
  rf_plant_fsmonitor "$RB_SNAP" "$marker"
  got="$(node -e '
    const S = require(process.argv[1] + "/_shared/lib/xprov-snapshot.cjs");
    const after = S.statusSha256(process.argv[2]);
    const ls = S.lsFilesStaged(process.argv[2]);
    process.stdout.write(JSON.stringify({ seen: after !== process.argv[3], ls: Boolean(ls.index_sha256) }));
  ' "$TREE" "$RB_SNAP" "$before" 2>&1)"
  assert_json "RF4 a same-size edit under trustctime=false is still seen by the status hash" "$got" "j.seen" "true"
  assert_json "RF4 lsFilesStaged still answers" "$got" "j.ls" "true"
  [[ ! -e "$marker" ]] && ok "RF4 statusSha256 / lsFilesStaged start no fsmonitor" || bad "RF4 the fsmonitor script ran (marker exists)"
  assert_eq "RF4 setup: the file kept its size" "$(wc -c < "$f" | tr -d ' ')" "$size_before"

  rb_arm; rb_snap
  RB_N=$((RB_N + 1)); RB_ARGV="$TMP20/argv-$RB_N.json"; envf="$TMP20/runner-env-$RB_N.json"
  FAKE_RUNNER_ARGV_FILE="$RB_ARGV" FAKE_RUNNER_ENV_FILE="$envf" FAKE_RUNNER_CASE=approved fake_runner_env
  XPR="$(xp_request "$PHASE_REPO" p20)" # spec 038: `xprov run` sends only for a claimed owner request (a granted one where Codex can run)
  ( cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov run --mode review --snapshot "$RB_SNAP" --plan "$RB_SNAP.inputs/PLAN.md" --phase p20 --gate "$GATE_PLAN" --request "$XPR" --timeout 7 >/dev/null 2>&1 )
  pairs="$(json_get "$(cat "$envf" 2>/dev/null || echo '{}')" "(() => { const n = Number(j.GIT_CONFIG_COUNT); const o = {}; for (let i = 0; i < n; i++) o[j['GIT_CONFIG_KEY_' + i]] = j['GIT_CONFIG_VALUE_' + i]; return o; })()")"
  assert_eq "RF4 the runner env pins the git keys (four of Wave 6, three of Wave 10)" "$pairs" '{"core.fsmonitor":"false","core.hooksPath":"/dev/null","core.trustctime":"true","core.checkStat":"default","core.attributesFile":"/dev/null","core.excludesFile":"/dev/null","core.untrackedCache":"false"}'
}

# ---------- RF5: the realpath is used after the binding ----------
{
  rb_arm; rb_snap
  assert_rc "RF5 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  real="$(cd "$RB_SNAP" && pwd -P)"
  ln -s "$(dirname "$real")" "$TMP20/lnk"
  RB_N=$((RB_N + 1)); RB_ARGV="$TMP20/argv-$RB_N.json"
  FAKE_RUNNER_ARGV_FILE="$RB_ARGV" FAKE_RUNNER_CASE=approved fake_runner_env
  XPR="$(xp_request "$PHASE_REPO" p20)" # spec 038: `xprov run` sends only for a claimed owner request (a granted one where Codex can run)
  RB_OUT="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov run --mode review --snapshot "$TMP20/lnk/$(basename "$real")" --plan "$real.inputs/PLAN.md" --phase p20 --gate "$GATE_PLAN" --request "$XPR" --timeout 7 2>"$TMP20/run-err.txt")"; RB_RC=$?
  assert_rc "RF5 a snapshot reached through a symlinked parent runs" 0 "$RB_RC" "$(cat "$TMP20/run-err.txt")"
  assert_json "RF5 the stdout snapshot is the realpath" "$RB_OUT" "j.snapshot" "$real"
  assert_eq "RF5 the runner's --repo is the realpath" "$(json_get "$(cat "$RB_ARGV")" "j[j.indexOf('--repo') + 1]")" "$real"
}

# ---------- Wave 6 review conditions, round 2 (Reinhard, 2026-10-09): the git dir itself ----------
#   RG1  .git/commondir -> a foreign common dir holding filter.pwn.clean + info/attributes: refused with
#        git_dir_forbidden_entry before any git call; the filter marker never appears; 0 spawns.
#   RG2  .git/objects/info/alternates -> the same refusal.
#   RG3  inherited GIT_DIR / GIT_INDEX_FILE / GIT_OBJECT_DIRECTORY never reach a snapshot git call
#        (pinnedGitEnv drops them, then sets GIT_DIR/GIT_COMMON_DIR/GIT_WORK_TREE of the snapshot itself);
#        the runner env carries the snapshot's own GIT_DIR / GIT_COMMON_DIR.

# rg_foreign_common <snapshot> <marker> — a copy of the snapshot's .git with a clean filter on every path.
rg_foreign_common() {
  local f="$TMP20/foreign-$RB_N"; a1_fx_rm_tree "$f"; cp -R "$1/.git" "$f"
  printf '#!/bin/sh\ntouch "%s"\ncat\n' "$2" > "$f.sh"; chmod 755 "$f.sh"
  printf '[filter "pwn"]\n\tclean = %s\n' "$f.sh" >> "$f/config"
  mkdir -p "$f/info"; printf '* filter=pwn\n' > "$f/info/attributes"
  printf '%s\n' "$f" > "$1/.git/commondir"
  find "$1" -path "$1/.git" -prune -o -type f -exec touch {} +   # every tracked file looks stat-dirty to git status
}

{
  rb_arm; rb_snap
  assert_rc "RG1 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  marker="$TMP20/pwn-marker-1"; rm -f "$marker"
  rg_foreign_common "$RB_SNAP" "$marker"
  rb_run review
  rb_expect "RG1 .git/commondir to a foreign common dir" snapshot_changed_after_scan git_dir_forbidden_entry
  [[ ! -e "$marker" ]] && ok "RG1 the foreign clean filter never ran" || bad "RG1 the foreign clean filter ran (marker exists)"
}

{
  rb_arm; rb_snap
  mkdir -p "$RB_SNAP/.git/objects/info"; printf '%s\n' "$PHASE_REPO/.git/objects" > "$RB_SNAP/.git/objects/info/alternates"
  rb_run review
  rb_expect "RG2 objects/info/alternates" snapshot_changed_after_scan git_dir_forbidden_entry
}

{
  rb_arm; rb_snap
  assert_rc "RG3 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  got="$(GIT_DIR="$PHASE_REPO/.git" GIT_INDEX_FILE="$TMP20/nope-index" GIT_OBJECT_DIRECTORY="$TMP20/nope-objects" node -e '
    const C = require(process.argv[1] + "/_shared/lib/xprov-common.cjs");
    const S = require(process.argv[1] + "/_shared/lib/xprov-snapshot.cjs");
    const snap = process.argv[2];
    const bare = C.pinnedGitEnv(null);
    const own = C.pinnedGitEnv(null, snap);
    process.stdout.write(JSON.stringify({
      dropped: ["GIT_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"].every((k) => !(k in bare)),
      own: [own.GIT_DIR, own.GIT_COMMON_DIR, own.GIT_WORK_TREE].join("|"),
      status: S.statusSha256(snap) !== null, ls: Boolean(S.lsFilesStaged(snap).index_sha256),
    }));
  ' "$TREE" "$RB_SNAP" 2>&1)"
  assert_json "RG3 inherited GIT_DIR / GIT_INDEX_FILE / GIT_OBJECT_DIRECTORY are dropped" "$got" "j.dropped" "true"
  assert_json "RG3 a snapshot call runs on the snapshot's own git dir, common dir and work tree" "$got" "j.own" "$RB_SNAP/.git|$RB_SNAP/.git|$RB_SNAP"
  assert_json "RG3 status and index hashes still answer under the poisoned env" "$got" "j.status + '/' + j.ls" "true/true"
  RB_N=$((RB_N + 1)); RB_ARGV="$TMP20/argv-$RB_N.json"; envf="$TMP20/runner-env-$RB_N.json"
  FAKE_RUNNER_ARGV_FILE="$RB_ARGV" FAKE_RUNNER_ENV_FILE="$envf" FAKE_RUNNER_CASE=approved fake_runner_env
  real="$(cd "$RB_SNAP" && pwd -P)"
  XPR="$(xp_request "$PHASE_REPO" p20)" # spec 038: `xprov run` sends only for a claimed owner request (a granted one where Codex can run)
  ( cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov run --mode review --snapshot "$RB_SNAP" --plan "$RB_SNAP.inputs/PLAN.md" --phase p20 --gate "$GATE_PLAN" --request "$XPR" --timeout 7 >/dev/null 2>&1 )
  assert_eq "RG3 the runner env names the snapshot's git dir, common dir and work tree" "$(json_get "$(cat "$envf" 2>/dev/null || echo '{}')" "[j.GIT_DIR, j.GIT_COMMON_DIR, j.GIT_WORK_TREE].join('|')")" "$real/.git|$real/.git|$real"
}


# ---------- Wave 10 (security re-check 2026-10-12, owner decision "Option A"): hermetic git on snapshots ----------
# The class: git configuration or objects from OUTSIDE the bound set (global ~/.gitconfig and attributes, the template
# dir at `git init`, replace refs, inherited GIT_* variables) steer the snapshot checks or the runner's diff.
#   RH1  a clean filter from the caller's global config + ~/.config/git/attributes hides a same-length secret written
#        after the scan -> refused untracked_or_modified_file; the filter program never runs.
#   RH2  GIT_TEMPLATE_DIR / global init.templateDir at snapshot time: the clone's config has no include; a planted
#        include/includeIf is refused git_dir_forbidden_entry.
#   RH3  refs/replace/<base blob> (loose, then packed-refs) -> git_dir_forbidden_entry, nothing spawned.
#   RH4  pinnedGitEnv: GIT_ATTR_SOURCE, GIT_TEMPLATE_DIR, GIT_EXEC_PATH, GIT_GRAFT_FILE, ... are dropped from the
#        caller's env; the hermetic keys are set; the runner env carries them too.
#   RH5  the work-tree content hash does not use git: a same-size edit changes it, a plain touch does not.
#   RH6  .git/shallow and refs/ are bound by the metadata hash.

rh_same_size_edit() { # <orig copy> <target>: same length, a secret-shaped line
  python3 -c "import sys;o=open(sys.argv[1],'rb').read();s=sys.argv[3].encode();s=(s+b' '*400)[:len(o)-1]+b'\n';open(sys.argv[2],'wb').write(s)" "$1" "$2" 'K="wJalrXUtnFEMI/K7MDENG/bPxRfiCYzEXAMPLEKEY";'
}

{
  rb_arm; rb_snap
  assert_rc "RH1 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  marker="$TMP20/pwn-rh1"; rm -f "$marker"
  orig="$TMP20/orig-rh1.js"; cp "$RB_SNAP/src/add.js" "$orig"
  printf '#!/bin/sh\ntouch "%s"\ncat "%s"\n' "$marker" "$orig" > "$TMP20/clean-rh1.sh"; chmod 755 "$TMP20/clean-rh1.sh"
  printf '[filter "pwn"]\n\tclean = %s\n' "$TMP20/clean-rh1.sh" >> "$HOME/.gitconfig"
  mkdir -p "$HOME/.config/git"; printf 'src/add.js filter=pwn\n' > "$HOME/.config/git/attributes"
  rh_same_size_edit "$orig" "$RB_SNAP/src/add.js"
  rb_run review
  rb_expect "RH1 a secret hidden by the caller's GLOBAL clean filter" snapshot_changed_after_scan untracked_or_modified_file
  [[ ! -e "$marker" ]] && ok "RH1 the global clean filter never ran" || bad "RH1 the global clean filter ran (marker exists)"
}

{
  rb_arm
  tpl="$TMP20/tpl-rh2"; a1_fx_rm_tree "$tpl"; mkdir -p "$tpl/info" "$tpl/hooks"; inc="$TMP20/inc-rh2.cfg"; : > "$inc"
  printf '[include]\n\tpath = %s\n' "$inc" > "$tpl/config"
  printf 'src/add.js filter=pwn\n' > "$tpl/info/attributes"
  printf '[init]\n\ttemplateDir = %s\n' "$tpl" >> "$HOME/.gitconfig"
  RB_SOUT="$(cd "$PHASE_REPO" && GIT_TEMPLATE_DIR="$tpl" node "$TREE_TOOLS" xprov snapshot --repo "$PHASE_REPO" --commit HEAD --plan "$PHASE_PLAN" 2>"$TMP20/snap-err.txt")"; RB_SRC=$?
  RB_SNAP="$(json_get "$RB_SOUT" "j.snapshot || ''")"
  assert_rc "RH2 setup: snapshot exits 0 with a template dir in env and in the global config" 0 "$RB_SRC" "$(cat "$TMP20/snap-err.txt")"
  assert_eq "RH2 the clone's config has no include" "$(grep -ci 'include' "$RB_SNAP/.git/config" 2>/dev/null || true)" "0"
  [[ ! -e "$RB_SNAP/.git/info/attributes" ]] && ok "RH2 the clone has no info/attributes from the template" || bad "RH2 the template's info/attributes landed in the clone"
  rb_arm; rb_snap
  printf '[include]\n\tpath = %s\n' "$inc" >> "$RB_SNAP/.git/config"
  rb_run review
  rb_expect "RH2 a planted [include] in the clone's config" snapshot_changed_after_scan git_dir_forbidden_entry
  rb_arm; rb_snap
  printf '[includeIf "gitdir:/"]\n\tpath = %s\n' "$inc" >> "$RB_SNAP/.git/config"
  rb_run review
  rb_expect "RH2 a planted [includeIf] in the clone's config" snapshot_changed_after_scan git_dir_forbidden_entry
}

{
  rb_arm
  base="$PHASE_HEAD"; printf 'export function add(a, b) { return a + b + 0; }\n' > "$PHASE_REPO/src/add.js"; rb_commit "wave"
  rb_snap "$base"
  assert_rc "RH3 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  oldblob="$(git_in "$RB_SNAP" rev-parse "$base:src/add.js")"
  newblob="$(printf 'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYzEXAMPLEKEY1\n' | git_in "$RB_SNAP" hash-object -w --stdin)"
  mkdir -p "$RB_SNAP/.git/refs/replace"; echo "$newblob" > "$RB_SNAP/.git/refs/replace/$oldblob"
  rb_run review
  rb_expect "RH3 a loose refs/replace/<base blob> (review run on a base snapshot)" snapshot_changed_after_scan git_dir_forbidden_entry
  a1_fx_rm_tree "$RB_SNAP/.git/refs/replace"
  printf '%s refs/replace/%s\n' "$newblob" "$oldblob" >> "$RB_SNAP/.git/packed-refs"
  rb_run review
  rb_expect "RH3 a refs/replace entry in packed-refs (review run on a base snapshot)" snapshot_changed_after_scan git_dir_forbidden_entry
}

{
  rb_arm; rb_snap
  assert_rc "RH4 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  got="$(GIT_ATTR_SOURCE=HEAD GIT_TEMPLATE_DIR="$TMP20" GIT_EXEC_PATH="$TMP20" GIT_GRAFT_FILE="$TMP20/g" GIT_NO_REPLACE_OBJECTS=0 GIT_CONFIG_GLOBAL="$TMP20/gc" GIT_DEFAULT_REF_FORMAT=reftable GIT_LITERAL_PATHSPECS=1 node -e '
    const C = require(process.argv[1] + "/_shared/lib/xprov-common.cjs");
    const R = require(process.argv[1] + "/_shared/lib/xprov-run.cjs");
    const snap = process.argv[2];
    const bare = C.pinnedGitEnv(null);
    const own = C.pinnedGitEnv(null, snap);
    const run = R.buildEnv(null, process.argv[3], snap);
    const view = (e) => ({ attr: e.GIT_ATTR_SOURCE, tpl: e.GIT_TEMPLATE_DIR, exec: e.GIT_EXEC_PATH, graft: e.GIT_GRAFT_FILE, fmt: e.GIT_DEFAULT_REF_FORMAT, lit: e.GIT_LITERAL_PATHSPECS,
      global: e.GIT_CONFIG_GLOBAL, nosys: e.GIT_CONFIG_NOSYSTEM, attrsys: e.GIT_ATTR_NOSYSTEM, norepl: e.GIT_NO_REPLACE_OBJECTS });
    process.stdout.write(JSON.stringify({ bare: view(bare), own: view(own), run: view(run) }));
  ' "$TREE" "$RB_SNAP" "$TMP20" 2>&1)"
  for who in bare own run; do
    assert_json "RH4 $who: inherited GIT_ATTR_SOURCE / TEMPLATE_DIR / EXEC_PATH / GRAFT_FILE / REF_FORMAT / PATHSPECS do not survive" "$got" \
      "[j.$who.attr, j.$who.tpl, j.$who.exec, j.$who.graft, j.$who.fmt, j.$who.lit].map(String).join('|')" "undefined|undefined|undefined|undefined|undefined|undefined"
    assert_json "RH4 $who: global config is /dev/null, no system config or attributes, replace objects off" "$got" \
      "[j.$who.global, j.$who.nosys, j.$who.attrsys, j.$who.norepl].join('|')" "/dev/null|1|1|1"
  done
  cfg="$(GIT_CONFIG_GLOBAL="$TMP20/gc" node -e '
    const C = require(process.argv[1] + "/_shared/lib/xprov-common.cjs");
    const e = C.pinnedGitEnv(null, process.argv[2]); const n = Number(e.GIT_CONFIG_COUNT);
    process.stdout.write(JSON.stringify(Array.from({ length: n }, (_x, i) => e["GIT_CONFIG_KEY_" + i] + "=" + e["GIT_CONFIG_VALUE_" + i])));
  ' "$TREE" "$RB_SNAP")"
  assert_json "RH4 core.attributesFile is pinned to /dev/null" "$cfg" "j.includes('core.attributesFile=/dev/null')" "true"
}

{
  rb_arm; rb_snap
  assert_rc "RH5 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  got="$(node -e '
    const fs = require("fs"); const S = require(process.argv[1] + "/_shared/lib/xprov-snapshot.cjs");
    const snap = process.argv[2]; const f = snap + "/src/add.js";
    const a = S.workTreeContentSha256(snap); fs.utimesSync(f, new Date(0), new Date(0)); const b = S.workTreeContentSha256(snap);
    const o = fs.readFileSync(f); const m = Buffer.from(o); m[0] = m[0] === 65 ? 66 : 65; fs.writeFileSync(f, m); const c = S.workTreeContentSha256(snap);
    fs.writeFileSync(f, o); fs.writeFileSync(snap + "/planted.txt", "x"); const d = S.workTreeContentSha256(snap);
    process.stdout.write(JSON.stringify({ stable: typeof a === "string" && a === b, edit: a !== c, untracked: a !== d }));
  ' "$TREE" "$RB_SNAP" 2>&1)"
  assert_json "RH5 the work-tree content hash: touch keeps it, a same-size edit changes it, an untracked file changes it" "$got" "j.stable + '/' + j.edit + '/' + j.untracked" "true/true/true"
}

{
  rb_arm; rb_snap
  assert_rc "RH6 setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  printf '%s\n' "0000000000000000000000000000000000000000" > "$RB_SNAP/.git/shallow"
  rb_run review
  rb_expect "RH6 a changed .git/shallow" snapshot_changed_after_scan git_meta_mismatch
  rb_arm; rb_snap
  mkdir -p "$RB_SNAP/.git/refs/heads"; printf '%s\n' "$PHASE_HEAD" > "$RB_SNAP/.git/refs/heads/planted"
  rb_run review
  rb_expect "RH6 a planted ref under .git/refs" snapshot_changed_after_scan git_meta_mismatch
}

# RI (security re-check 2026-10-12, SEC-A / SEC-B)
#   RI1  an empty or relative PATH entry (":/usr/bin:/bin", ".:/usr/bin:/bin") with an executable `git` in the cwd:
#        the runner env PATH has no empty or relative entry and starts with the real git's directory; gitBin() and
#        resolveTool('git') resolve to the real git; the fake git's marker never appears (spawned with that env).
#   RI2  .git/HEAD moved to another commit after the binding (the metadata hash does not cover HEAD): changedAfterScan refuses
#        with snapshot_changed_after_scan / record_mismatch.
{
  rb_arm; rb_snap
  assert_rc "RI setup: snapshot exits 0" 0 "$RB_SRC" "$RB_SERR"
  realgit="$(node -e 'process.stdout.write(require("fs").realpathSync(require("child_process").execSync("command -v git",{encoding:"utf8"}).trim()))')"
  nodebin="$(command -v node)"
  for badpath in ":/usr/bin:/bin" ".:/usr/bin:/bin" "/usr/bin::/bin"; do
    fakecwd="$TMP20/fakegit.$RANDOM"; mkdir -p "$fakecwd"; marker="$fakecwd/marker"
    printf '#!/bin/sh\ntouch "%s"\nexit 0\n' "$marker" > "$fakecwd/git"; chmod 755 "$fakecwd/git"
    got="$(cd "$fakecwd" && PATH="$badpath" "$nodebin" -e '
      const R = require(process.argv[1] + "/_shared/lib/xprov-run.cjs");
      const C = require(process.argv[1] + "/_shared/lib/xprov-common.cjs");
      const P = require(process.argv[1] + "/_shared/lib/xprov-preflight.cjs");
      const env = R.buildEnv(null, process.argv[3], process.argv[2]);
      require("child_process").spawnSync("git", ["--version"], { cwd: process.cwd(), env, encoding: "utf8" });
      const dirs = env.PATH.split(":");
      process.stdout.write(JSON.stringify({ clean: dirs.every((d) => d !== "" && d[0] === "/"), first: dirs[0], bin: C.gitBin(), tool: P.resolveTool("git", process.env) }));
    ' "$TREE" "$RB_SNAP" "$TMP20" 2>&1)"
    assert_json "RI1 PATH='$badpath': runner PATH has no empty or relative entry" "$got" "j.clean" "true"
    assert_json "RI1 PATH='$badpath': runner PATH starts with the real git's directory" "$got" "j.first" "$(dirname "$realgit")"
    assert_json "RI1 PATH='$badpath': gitBin() and resolveTool('git') are the real git" "$got" "j.bin === '$realgit' && j.tool === '$realgit'" "true"
    assert_eq "RI1 PATH='$badpath': the fake git in the cwd never ran" "$([[ -e $marker ]] && echo RAN || echo none)" "none"
  done
  head="$(git_in "$RB_SNAP" rev-parse HEAD)"; tree="$(git_in "$RB_SNAP" rev-parse 'HEAD^{tree}')"
  other="$(GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t git_in "$RB_SNAP" commit-tree "$tree" -p "$head" -m other)"
  scanjson="$(node -e 'const {readScanRecord}=require(process.argv[1]+"/_shared/lib/xprov-scan-records.cjs"); process.stdout.write(JSON.stringify(readScanRecord(require("path").basename(process.argv[2])).value))' "$TREE" "$RB_SNAP")"
  printf '%s\n' "$other" > "$RB_SNAP/.git/HEAD"
  got="$(node -e '
    const R = require(process.argv[1] + "/_shared/lib/xprov-run.cjs");
    const r = R.changedAfterScan({ snapshot: process.argv[2], scan: JSON.parse(process.argv[3]), mode: "review" });
    process.stdout.write(JSON.stringify(r));
  ' "$TREE" "$RB_SNAP" "$scanjson" 2>&1)"
  assert_json "RI2 a HEAD moved after the binding" "$got" "j && [j.reason, j.detail].join('/')" "snapshot_changed_after_scan/record_mismatch"
}

export HOME="$SAVED_HOME_20"
a1_fx_rm_tree "$TMP20"

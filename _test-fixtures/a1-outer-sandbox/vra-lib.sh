#!/usr/bin/env bash
# Shared helpers of the cases that start the REAL runner through the REAL hull (cases-activation.sh, cases-integrity.sh): vra_run, vra_js, vra_left and the
# mutant runner vra_mutant. Sourced after real-hull.sh and harness.sh (uses RH_PATH, RH_MODE, CASE, WORK, mk_workdir, ok, bad, REPO_ROOT).

VRA_TOOLS="${RH_SHARED:-$REPO_ROOT/_shared}/a1-tools.cjs"   # RH_SHARED: the copy with the stand-in on the hull PATH (bwrap mode only, see real-hull.sh)

# vra_run [verify run args...]: the real runner in a cleared environment; JSON in $CASE/out, status in RC
# The lock dir sits inside TMPDIR ($CASE/tmp/vlock): its sibling lock tree then has a parent at the tmp root, which the production rm guard (spec 046 FR-002) accepts; $CASE (an ancestor of the fake HOME) it protects.
vra_run() {
  env -i PATH="$RH_PATH" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 \
    TMPDIR="$CASE/tmp" A1_OUTER_BASE="$CASE/base" A1_VERIFY_LOCK_DIR="$CASE/tmp/vlock" A1_VERIFY_LOCK_WAIT_MS=20000 ${VRA_ENV[@]+"${VRA_ENV[@]}"} \
    node "${VRA_TOOLS_USED:-$VRA_TOOLS}" verify run --project "$CASE/wt" --phase fx "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
vra_js() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(eval(process.argv[2]))' "$CASE/out" "$1" 2>/dev/null; }
vra_left() { echo "$(find "$VRA_PFX" -maxdepth 1 -name 'a1-outer-*' | wc -l | tr -d ' ')/$(ls -A "$CASE/base" | wc -l | tr -d ' ')"; }

# mutant arms: the runner with one change; the real hull is the same
vra_mutant() { # vra_mutant <name> <fn> <label> <file under _shared/lib> <anchor> <replacement>
  local name=$1 fn=$2 want=$3 file=$4 anchor=$5 repl=$6 mdir out
  [[ "$RH_MODE" = none ]] && return 0
  mk_workdir mdir "vra-mutant"; cp -R "${RH_SHARED:-$REPO_ROOT/_shared}" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$anchor" "$repl" 2>&1)" || { bad "VRA mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( VRA_TOOLS_USED="$mdir/_shared/a1-tools.cjs"; "$fn" 2>&1 )"
  case "$out" in *"FAIL  $want"*) ok "VRA mutant $name: $want goes red" ;; *) bad "VRA mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -4)" ;; esac
}

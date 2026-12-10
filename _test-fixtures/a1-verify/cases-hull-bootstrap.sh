# Sourced by run-tests.sh after cases-hull-run.sh (spec 043 Wave 6, FR-019): which hull a run may use when the PR itself touches the hull.
# Rule: a PR that adds outer_sandbox (bootstrap) or changes _shared/bin/outer-sandbox*.sh while the BASE requires the hull is checked only by a
# hull taken from the BASE commit's export or a known-good copy named with --known-good-hull, never from the PR tree and never from a path inside
# the project; the head side runs only inside that hull with the network off. Hulls here are RECORDING STUBS: "HULL <tag>" lines in $HR_LOG tell
# which one ran (the runner's own stub from hr_tools logs "ARGV ..." instead). Uses hr_tools/hr_calls (cases-hull-run.sh), or_proj/or_ran/or_cfg/or_head
# (cases-outer-sandbox.sh), wdisp (wrapper-lib.sh), the suite helpers and WORK.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   hull-file change not detected                -> HB1, HB2 (the runner's own hull is used)   path inside the project accepted -> HB3
#   group/world-writable hull file accepted      -> HB3d                                       bootstrap without a hull runs bare -> HB6
#   trusted network "on" accepted                -> HB7                                        base export not used (PR tree hull) -> HB1
#   --known-good-hull ignored without a word       -> HB8

# hb_stub <file> <tag>: a recording stub hull
hb_stub() {
  mkdir -p "$(dirname "$1")" || exit 2
  printf '%s\n' '#!/usr/bin/env bash' "echo \"HULL $2\" >> \"\${HR_LOG:?}\"" 'dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift' 'cd "$dir" && exec "$@"' > "$1"
  chmod 755 "$1"
}
# hb_kg <tag>: a known-good hull copy outside the project, in its own private directory; prints the path
hb_kg() { local d="$WORK/kg-$1"; mkdir -p "$d" && chmod 700 "$d" || exit 2; hb_stub "$d/outer-sandbox.sh" "$1"; printf '%s' "$d/outer-sandbox.sh"; }
# hb_proj <label> <outer_sandbox json> <base hull tag|none>: base on main with config and optionally a hull file; then the runner copy (hr_tools)
hb_proj() {
  newproj "$1"; stub ok 'echo ran >> "${A1_FX_CLOG:?}"; exit 0'
  export A1_FX_CLOG="$WORK/clog-$1"; : > "$A1_FX_CLOG"
  cfg "$(or_cfg "$2")"
  [[ "$3" = none ]] || hb_stub "$P/_shared/bin/outer-sandbox.sh" "$3"
  seal; OR_BASE="$(git -C "$P" rev-parse main)"; hr_tools
}
# hb_pr_hull: the PR rewrites the hull file (the code under review)
hb_pr_hull() { hb_stub "$P/_shared/bin/outer-sandbox.sh" PR; g "$P" add -A; g "$P" commit -q -m "pr: change the hull"; }
hb_n() { grep -c "^HULL $1\$" "$HR_LOG"; }   # lines of one tag

hb_base_export() {
  hb_proj hb1 '{"required":true}' BASE; hb_pr_hull
  vrun "$P" --base main
  check_rc "HB1 base requires the hull and the PR changes the hull file: the run passes" 0
  [[ "$(hb_n BASE)" -ge 2 && "$(hb_n PR)" -eq 0 && "$(hr_calls)" -eq 0 ]] && ok "HB1b both sides ran through the hull exported from the BASE commit; the PR tree hull and the runner's own hull never ran" \
    || bad "HB1b hull log: $(tr '\n' ' ' < "$HR_LOG")"
  hb_proj hb1c '{"required":true}' BASE   # no PR change: the runner's own hull, as before (HR1)
  vrun "$P" --base main
  [[ "$(hr_calls)" -ge 1 && "$(hb_n BASE)" -eq 0 ]] && ok "HB1c a PR that does not touch the hull uses the runner's own hull (no base export)" || bad "HB1c hull log: $(tr '\n' ' ' < "$HR_LOG")"
}
hb_base_export

hb_known_good() {
  hb_proj hb2 '{"required":true}' BASE; hb_pr_hull
  local kg; kg="$(hb_kg KG)"
  vrun "$P" --base main --known-good-hull "$kg"
  check_rc "HB2 a named known-good hull: the run passes" 0
  [[ "$(hb_n KG)" -ge 2 && "$(hb_n BASE)" -eq 0 && "$(hb_n PR)" -eq 0 ]] && ok "HB2b both sides ran through the known-good copy (not the base export, not the PR hull)" || bad "HB2b hull log: $(tr '\n' ' ' < "$HR_LOG")"
}
hb_known_good

hb_refused() { # hb_refused <label> <want word in the message> <flag value>: the named hull is refused, exit 2, nothing runs
  local label=$1 word=$2 value=$3
  hb_proj hb3 '{"required":true}' BASE; hb_pr_hull
  hb_stub "$P/tools/pr-hull.sh" PRTREE
  case "$value" in
    @inside)   value="$P/tools/pr-hull.sh";;
    @link)     mkdir -p "$WORK/kg-link" && chmod 700 "$WORK/kg-link" && ln -sf "$P/tools/pr-hull.sh" "$WORK/kg-link/outer-sandbox.sh"; value="$WORK/kg-link/outer-sandbox.sh";;
    @gw)       value="$(hb_kg GW)"; chmod 775 "$value";;
    @gdir)     value="$(hb_kg GD)"; chmod 770 "$(dirname "$value")";;
    @noexec)   value="$(hb_kg NX)"; chmod 644 "$value";;
    @missing)  value="$WORK/kg-none/outer-sandbox.sh";;
  esac
  vrun "$P" --base main --known-good-hull "$value"
  check "$label: refused, exit 2 outer_sandbox_unavailable naming the problem" 2 'j.error+"/"+/'"$word"'/i.test(j.message)' "outer_sandbox_unavailable/true"
  or_ran && bad "${label}b the command ran" || ok "${label}b nothing ran"
  [[ "$(hb_n PRTREE)" -eq 0 && "$(hb_n PR)" -eq 0 && "$(hr_calls)" -eq 0 ]] && ok "${label}c no hull was started" || bad "${label}c hull log: $(tr '\n' ' ' < "$HR_LOG")"
}
hb_refused_all() {
  hb_refused "HB3 a hull file inside the project tree (the PR tree)" "inside the project" @inside
  hb_refused "HB3a a symlink that leads into the project tree" "inside the project" @link
  hb_refused "HB3b a relative path" "absolute" "kg/outer-sandbox.sh"
  hb_refused "HB3c a missing file" "not exist" @missing
  hb_refused "HB3d a group-writable file" "writable" @gw
  hb_refused "HB3e a file in a group-writable directory" "writable" @gdir
  hb_refused "HB3f a file that is not executable" "executable" @noexec
}
hb_refused_all

hb_no_base_hull() {
  hb_proj hb4 '{"required":true}' none; hb_pr_hull
  vrun "$P" --base main
  check "HB4 the base requires the hull but has none and the PR adds one: exit 2 outer_sandbox_unavailable, names --known-good-hull" 2 'j.error+"/"+/known-good-hull/.test(j.message)' "outer_sandbox_unavailable/true"
  or_ran && bad "HB4b the command ran" || ok "HB4b nothing ran"
}
hb_no_base_hull

hb_not_required() {
  hb_proj hb5 '{"required":false}' BASE; hb_pr_hull
  vrun "$P" --base main
  check_rc "HB5 the base does not require the hull: a hull change needs no special source, the run passes" 0
  [[ "$(hr_calls)" -eq 0 && "$(hb_n BASE)" -eq 0 && "$(hb_n PR)" -eq 0 ]] && or_ran && ok "HB5b no hull at all was used (the PR tree hull is never run by a required:false repo)" || bad "HB5b hull log: $(tr '\n' ' ' < "$HR_LOG")"
}
hb_not_required

hb_bootstrap() {
  hb_proj hb6 ''  none; or_head '{"required":false}'
  vrun "$P" --base main
  check "HB6 bootstrap (the head adds outer_sandbox) without a named hull: stops before the first spawn, outer_sandbox_bootstrap_hull named" 1 'j.reasons.includes("outer_sandbox_bootstrap_hull")+"/"+j.reasons.includes("outer_sandbox_bootstrap")' "true/true"
  or_ran && bad "HB6b a command ran bare" || ok "HB6b nothing ran"
  local fp kg; fp="$(js 'j.config_changed.fingerprint')"; kg="$(hb_kg KGB)"
  vrun "$P" --base main --known-good-hull "$kg"
  check "HB6c with a known-good hull but no disposition: the run happens, fails with outer_sandbox_bootstrap" 1 'j.reasons.includes("outer_sandbox_bootstrap")+"/"+j.reasons.includes("outer_sandbox_bootstrap_hull")' "true/false"
  [[ "$(hb_n KGB)" -ge 2 ]] && ok "HB6d the base side and the head side both ran inside the known-good hull (the base side is never run bare)" || bad "HB6d hull log: $(tr '\n' ' ' < "$HR_LOG")"
  wdisp "$fp"
  vrun "$P" --base main --known-good-hull "$kg"
  check "HB6e with the hull and an upheld config_change disposition: the bootstrap run passes" 0 'j.verdict+"/"+j.outer_sandbox.bootstrap' "pass/true"
  vrun "$P" --base main
  check "HB6f the disposition alone is not enough: without a named hull the run still stops" 1 'j.reasons.includes("outer_sandbox_bootstrap_hull")' "true"
}
hb_bootstrap

hb_network() {
  hb_proj hb7 '{"required":true,"network":"on"}' BASE; hb_pr_hull
  vrun "$P" --base main
  check "HB7 the trusted config says network on and the PR changes the hull: refused (the head side must run with the network off)" 2 'j.error+"/"+/network/.test(j.message)' "outer_sandbox_unavailable/true"
  or_ran && bad "HB7b the command ran" || ok "HB7b nothing ran"
}
hb_network

# HB8 (Reinhard minor): --known-good-hull names a hull the run will not use (no outer_sandbox record, or a record that neither requires the hull nor changes it): say so on stderr, never silently
hb_ignored() {
  hb_proj hb8 '' none
  local kg; kg="$(hb_kg KG)"
  vrun "$P" --base main --known-good-hull "$kg"
  check_rc "HB8 --known-good-hull without any outer_sandbox record: the run goes on (the flag has nothing to do)" 0
  [[ "$ERR" == *known-good-hull*ignored* ]] && ok "HB8b stderr says the flag is ignored" || bad "HB8b stderr: $ERR"
  [[ "$(hb_n KG)" -eq 0 ]] && ok "HB8c the named hull did not run" || bad "HB8c hull log: $(tr '\n' ' ' < "$HR_LOG")"
  hb_proj hb8d '{"required":false}' none
  vrun "$P" --base main --known-good-hull "$kg"
  [[ "$ERR" == *known-good-hull*ignored* ]] && ok "HB8d a record that does not require the hull: the note as well" || bad "HB8d stderr: $ERR"
}
hb_ignored

hb_mutant() { or_mutant "$@"; }
hb_mutant "hull-file change not detected" hb_base_export HB1 verify-wrapper.cjs "return out.length > 0;" "return false;"
hb_mutant "base export not used (PR tree or runner hull)" hb_base_export HB1 verify-wrapper.cjs "if (needsTrusted) return baseHullSource(c.project, c.baseSha, bootstrap);" "if (needsTrusted) return null;"
hb_mutant "path inside the project accepted" hb_refused_all "HB3 a hull file inside" verify-wrapper.cjs "throw bad('lies inside the project tree" "void ('lies inside the project tree"
hb_mutant "group/world-writable hull file accepted" hb_refused_all "HB3d" verify-wrapper.cjs "if ((st.mode & WRITABLE_BY_OTHERS) !== 0) throw bad('is writable" "if (false) throw bad('is writable"
hb_mutant "bootstrap without a hull runs bare" hb_bootstrap HB6 verify-run.cjs "const HULL_MISSING_REASON = 'outer_sandbox_bootstrap_hull';" "const HULL_MISSING_REASON = 'outer_sandbox_bootstrap_unused';"
hb_mutant "trusted network on accepted" hb_network HB7 verify-wrapper.cjs "if (needsTrusted && outer.network === 'on') throw" "if (false) throw"
hb_mutant "known-good flag ignored without a word" hb_ignored HB8 verify-wrapper.cjs "if (!outer) return noteIgnored(known);" "if (!outer) return null;"

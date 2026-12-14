# Sourced by run-tests.sh after cases-wrapper-export.sh (spec 043 Wave 4, FR-009, FR-011): the `outer_sandbox` object of the BASE
# .a1/verify.json as the RUNNER sees it: strict shape (bad_config, exit 2, nothing runs), the trusted source (the merge-base commit, never the
# worktree file), the record, a PR that changes it (verify_config_changed) and the bootstrap marking (outer_sandbox_bootstrap).
# The hull's own reading of the same key is in a1-outer-sandbox/cases-prefix.sh. Uses the suite helpers (newproj, stub, cfg, seal, g, vrun,
# check, check_rc, ok, bad, WORK, TOOLS, REPO_ROOT) and wrapper-lib.sh (wdisp, wcommit_head). Not named run*.sh on purpose.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   bootstrap marking removed                   -> OR4, OR5       unknown key accepted                 -> OR2 (unknown)
#   prefix canonical check removed              -> OR2 (dotdot)   head shape not checked               -> OR10
#   trusted config read from the worktree file  -> OR6            record built from the head config    -> OR3
#   repo declaration: required true in a copy  -> DC1, DC4      one extra byte in another key       -> DC2      changed command in `commands` -> DC3
. "$REPO_ROOT/_test-fixtures/a1-verify/wrapper-lib.sh"

# or_cfg [outer_sandbox json]: a verify.json text with one command and the object when given
or_cfg() {
  if [[ -n "${1:-}" ]]; then printf '{"commands":[{"id":"unit","argv":["./bin/ok"]}],"outer_sandbox":%s}' "$1"
  else printf '{"commands":[{"id":"unit","argv":["./bin/ok"]}]}'; fi
}
# or_proj <label> [outer_sandbox json]: project on main (config committed), command ok logs into $A1_FX_CLOG, then branch feat
or_proj() {
  newproj "$1"; stub ok 'echo ran >> "${A1_FX_CLOG:?}"; exit 0'
  export A1_FX_CLOG="$WORK/clog-$1"; : > "$A1_FX_CLOG"
  cfg "$(or_cfg "${2:-}")"; seal
  OR_BASE="$(git -C "$P" rev-parse main)"
}
# or_head [outer_sandbox json]: commit a new config on the branch
or_head() { cfg "$(or_cfg "${1:-}")"; g "$P" add -A; g "$P" commit -q -m "head config"; }
or_ran() { [[ -s "$A1_FX_CLOG" ]]; }
# or_stub_hull: TOOLS names a copy of the _shared tree whose hull is a pass-through stub (cd <dir>, run what follows `--`); the caller restores TOOLS from OR_TOOLS_SAVE
or_stub_hull() {
  local d; mk_workdir d "or-stub-hull"; cp -r "$(dirname "$TOOLS")" "$d/_shared" || exit 2
  OR_TOOLS_SAVE="$TOOLS"
  printf '%s\n' '#!/usr/bin/env bash' 'dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift' 'cd "$dir" && exec "$@"' > "$d/_shared/bin/outer-sandbox.sh" || exit 2
  chmod +x "$d/_shared/bin/outer-sandbox.sh"; TOOLS="$d/_shared/a1-tools.cjs"
}

OR_GOOD='{"required":false,"tmp_prefixes":["/var/tmp/x"],"network":"off"}'
or_valid() {
  or_proj or1 "$OR_GOOD"; wcommit_head
  vrun "$P" --base main
  check "OR1 a valid outer_sandbox in the base: exit 0 and the record carries it with the base sha as config_ref" 0 'JSON.stringify(j.outer_sandbox)' "{\"required\":false,\"network\":\"off\",\"tmp_prefixes\":[\"/var/tmp/x\"],\"config_ref\":\"$OR_BASE\",\"bootstrap\":false}"
  or_proj or1b '{"required":true,"network":"on"}'; wcommit_head
  or_stub_hull   # the case asserts the config record only: a pass-through stub keeps it independent of the nested systemd-run that the real hull needs (spec 044, family A)
  vrun "$P" --base main
  TOOLS="$OR_TOOLS_SAVE"
  check "OR1b required and network come through; absent tmp_prefixes is an empty list" 0 'j.outer_sandbox.required+"/"+j.outer_sandbox.network+"/"+j.outer_sandbox.tmp_prefixes.length' "true/on/0"
  or_proj or1c ''; wcommit_head
  vrun "$P" --base main
  check "OR1c no outer_sandbox anywhere: no outer_sandbox key in the record, nothing else changes (pass)" 0 'j.verdict+"/"+(j.outer_sandbox===undefined)' "pass/true"
}
or_valid

# ---------- DC: the repo's own declaration (spec 044 FR-001) ----------
# .a1/verify.json carries `outer_sandbox` = {required:false, network:"off", tmp_prefixes:[]} and nothing else changed: with the declaration's line removed the file is the base file byte for
# byte (sha256 pinned), the `commands` hash is the base hash, and the declaration plans no hull (hullSpec of the repo's own record is null). DC_FILE names another file (the mutant arms).
DC_BYTES=ac07150464c23e7d76a29b5dbdf0b136ec6650d4f8469b24cf172930e3bceaa9
DC_CMDS=1d92dab79bb0011c0a0304a6bed49763a1c242966d863909258da56b440cef8a
dc_runs() {
  local f="${DC_FILE:-$REPO_ROOT/.a1/verify.json}" got
  got="$(node -e '
    const fs = require("fs"); const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    console.log(JSON.stringify(j.outer_sandbox === undefined ? null : j.outer_sandbox));' "$f")"
  [[ "$got" = '{"required":false,"network":"off","tmp_prefixes":[]}' ]] && ok "DC1 .a1/verify.json declares outer_sandbox {required:false, network:off, tmp_prefixes:[]}" || bad "DC1 outer_sandbox in $f: $got"
  got="$(grep -v '^[[:space:]]*"outer_sandbox":' "$f" | node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").readFileSync(0)).digest("hex"))')"
  [[ "$got" = "$DC_BYTES" ]] && ok "DC2 with the declaration's line removed the file is byte-identical to the base file" || bad "DC2 sha256 without the declaration: $got" "the repo .a1/verify.json changed outside the declaration; if that is intended, update DC_BYTES here to the new hash AND get a config_change disposition for .a1/verify.json written by a second reviewer (never the author)"
  # The hash covers the commands that existed when the pin was made; the production deletion lint entries (spec 046) are not part of it.
  got="$(node -e 'console.log(require("crypto").createHash("sha256").update(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).commands.filter((c) => !/lint-prod-rm|prod-rm-counter-test/.test(c.id)))).digest("hex"))' "$f")"
  [[ "$got" = "$DC_CMDS" ]] && ok "DC3 the three existing commands are unchanged (sha256 of their JSON)" || bad "DC3 commands hash: $got"
  got="$(node -e '
    const W = require(process.argv[1]); const j = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
    const rec = j.outer_sandbox === undefined ? null : { ...j.outer_sandbox, config_ref: "0".repeat(40) };
    console.log(W.hullSpec(rec, "/x", null) === null ? "no-hull" : "hull");' "$REPO_ROOT/_shared/lib/verify-wrapper.cjs" "$f")"
  [[ "$got" = no-hull ]] && ok "DC4 the declaration plans no hull for the existing commands (required:false does not force one)" || bad "DC4 hull plan: $got"
}
dc_runs

dc_mutant() { # dc_mutant <name> <label that must go red> <JS expression over t (the file text) giving the changed text>: a copy of the repo file with one change
  local name=$1 want=$2 edit=$3 f out
  mk_workdir f "dc-mutant"; f="$f/verify.json"
  node -e 'const fs = require("fs"); const t = fs.readFileSync(process.argv[1], "utf8"); const out = eval(process.argv[2]);
    if (out === t) { console.error("the edit changed nothing"); process.exit(3); } fs.writeFileSync(process.argv[3], out);' "$REPO_ROOT/.a1/verify.json" "$edit" "$f" || { bad "DC mutant $name: the edit did not apply"; return 0; }
  out="$(DC_FILE="$f" dc_runs 2>&1)"
  case "$out" in *"FAIL  $want"*) ok "DC mutant $name: $want goes red" ;; *) bad "DC mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -4)" ;; esac
}
dc_mutant "required true" DC1 't.replace("\"required\": false", "\"required\": true")'
dc_mutant "required true (a hull would be planned)" DC4 't.replace("\"required\": false", "\"required\": true")'
dc_mutant "one byte changed in another key" DC2 't.replace("\"timeout_ms\": 529500", "\"timeout_ms\": 529501")'
dc_mutant "a command changed" DC3 't.replace("\"reporter\": \"none\"", "\"reporter\": \"junit\"")'

or_shape() { # or_shape <label> <outer_sandbox json> <expected word in the message>
  or_proj or2 "$2"; wcommit_head
  vrun "$P" --base main
  check "$1 (--base): exit 2 bad_config naming outer_sandbox, nothing ran" 2 'j.error+"/"+/outer_sandbox/.test(j.message)+"/"+/'"$3"'/i.test(j.message)' "bad_config/true/true"
  or_ran && bad "$1b a command ran" || ok "$1b nothing ran"
  vrun "$P"
  check "$1c (no --base, worktree file): exit 2 bad_config" 2 'j.error' "bad_config"
}
or_shapes() {
  or_shape "OR2 (object)"   '[]' 'object'
  or_shape "OR2 (required)" '{"required":"yes"}' 'required'
  or_shape "OR2 (network)"  '{"network":"maybe"}' 'network'
  or_shape "OR2 (prefixes type)" '{"tmp_prefixes":"/x"}' 'tmp_prefixes'
  or_shape "OR2 (relative)" '{"tmp_prefixes":["rel/x"]}' 'tmp_prefixes'
  or_shape "OR2 (dotdot)"   '{"tmp_prefixes":["/a/../b"]}' 'tmp_prefixes'
  or_shape "OR2 (dot)"      '{"tmp_prefixes":["/a/./b"]}' 'tmp_prefixes'
  or_shape "OR2 (double slash)" '{"tmp_prefixes":["/a//b"]}' 'tmp_prefixes'
  or_shape "OR2 (trailing slash)" '{"tmp_prefixes":["/a/b/"]}' 'tmp_prefixes'
  or_shape "OR2 (root)"     '{"tmp_prefixes":["/"]}' 'tmp_prefixes'
  or_shape "OR2 (empty string)" '{"tmp_prefixes":[""]}' 'tmp_prefixes'
  or_shape "OR2 (not a string)" '{"tmp_prefixes":[7]}' 'tmp_prefixes'
  or_shape "OR2 (too many)" '{"tmp_prefixes":["/a/1","/a/2","/a/3","/a/4","/a/5","/a/6","/a/7","/a/8","/a/9"]}' 'tmp_prefixes'
  or_shape "OR2 (unknown)"  '{"tmp_prefix":["/x"]}' 'unknown key'
}
or_shapes

# a PR that changes outer_sandbox: what runs and what the record shows is the base's; the change is reported
or_changed() {
  or_proj or3 "$OR_GOOD"
  or_head '{"required":true,"tmp_prefixes":["/var/tmp/y"],"network":"on"}'
  vrun "$P" --base main
  check "OR3 a PR that changes outer_sandbox: exit 1 verify_config_changed naming outer_sandbox; the record shows the BASE values" 1 'j.reason+"/"+j.config_changed.fields.join()+"/"+j.outer_sandbox.tmp_prefixes.join()+"/"+j.outer_sandbox.required+"/"+j.outer_sandbox.network+"/"+j.outer_sandbox.bootstrap' "verify_config_changed/outer_sandbox//var/tmp/x/false/off/false"
}
or_changed

# bootstrap: the base declares no outer_sandbox, the head adds one
or_bootstrap() {
  or_proj or4 ''
  or_head "$OR_GOOD"
  vrun "$P" --base main
  check "OR4 the head adds outer_sandbox, the base has none: fails, outer_sandbox_bootstrap and verify_config_changed named, record marked" 1 'j.reasons.includes("outer_sandbox_bootstrap")+"/"+j.reasons.includes("verify_config_changed")+"/"+j.outer_sandbox.bootstrap+"/"+j.outer_sandbox.config_ref+"/"+j.outer_sandbox.tmp_prefixes.length' "true/true/true/$OR_BASE/0"
  local fp; fp="$(js 'j.config_changed.fingerprint')"
  wdisp "$fp"
  # spec 043 FR-019: a bootstrap run needs a hull from outside the PR tree: a known-good stub (it only runs the command; FR-019 itself is in cases-hull-bootstrap.sh)
  local kgd="$WORK/or-kg"; mkdir -p "$kgd" && chmod 700 "$kgd" && printf '%s\n' '#!/usr/bin/env bash' 'dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift' 'cd "$dir" && exec "$@"' > "$kgd/outer-sandbox.sh" && chmod 755 "$kgd/outer-sandbox.sh" || exit 2
  vrun "$P" --base main --known-good-hull "$kgd/outer-sandbox.sh"
  check "OR4b with a committed, upheld config_change disposition and a known-good hull the bootstrap run passes; it stays marked" 0 'j.verdict+"/"+j.outer_sandbox.bootstrap+"/"+j.reasons.includes("outer_sandbox_bootstrap")' "pass/true/false"
  newproj or5; stub ok 'echo ran >> "${A1_FX_CLOG:?}"; exit 0'; export A1_FX_CLOG="$WORK/clog-or5"; : > "$A1_FX_CLOG"
  seal; OR_BASE="$(git -C "$P" rev-parse main)"; or_head "$OR_GOOD"
  vrun "$P" --base main
  check "OR5 the base has no .a1/verify.json at all and the head adds one with outer_sandbox: marked outer_sandbox_bootstrap" 1 'j.reasons.includes("outer_sandbox_bootstrap")+"/"+j.reasons.includes("verify_config_first")+"/"+j.outer_sandbox.bootstrap' "true/true/true"
  or_proj or5b ''; or_head '{"required":"yes"}'
  vrun "$P" --base main
  check "OR10 a head that adds a malformed outer_sandbox is bad_config as well (exit 2), nothing ran" 2 'j.error' "bad_config"
  or_ran && bad "OR10b a command ran" || ok "OR10b nothing ran"
}
or_bootstrap

# without --base the trusted source is the merge-base with the default branch, never the worktree file
or_source() {
  or_proj or6 "$OR_GOOD"
  cfg "$(or_cfg '{"tmp_prefixes":["/var/tmp/other"],"network":"on"}')"
  vrun "$P"
  check "OR6 no --base, the worktree file edited: the record shows the COMMITTED merge-base values, not the worktree file" 0 'j.outer_sandbox.tmp_prefixes.join()+"/"+j.outer_sandbox.network+"/"+j.outer_sandbox.config_ref' "/var/tmp/x/off/$OR_BASE"
  or_proj or7 "$OR_GOOD"; git -C "$P" branch -m main trunk
  vrun "$P"
  check "OR7 no default branch to take a merge-base with: no outer_sandbox in the record (defaults), the run itself works" 0 'j.verdict+"/"+(j.outer_sandbox===undefined)' "pass/true"
}
or_source

# ---------- mutant arms ----------
or_mutant() { # or_mutant <name> <case fn> <label prefix> <lib file> <anchor> <replacement> [...]: a copy of _shared with the change; TOOLS points there
  local name=$1 fn=$2 want=$3 mdir out; shift 3
  mk_workdir mdir "or-mutant"
  cp -r "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [dir, ...t] = process.argv.slice(1);
    for (let i = 0; i < t.length; i += 3) {
      const f = dir + "/" + t[i]; const s = fs.readFileSync(f, "utf8"); const n = s.split(t[i + 1]).length - 1;
      if (n !== 1) { console.error(t[i] + ": anchor found " + n + " times (want exactly 1): " + t[i + 1]); process.exit(3); }
      fs.writeFileSync(f, s.replace(t[i + 1], () => t[i + 2]));
    }' "$mdir/_shared/lib" "$@" 2>&1)" || { bad "OR mutant $name: the anchor was not applied: $out"; return 0; }
  out="$( TOOLS="$mdir/_shared/a1-tools.cjs"; "$fn" 2>&1 )"
  case "$out" in
    *"FAIL  $want"*) ok "OR mutant $name: $want goes red" ;;
    *) bad "OR mutant $name: $want did not go red: $(printf '%s\n' "$out" | head -4)" ;;
  esac
}
or_mutant "bootstrap marking removed" or_bootstrap OR4 verify-base.cjs 'bootstrap: b === null && h !== null' 'bootstrap: false'
or_mutant "bootstrap reason removed" or_bootstrap OR4 verify-run.cjs "'outer_sandbox_bootstrap'" "'outer_sandbox_bootstrap_off'"
or_mutant "unknown key accepted" or_shapes OR2 verify-base.cjs '!OUTER_KEYS.includes(k)' 'false'
or_mutant "prefix canonical check removed" or_shapes OR2 verify-base.cjs 'path.posix.normalize(p) === p' 'true'
or_mutant "head shape not checked" or_bootstrap OR10 verify-base.cjs "checkOuterSandbox(headCfg, 'head')" 'null'
or_mutant "record built from the worktree/head config" or_changed OR3 verify-base.cjs 'required: b ? b.required : false' 'required: h ? h.required : false'
or_mutant "trusted config read from the worktree file" or_source OR6 verify-run.cjs "cfgGuard ? cfgGuard.base : configAt(project, baseSha, 'base')" "cfgGuard ? cfgGuard.base : readJsonFile(path.join(project, '.a1', 'verify.json'), 'worktree')"

# parts/03-merge-guard.sh — spec 020 Wave 3: `pr merge-check` blocks changes to .a1/live-probes.yaml (FR-019).
# Sourced by run-tests.sh. Git-repo style of _test-fixtures/a1-pr-merge-check/run-tests.sh: a base commit on main, a head
# commit on a feature branch, gh as a bash stub through the A1_GH_BIN seam. No real PR, no network, no write outside $WORK.
# The probe files are hand-written inputs. mg_* names keep this part clear of the harness helpers.

MG_HOME="$WORK/mg-home"; mkdir -p "$MG_HOME" "$WORK/mg-bin"
cat > "$WORK/mg-bin/gh" <<'GHEOF'
#!/usr/bin/env bash
case "$1 $2" in
  "pr view")
    case "$*" in
      *headRefOid*) printf '{"headRefOid":"%s"}\n' "$(git rev-parse HEAD)"; exit 0 ;;
      *createdAt*) printf '{"body":"","createdAt":"2026-01-01T00:00:00Z"}\n'; exit 0 ;; # spec 057 Wave 7: a PR from before VERLAUF_REQUIRED_FROM
      *) printf '{"baseRefName":"main"}\n'; exit 0 ;;
    esac ;;
  "pr checks") printf '[{"name":"test","bucket":"pass","state":"SUCCESS"}]\n'; exit 0 ;;
  *) echo "unexpected gh args: $*" >&2; exit 9 ;;
esac
GHEOF
chmod +x "$WORK/mg-bin/gh"

mg_git() { local d="$1"; shift; git -C "$d" -c commit.gpgsign=false -c user.name=t -c user.email=t@t -c core.hooksPath=/dev/null "$@"; }
mg_js() { printf '%s' "$MG_OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }
mg_reasons() { mg_js "j.reasons.map(r=>r.reason).sort().join(',')"; }
mg_dis() { (cd "$MG_P" && HOME="$MG_HOME" node "$TOOLS" disposition "$@" >"$WORK/mg-dis.out" 2>"$WORK/mg-dis.err"); }
mg_check() {
  MG_OUT="$(cd "$MG_P" && HOME="$MG_HOME" A1_GH_BIN="$WORK/mg-bin/gh" NODE_OPTIONS="--require=$REPO_ROOT/_test-fixtures/a1-pr-merge-check/clock-pin.cjs" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w3 2>"$WORK/mg-err")"; MG_RC=$?
}
mg_yaml() { # <host-name> -> a valid probe file naming that host
  printf 'version: 1\nhosts:\n  - name: %s\n    class: staging\nprobes:\n  - id: root\n    kind: http\n    url: https://%s/ok\n    expect:\n      status: 200\n' "$1" "$1"
}
mg_base_yaml() { mg_yaml base.example.test > "$1/.a1/live-probes.yaml"; }
mg_base_fid() { printf '{"rules":{}}\n' > "$1/.a1/fidelity.json"; }
mg_base_both() { mg_base_yaml "$1"; mg_base_fid "$1"; }

# mg_pr <label> <base-hook> — main holds a tiny green suite (+ whatever the hook seeds); feat edits one source file.
mg_pr() {
  MG_P="$WORK/mg-$1"; : "${MG_P:?}"; a1_fx_rm_tree "$MG_P"; mkdir -p "$MG_P/src" "$MG_P/.a1"
  git -C "$MG_P" init -q -b main
  printf 'module.exports = 1;\n' > "$MG_P/src/app.js"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$MG_P/suite.sh"
  printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$MG_P/.a1/verify.json"
  ${2:-:} "$MG_P"
  mg_git "$MG_P" add -A; mg_git "$MG_P" commit -q -m base; mg_git "$MG_P" checkout -q -b feat
  printf 'module.exports = 2;\n' > "$MG_P/src/app.js"
  mg_git "$MG_P" add -A; mg_git "$MG_P" commit -q -m head
}
mg_commit() { mg_git "$MG_P" add -A; mg_git "$MG_P" commit -q -m "$1"; }

# --- control: PR without any probe file -> no probes_config_changed (proves the harness is green) -------------------
mg_pr g0 :; mg_check
expect "G0 no probe file anywhere: exit 0" "0" "$MG_RC"
expect "G0 no reasons (count 0)" "0" "$(mg_js 'j.reasons.length')"

# --- FR-019: add / change / delete / unchanged ------------------------------------------------------------------------
mg_pr g1 :; mg_yaml evil.example.test > "$MG_P/.a1/live-probes.yaml"; mg_commit "add probes"; mg_check
expect "G1 probe file added (new host): exit 1" "1" "$MG_RC"
expect "G1 exactly probes_config_changed (count 1)" "probes_config_changed" "$(mg_reasons)"
expect "G1 change=added, file named" "added|.a1/live-probes.yaml" "$(mg_js 'j.reasons[0].change+"|"+j.reasons[0].file')"
MG_FP1="$(mg_js 'j.reasons[0].fingerprint')"
expect "G1 fingerprint is a non-empty token" "1" "$([[ -n "$MG_FP1" && "$MG_FP1" != undefined ]] && echo 1 || echo 0)"
expect_has "G1 hint names the clearing path" "$(mg_js 'j.reasons[0].hint')" "disposition add --kind config_change --fingerprint $MG_FP1"

mg_pr g2 mg_base_yaml; mg_yaml evil.example.test > "$MG_P/.a1/live-probes.yaml"; mg_commit "change probes"; mg_check
expect "G2 probe file changed: exit 1 probes_config_changed (changed)" "1|probes_config_changed|changed" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"

mg_pr g3 mg_base_yaml; mg_git "$MG_P" rm -q .a1/live-probes.yaml; mg_git "$MG_P" commit -q -m "drop probes"; mg_check
expect "G3 probe file deleted: exit 1 probes_config_changed (removed)" "1|probes_config_changed|removed" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
expect "G3 deletion carries a fingerprint" "1" "$([[ -n "$(mg_js 'j.reasons[0].fingerprint')" ]] && echo 1 || echo 0)"

mg_pr g4 mg_base_yaml; mg_check
expect "G4 probe file unchanged base..head: exit 0, no reason (count 0)" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"

# --- clearing: upheld by a second reviewer; self-review and pending do not ------------------------------------------
mg_pr g5 :; mg_yaml evil.example.test > "$MG_P/.a1/live-probes.yaml"; mg_commit "add probes"; mg_check
MG_FP5="$(mg_js 'j.reasons[0].fingerprint')"
mg_dis add --kind config_change --fingerprint "$MG_FP5" --reason "fixture: probes reviewed" --by fx; mg_commit "probes-disp"
mg_check
expect "G5a pending (unreviewed) disposition clears nothing: exit 1 (+ disposition_unreviewed)" "1|disposition_unreviewed,probes_config_changed" "$MG_RC|$(mg_reasons)"
mg_dis review "$MG_FP5" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "probes-review"; mg_check
expect "G5b upheld by a second reviewer on the exact content: exit 0" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"

mg_pr g6 :; mg_yaml evil.example.test > "$MG_P/.a1/live-probes.yaml"; mg_commit "add probes"; mg_check
MG_FP6="$(mg_js 'j.reasons[0].fingerprint')"
mg_dis add --kind config_change --fingerprint "$MG_FP6" --reason "fixture: self" --by fx
mg_dis review "$MG_FP6" --verdict upheld --reason "fixture: self" --by fx; mg_commit "probes-self"; mg_check
expect "G6 self-review (author = reviewer) does not clear: exit 1 (probes_config_changed + disposition_self_reviewed)" "1|disposition_self_reviewed,probes_config_changed" "$MG_RC|$(mg_reasons)"

# re-change after upheld: the fingerprint covers the exact head content
mg_pr g7 :; mg_yaml evil.example.test > "$MG_P/.a1/live-probes.yaml"; mg_commit "add probes"; mg_check
MG_FP7="$(mg_js 'j.reasons[0].fingerprint')"
mg_dis add --kind config_change --fingerprint "$MG_FP7" --reason "fixture: reviewed" --by fx
mg_dis review "$MG_FP7" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "probes-upheld"
mg_yaml worse.example.test > "$MG_P/.a1/live-probes.yaml"; mg_commit "probes changed again"; mg_check
expect "G7 re-change after the review: old verdict no longer matches, exit 1 with a new fingerprint" "1|probes_config_changed|new" "$MG_RC|$(mg_reasons)|$([[ "$(mg_js 'j.reasons[0].fingerprint')" != "$MG_FP7" ]] && echo new || echo same)"

# deletion cleared the same way
mg_pr g8 mg_base_yaml; mg_git "$MG_P" rm -q .a1/live-probes.yaml; mg_git "$MG_P" commit -q -m "drop probes"; mg_check
expect "G8 precondition: the deletion blocks first" "1|probes_config_changed" "$MG_RC|$(mg_reasons)"
MG_FP8="$(mg_js 'j.reasons[0].fingerprint')"
mg_dis add --kind config_change --fingerprint "$MG_FP8" --reason "fixture: removal reviewed" --by fx
mg_dis review "$MG_FP8" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "probes-removal-upheld"; mg_check
expect "G8 deleted file cleared by an upheld disposition from another reviewer: exit 0" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"

# a disposition for another file's fingerprint (fidelity rule) must not clear the probe file
mg_pr g9 mg_base_both; mg_yaml evil.example.test > "$MG_P/.a1/live-probes.yaml"; printf '{"rules":{"skipped-test":"off"}}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "change both"; mg_check
expect "G9 both configs changed: both reasons, each with its own fingerprint (count 2, distinct)" "2|fidelity_config_changed,probes_config_changed|2" "$(mg_js 'j.reasons.length')|$(mg_reasons)|$(mg_js 'new Set(j.reasons.map(r=>r.fingerprint)).size')"
MG_FP9F="$(mg_js "j.reasons.find(r=>r.reason==='fidelity_config_changed').fingerprint")"
mg_dis add --kind config_change --fingerprint "$MG_FP9F" --reason "fixture: fidelity only" --by fx
mg_dis review "$MG_FP9F" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "fidelity-upheld"; mg_check
expect "G9b clearing the fidelity change leaves the probe change blocking: exit 1 probes_config_changed only" "1|probes_config_changed" "$MG_RC|$(mg_reasons)"

# --- regression: fidelity_config_changed output byte-identical to the pre-change code ------------------------------------
# Golden captured from the unmodified guard (main before spec 020) on exactly this content.
mg_pr g10 :; printf '{"rules":{"skipped-test":"off"}}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "add fidelity config"; mg_check
MG_GOLD='{"reason":"fidelity_config_changed","file":".a1/fidelity.json","change":"added","fingerprint":"@FP@","hint":"disposition add --kind config_change --fingerprint @FP@ --reason <why> --by <you>; a second reviewer runs disposition review @FP@ --verdict upheld --by <reviewer>; commit and push .a1/dispositions.json; run the merge check again"}'
MG_FPF="$(mg_js 'j.reasons[0].fingerprint')"
expect "G10 fidelity reason JSON is byte-identical to the pre-change output" "${MG_GOLD//@FP@/$MG_FPF}" "$(mg_js 'JSON.stringify(j.reasons[0])')"
expect "G10 only the fidelity reason (count 1)" "1|fidelity_config_changed" "$(mg_js 'j.reasons.length')|$(mg_reasons)"

# --- disposition store: rule probes-config belongs to kind config_change; unknown rules stay refused -------------------
mg_pr g11 :
mg_dis add --kind config_change --fingerprint "probes-config:.a1/live-probes.yaml:0123456789abcdef" --reason "fixture: rule accepted" --by fx
expect "G11 disposition add accepts rule probes-config for kind config_change (exit 0)" "0" "$?"
mg_dis add --kind config_change --fingerprint "bogus-config:.a1/live-probes.yaml:0123456789abcdef" --reason "fixture: unknown rule" --by fx
expect "G11 an unknown rule is still refused (exit 2)" "2" "$?"
expect_has "G11 refusal names the rule/kind mismatch" "$(cat "$WORK/mg-dis.err")" "does not belong to kind config_change"

# --- SEC-1/SEC-2 (review round): case variants and a symlinked .a1 must not slip past the exact-path guard ----------------
mg_pr g12 :; mg_yaml evil.example.test > "$MG_P/.a1/LIVE-PROBES.yaml"; mg_commit "add upper-case probes"; mg_check
expect "G12 case variant .a1/LIVE-PROBES.yaml added: exit 1 probes_config_changed" "1|probes_config_changed" "$MG_RC|$(mg_reasons)"
expect "G12 the reason names the variant path, change=added" ".a1/LIVE-PROBES.yaml|added" "$(mg_js 'j.reasons[0].file+"|"+j.reasons[0].change')"
MG_FP12="$(mg_js 'j.reasons[0].fingerprint')"
mg_dis add --kind config_change --fingerprint "$MG_FP12" --reason "fixture: variant reviewed" --by fx
mg_dis review "$MG_FP12" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "variant-upheld"; mg_check
expect "G12b the variant is cleared by an upheld disposition on its exact content: exit 0" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"
git -C "$MG_P" mv .a1/LIVE-PROBES.yaml .a1/Live-Probes.yaml 2>/dev/null || mg_git "$MG_P" mv .a1/LIVE-PROBES.yaml .a1/Live-Probes.yaml; mg_commit "rename variant"; mg_check
expect "G12c renaming the variant changes the fingerprint (path is part of it): blocks again" "1|probes_config_changed|new" "$MG_RC|$(mg_reasons)|$([[ "$(mg_js 'j.reasons[0].fingerprint')" != "$MG_FP12" ]] && echo new || echo same)"

mg_pr g13 :; printf '{"rules":{"skipped-test":"off"}}\n' > "$MG_P/.a1/Fidelity.JSON"; mg_commit "add upper-case fidelity"; mg_check
expect "G13 case variant .a1/Fidelity.JSON added: exit 1 fidelity_config_changed" "1|fidelity_config_changed" "$MG_RC|$(mg_reasons)"

# directory-name variant, FS independent: the blob goes into the index and the commit by plumbing
mg_pr g14 :
MG_BL="$(mg_yaml evil.example.test | mg_git "$MG_P" hash-object -w --stdin)"
mg_git "$MG_P" update-index --add --cacheinfo "100644,$MG_BL,.A1/live-probes.yaml"; mg_git "$MG_P" commit -q -m "add .A1 dir variant"; mg_check
expect_has "G14 .A1/live-probes.yaml (directory-name variant) blocks as probes_config_changed" "$(mg_reasons)" "probes_config_changed"
MG_BL="$(printf '{"rules":{}}\n' | mg_git "$MG_P" hash-object -w --stdin)"
mg_git "$MG_P" update-index --add --cacheinfo "100644,$MG_BL,.A1/FIDELITY.json"; mg_git "$MG_P" commit -q -m "add .A1 fidelity variant"; mg_check
expect_has "G14b .A1/FIDELITY.json (directory-name variant) blocks as fidelity_config_changed" "$(mg_reasons)" "fidelity_config_changed"

# .a1 replaced by a symlink to a directory that holds the files (git show of the exact path returns nothing on both sides)
mg_pr g15 :
mv "$MG_P/.a1" "$MG_P/cfg"; ln -s cfg "$MG_P/.a1"; mg_yaml evil.example.test > "$MG_P/cfg/live-probes.yaml"; printf '{"rules":{"skipped-test":"off"}}\n' > "$MG_P/cfg/fidelity.json"; mg_commit "symlink .a1"; mg_check
# (verify.json is read as a regular file only, so the full merge-check stops with exit 2 and no report; the guard itself is called directly)
mg_guard() { # <js expr over r = the guard's reasons> against main
  (cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const r=G.configChangeChecks(process.cwd(),b,[]).reasons;console.log(eval(process.argv[2]))' "$SHARED/lib/pr-merge-guards.cjs" "$1")
}
MG_NAMES="r.map(x=>x.reason).sort().join(',')"
MG_CHANGE="r.find(x=>x.reason==='probes_config_changed').change"
expect "G15 .a1 became a symlink: the merge check fails closed (exit 2 bad_config)" "2|bad_config" "$MG_RC|$(mg_js 'j.error')"
expect "G15 .a1 became a symlink: both guards block" "fidelity_config_changed,probes_config_changed" "$(mg_guard "$MG_NAMES")"
expect "G15 change=symlink on the probes reason" "symlink" "$(mg_guard "$MG_CHANGE")"

# symlinked .a1 on BOTH sides (nothing differs base..head) still blocks, and a real .a1 on head with a symlink on base blocks too
mg_sym_base() { mv "$1/.a1" "$1/cfg"; ln -s cfg "$1/.a1"; }
# (the full merge-check fails closed with exit 2 here because the trusted verify.json is unreachable through the link; the guard itself is called directly)
mg_pr g16 mg_sym_base; mg_check
expect "G16 .a1 symlink on both sides: the merge check fails closed (exit 2)" "2" "$MG_RC"
MG_G16="$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log(G.configChangeChecks(process.cwd(),b,[]).reasons.map(r=>r.reason).sort().join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G16 guard alone: .a1 symlink on both sides, no config difference, still blocks both configs" "fidelity_config_changed,probes_config_changed" "$MG_G16"
mg_pr g17 mg_sym_base; rm "$MG_P/.a1"; mv "$MG_P/cfg" "$MG_P/.a1"; mg_commit "back to a real dir"; mg_check
expect "G17 symlink on the base side only: the merge check fails closed (exit 2 bad_config)" "2|bad_config" "$MG_RC|$(mg_js 'j.error')"
expect_has "G17 symlink on the base side only: the guard blocks" "$(mg_guard "$MG_NAMES")" "probes_config_changed"

mg_nonascii_base() { mkdir -p "$1/.a1"; printf 'x\n' > "$1/.a1/live-probe"$'\xc5\xbf'".yaml"; }
# --- SEC-8 / SEC-9 (review round 2) -------------------------------------------------------------------------------------------
# Unicode names are committed by plumbing so the cases do not depend on the filesystem. Rule: ANY non-ASCII name directly under a
# .a1 variant, or a non-ASCII top-level name that folds (NFKC + lower-case) to .a1, blocks both guarded entries (change=name_variant).
mg_plumb() { # <path> -> adds a blob at <path> to the index and commits (working tree untouched)
  local bl; bl="$(printf 'x\n' | mg_git "$MG_P" hash-object -w --stdin)"
  mg_git "$MG_P" update-index --add --cacheinfo "100644,$bl,$1"; mg_git "$MG_P" commit -q -m "plumb"
}
mg_pr g18 :; mg_plumb ".a1/live-probe"$'\xc5\xbf'".yaml"; mg_check
expect_has "G18 .a1/live-probe(U+017F).yaml blocks the probes entry" "$(mg_reasons)" "probes_config_changed"
expect_has "G18 ... and the fidelity entry" "$(mg_reasons)" "fidelity_config_changed"
expect "G18 change=name_variant" "name_variant" "$(mg_js "j.reasons.find(r=>r.reason==='probes_config_changed').change")"
mg_pr g19 :; mg_plumb ".a"$'\xef\xbc\x91'"/live-probes.yaml"; mg_check
expect_has "G19 top-level .a(fullwidth 1) folds to .a1 under NFKC: blocks" "$(mg_reasons)" "probes_config_changed"
mg_pr g20 :; mg_plumb ".a1/fidelit"$'\xc4\xb1'"-x.json"; mg_check
expect_has "G20 any non-ASCII name directly under .a1 blocks (dotless i)" "$(mg_reasons)" "fidelity_config_changed"
mg_pr g21 :; mg_plumb ".a1/phases/caf"$'\xc3\xa9'"/x.md"; mg_check
expect_lacks "G21 control: a non-ASCII name deeper than .a1's direct children does not block the configs" "$(mg_reasons)" "_config_changed"
# the same name present on the base side only blocks too
mg_pr g22 mg_nonascii_base; mg_check
expect_has "G22 name variant on the base side only: blocks" "$(mg_reasons)" "probes_config_changed"
# SEC-9: .a1 as a gitlink (mode 160000)
mg_pr g23 :
mg_git "$MG_P" rm -r -q --cached .a1
mg_git "$MG_P" update-index --add --cacheinfo "160000,$(mg_git "$MG_P" rev-parse HEAD),.a1"; mg_git "$MG_P" commit -q -m "a1 as submodule"; mg_check
expect "G23 .a1 became a submodule (160000): the merge check fails closed (exit 2 bad_config)" "2|bad_config" "$MG_RC|$(mg_js 'j.error')"
expect_has "G23 ... the probes guard blocks" "$(mg_guard "$MG_NAMES")" "probes_config_changed"
expect_has "G23 ... and the fidelity guard" "$(mg_guard "$MG_NAMES")" "fidelity_config_changed"
expect "G23 change=submodule" "submodule" "$(mg_guard "$MG_CHANGE")"

# --- SEC-10: a .gitattributes-only change alters what the loader reads after checkout; blobs alone do not show it --------------
# Rule: block when the effective content attributes (text, eol, crlf, working-tree-encoding, filter, ident) of a guarded file differ
# base..head and the file exists on a side. Attributes already identical on both sides do NOT block (only a change does).
mg_attr() { printf '%s\n' "$2" > "$MG_P/$1"; mg_commit "attrs $1"; mg_check; }
mg_gattr() { mg_attr .gitattributes "$1"; }
mg_pr g24 mg_base_both; mg_gattr '.a1/live-probes.yaml text eol=crlf'
expect "G24 eol=crlf added to live-probes.yaml (blob unchanged): exit 1 probes_config_changed" "1|probes_config_changed" "$MG_RC|$(mg_reasons)"
expect "G24 change=attributes, file named" "attributes|.a1/live-probes.yaml" "$(mg_js 'j.reasons[0].change+"|"+j.reasons[0].file')"
MG_FP24="$(mg_js 'j.reasons[0].fingerprint')"
# (a worktree with this attribute cannot be re-encoded by git add/status, so the commit goes in by plumbing and the guard is called directly)
mg_pr g25 mg_base_both
MG_BL="$(printf '.a1/live-probes.yaml working-tree-encoding=UTF-16LE\n' | mg_git "$MG_P" hash-object -w --stdin)"
mg_git "$MG_P" update-index --add --cacheinfo "100644,$MG_BL,.gitattributes"; mg_git "$MG_P" commit -q -m "add encoding attr"
MG_G25="$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const r=G.configChangeChecks(process.cwd(),b,[]).reasons;console.log(r.map(x=>x.reason+":"+x.change).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G25 working-tree-encoding=UTF-16LE added (blob unchanged): probes_config_changed, change=attributes (guard called directly)" "probes_config_changed:attributes" "$MG_G25"
mg_pr g26 mg_base_both; mg_gattr '*.yaml filter=evil'
expect "G26 filter=evil added via a glob: exit 1 probes_config_changed (attributes)" "1|probes_config_changed|attributes" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
mg_pr g26b mg_base_both; mg_attr .a1/.gitattributes 'fidelity.json ident'
expect "G26b ident on fidelity.json via .a1/.gitattributes: exit 1 fidelity_config_changed (attributes)" "1|fidelity_config_changed|attributes" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
mg_pr g27 mg_base_both; mg_gattr '*.md diff=word'
expect "G27 control: an attribute that does not touch the checked-out bytes (diff=) does not block" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"
mg_pr g27b :; mg_gattr '.a1/live-probes.yaml text eol=crlf'
expect "G27b control: attributes changed but no guarded file on either side does not block" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"
g28_base() { mg_base_both "$1"; printf '.a1/live-probes.yaml text eol=lf\n' > "$1/.gitattributes"; }
mg_pr g28 g28_base; mg_attr README unrelated
expect "G28 attribute already set identically on base and head, file unchanged: no block (only a change blocks)" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"
mg_pr g28b g28_base; mg_gattr '.a1/live-probes.yaml text eol=crlf'
expect "G28b attribute value changed (eol=lf -> eol=crlf): blocks" "1|probes_config_changed|attributes" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
mg_pr g28c g28_base; mg_git "$MG_P" rm -q .gitattributes; mg_git "$MG_P" commit -q -m "drop attrs"; mg_check
expect "G28c attribute removed (base had one): blocks" "1|probes_config_changed|attributes" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"

# clearing: the fingerprint binds to the attribute set
mg_dis add --kind config_change --fingerprint "$(mg_js 'j.reasons[0].fingerprint')" --reason "fixture: attrs reviewed" --by fx
MG_FP29="$(mg_js 'j.reasons[0].fingerprint')"
mg_dis review "$MG_FP29" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "attrs-upheld"; mg_check
expect "G29 attribute change upheld by a second reviewer: exit 0" "0|0" "$MG_RC|$(mg_js 'j.reasons.length')"
printf '.a1/live-probes.yaml ident\n' > "$MG_P/.gitattributes"; mg_commit "other attrs"; mg_check
expect "G29b a different attribute set after the verdict: the old verdict no longer matches, blocks" "1|probes_config_changed|new" "$MG_RC|$(mg_reasons)|$([[ "$(mg_js 'j.reasons[0].fingerprint')" != "$MG_FP29" ]] && echo new || echo same)"
expect "G29c the fingerprint differs from the eol=crlf case (attribute set is in it)" "new" "$([[ "$MG_FP24" != "$(mg_js 'j.reasons[0].fingerprint')" ]] && echo new || echo same)"

mg_guard() { # <tmpdir> -> comma-joined change values of the guard run (cwd = $MG_P, base = main)
  (cd "$MG_P" && TMPDIR="$1" node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log(G.configChangeChecks(process.cwd(),b,[]).reasons.map(r=>r.change).join(","))' "$SHARED/lib/pr-merge-guards.cjs")
}
# Attributes are resolved from a temporary index per side (works on git < 2.40, which has no check-attr --source): the worktree and the
# real index play no part, and the temporary index is removed again.
mg_pr g30 mg_base_both; printf '.a1/live-probes.yaml text eol=crlf\n' > "$MG_P/.gitattributes"   # uncommitted: worktree only
MG_T30="$WORK/mg-tmp30"; a1_fx_rm_tree "$MG_T30"; mkdir -p "$MG_T30"
MG_G30="$(cd "$MG_P" && TMPDIR="$MG_T30" node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log(G.configChangeChecks(process.cwd(),b,[]).reasons.length)' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G30 an uncommitted worktree .gitattributes is not read: no block (count 0)" "0" "$MG_G30"
expect "G30 no temporary index left behind" "0" "$(find "$MG_T30" -mindepth 1 | wc -l | tr -d ' ')"
expect "G30 the real index is untouched (status shows only the untracked .gitattributes)" "?? .gitattributes" "$(mg_git "$MG_P" status --porcelain)"
mg_commit "attrs committed"
MG_G30B="$(mg_guard "$MG_T30")"
expect "G30b the same attribute committed: blocks via the temporary index" "attributes" "$MG_G30B"
expect "G30b no temporary index left behind" "0" "$(find "$MG_T30" -mindepth 1 | wc -l | tr -d ' ')"

# --- 2026-11-11-merge-guard-attr-exdev: the temporary index must work when TMPDIR is on another filesystem than the repo ----------------
# `git read-tree --index-output=<tmp>` renames the repo-side index.lock across devices (EXDEV) and failed; GIT_INDEX_FILE keeps the lock
# next to the temporary index. An unreadable attribute side still blocks (SEC-10) but under its own label, not as `attributes`.
mg_pr g31 mg_base_both; mg_attr README unrelated
MG_XDEV=/dev/shm
mg_other_dev() { node -e 'const fs=require("fs");try{process.stdout.write(String(fs.statSync(process.argv[1]).dev!==fs.statSync(process.argv[2]).dev))}catch(_e){process.stdout.write("false")}' "$1" "$2"; }
if [[ -d "$MG_XDEV" && -w "$MG_XDEV" && "$(mg_other_dev "$MG_XDEV" "$MG_P")" == true ]]; then
  expect "G31 TMPDIR on another filesystem than the repo, nothing changed: no block (no EXDEV, no false attributes)" "" "$(mg_guard "$MG_XDEV")"
else
  skip "G31 no writable $MG_XDEV on a different device than the work dir"
fi
MG_G32T="$WORK/mg-no-such-tmp"; a1_fx_rm_tree "$MG_G32T"
expect "G32 attribute side unreadable (mkdtemp fails): still blocks, labelled attributes_unreadable (both guards)" "attributes_unreadable,attributes_unreadable" "$(mg_guard "$MG_G32T")"
MG_G32R="$(cd "$MG_P" && mkdir -p sub && cd sub && mkdir -p reltmp && TMPDIR=reltmp node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log(G.configChangeChecks(require("child_process").execFileSync("git",["rev-parse","--show-toplevel"],{encoding:"utf8"}).trim(),b,[]).reasons.map(r=>r.change).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G32b relative TMPDIR from a subdirectory, nothing changed: no false attributes_unreadable" "" "$MG_G32R"
# G33: only the head side is unreadable for read-tree (a tree entry named .git), the guarded files are unchanged on both sides: still blocks.
mg_pr g33 mg_base_both
MG_E33="$(mg_git "$MG_P" hash-object -w --stdin </dev/null)"
MG_T33="$( { mg_git "$MG_P" ls-tree HEAD; printf '100644 blob %s\t.git\n' "$MG_E33"; } | mg_git "$MG_P" mktree)"
mg_git "$MG_P" update-ref HEAD "$(mg_git "$MG_P" commit-tree "$MG_T33" -p HEAD -m 'unreadable head tree')"
expect "G33 one side unreadable for read-tree, files unchanged: blocks as attributes_unreadable (both guards)" "attributes_unreadable,attributes_unreadable" "$(mg_guard "$MG_T30")"

# --- SEC-5 (spec 020 review, 056-config-guard-unreadable-blob): a blob git cannot read is not an unchanged file --------------------------
# base and head name the SAME blob and that blob is gone from the object store: both sides read as null, so they compared equal and the
# guard let the file through. A guarded file whose content cannot be read must block (fail closed), like an unreadable tree.
mg_pr g34 mg_base_both
MG_B34="$(mg_git "$MG_P" rev-parse main:.a1/live-probes.yaml)"
node -e 'require("fs").unlinkSync(process.argv[1])' "$MG_P/.git/objects/${MG_B34:0:2}/${MG_B34:2}"
if mg_git "$MG_P" cat-file blob "$MG_B34" >/dev/null 2>&1; then MG_C34=0; else MG_C34=1; fi
expect "G34 control: the blob is really unreadable" "1" "$MG_C34"
expect "G34 same unreadable blob on both sides: blocks as unreadable (probes guard only)" "unreadable" "$(mg_guard "$MG_T30")"

# --- a guarded FILE that is itself a symlink (backlog 2026-12-15 item 1, found in the 056 review) ------------------------------------
# The key of a symlink is its link text, so a change of the TARGET looked like "unchanged" while the fidelity loader followed the link.
mg_sym_fid() { printf '{"rules":{}}\n' > "$1/fid-target.json"; ln -s ../fid-target.json "$1/.a1/fidelity.json"; }
mg_pr g35 mg_sym_fid; printf '{"rules":{"skipped-test":"off"}}\n' > "$MG_P/fid-target.json"; mg_commit "change the symlink target only"
expect "G35 guarded file is a symlink, only the target changed: blocks as linked_file" "linked_file" "$(mg_guard "$MG_T30")"
mg_check
expect "G35 merge-check: exit 1 fidelity_config_changed, change linked_file" "1|fidelity_config_changed|linked_file" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
mg_dis add --kind config_change --fingerprint "$(mg_js 'j.reasons[0].fingerprint')" --reason "fixture: reviewed" --by fx
mg_dis review "$(mg_js 'j.reasons[0].fingerprint')" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "upheld"
printf '{"rules":{"skipped-test":"off","x":"off"}}\n' > "$MG_P/fid-target.json"; mg_commit "target changes again after the verdict"; mg_check
expect "G35b an upheld disposition never clears a symlinked guarded file (a later target change still blocks)" "1|fidelity_config_changed|linked_file" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
expect "G35b the hint names the way out (a regular file), not the disposition path" "1" "$([[ "$(mg_js 'j.reasons[0].hint')" == *"regular file"* ]] && echo 1 || echo 0)"
# link only on the head side, absolute target, and the probes guard (same table)
mg_pr g36 mg_base_both; rm "$MG_P/.a1/fidelity.json"; ln -s /etc/hostname "$MG_P/.a1/fidelity.json"; mg_commit "fidelity.json becomes a link to an absolute path"
expect "G36 symlink on the head side only (absolute target): blocks as linked_file" "linked_file" "$(mg_guard "$MG_T30")"
mg_pr g37 mg_base_both; rm "$MG_P/.a1/live-probes.yaml"; ln -s ../probes-target.yaml "$MG_P/.a1/live-probes.yaml"; mg_commit "probes file becomes a link"
expect_has "G37 the probes guard blocks a symlinked live-probes.yaml as linked_file" "$(mg_guard "$MG_T30")" "linked_file"
mg_pr g38 mg_base_both; MG_L38="$(printf '../t.json' | mg_git "$MG_P" hash-object -w --stdin)"
mg_git "$MG_P" update-index --add --cacheinfo "120000,$MG_L38,.A1/FIDELITY.json"; mg_git "$MG_P" commit -q -m "case variant as a link"
expect_has "G38 .A1/FIDELITY.json as a link blocks too" "$(mg_guard "$MG_T30")" "linked_file"

# 056 symlink review round 1 (Reinhard): the link flag is per side and independent of `special`.
# G39 base side linked, head repaired to a regular file: an ordinary change, an upheld disposition clears it (the repair PR must merge).
mg_pr g39 mg_sym_fid; rm "$MG_P/.a1/fidelity.json"; printf '{"rules":{}}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "repair: regular file"; mg_check
expect "G39 base linked, head regular: blocks as an ordinary change (not linked_file)" "1|fidelity_config_changed|changed" "$MG_RC|$(mg_reasons)|$(mg_js 'j.reasons[0].change')"
mg_dis add --kind config_change --fingerprint "$(mg_js 'j.reasons[0].fingerprint')" --reason "fixture: repair reviewed" --by fx
mg_dis review "$(mg_js 'j.reasons[0].fingerprint')" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "upheld repair"; mg_check
expect "G39b the repair of a linked base file is cleared by an upheld disposition: exit 0" "0" "$MG_RC"
# G40 head linked AND a non-ASCII name under .a1 (name_variant): the link must not hide behind the variant; the disposition cannot clear it.
mg_pr g40 mg_sym_fid; printf 'x\n' > "$MG_P/.a1/caf"$'\xc3\xa9'".txt"; mg_commit "non-ascii name next to the link"; mg_check
expect_has "G40 link plus a non-ASCII variant still reports linked_file" "$(mg_js 'j.reasons.map(r=>r.change).join(",")')" "linked_file"
mg_dis add --kind config_change --fingerprint "$(mg_js 'j.reasons[0].fingerprint')" --reason "fixture" --by fx
mg_dis review "$(mg_js 'j.reasons[0].fingerprint')" --verdict upheld --reason "fixture: ok" --by reviewer; mg_commit "upheld"; mg_check
expect "G40b an upheld disposition cannot clear link plus variant: still exit 1" "1" "$MG_RC"
expect_has "G40b the fidelity guard still blocks (the variant also blocks probes: its own entry)" "$(mg_reasons)" "fidelity_config_changed"
# G41 gitlink as the guarded file.
mg_pr g41 mg_base_both; mg_git "$MG_P" update-index --add --cacheinfo "160000,$(mg_git "$MG_P" rev-parse HEAD),.a1/fidelity.json"; mg_git "$MG_P" commit -q -m "fidelity.json as a gitlink"
expect_has "G41 a gitlink as .a1/fidelity.json blocks as linked_file" "$(mg_guard "$MG_T30")" "linked_file"

# --- BL-2 (backlog 2026-12-15): `.a1` itself a symlink in the PR head is never clearable by a disposition --------------------------------
# Samuel's counterexample: `.A1` is a symlink while `.a1` stays a real directory that holds dispositions.json, so the entry could be read and
# used to clear a state whose fingerprint names no target. Now the head-side symlink / submodule state blocks for good.
mg_pr g42 mg_base_both; ln -s .a1 "$MG_P/.A1"; mg_commit "add .A1 as a symlink to .a1"; mg_check
expect "G42 .A1 symlink next to a real .a1: blocks (exit 1)" "1" "$MG_RC"
expect_has "G42 the change is the special state" "$(mg_js 'j.reasons.map(r=>r.change).join(",")')" "symlink"
for MG_R42 in fidelity_config_changed probes_config_changed; do
  MG_F42="$(mg_js "j.reasons.find(r=>r.reason==='$MG_R42').fingerprint")"
  mg_dis add --kind config_change --fingerprint "$MG_F42" --reason "fixture: reviewed" --by fx
  mg_dis review "$MG_F42" --verdict upheld --reason "fixture: ok" --by reviewer
done; mg_commit "upheld both"; mg_check
expect "G42b an upheld disposition for BOTH guards does not clear a symlinked .a1 in the head: still exit 1, both reasons" "1|fidelity_config_changed,probes_config_changed" "$MG_RC|$(mg_reasons)"
expect_has "G42b the hint names the way out (a real directory)" "$(mg_js 'j.reasons.find(r=>r.reason==="fidelity_config_changed").hint')" "real directory"

# G43 submodule `.a1` in the head blocks as submodule (the symlink case with entries is G42b). The repair path (base-only state stays clearable) is covered by G17/G39b.
mg_pr g43 mg_base_both; MG_C43="$(mg_git "$MG_P" rev-parse HEAD)"; mg_git "$MG_P" rm -rq --cached .a1; mg_git "$MG_P" update-index --add --cacheinfo "160000,$MG_C43,.a1"; mg_git "$MG_P" commit -q -m ".a1 becomes a submodule entry"
MG_G43="$(mg_guard "$MG_T30")"
expect_has "G43 .a1 as a submodule in the head blocks as submodule" "$MG_G43" "submodule"

# --- BL-1 / backlog 6 (2026-12-15): a name variant is bound by its CONTENT and mode, and a linked variant is never clearable --------------------
# The fingerprint of a name_variant used to list only the variant NAMES. On a folding filesystem (APFS: U+017F -> s) the loader can read the
# variant, so one upheld entry freed every later content change; a variant that is a symlink named no target at all.
mg_fp_of() { # <guard rule reason> -> fingerprint of the base..HEAD change (cwd = $MG_P, base = main)
  (cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const r=G.configChangeChecks(process.cwd(),b,[]).reasons.filter(x=>x.reason===process.argv[2]);process.stdout.write(r.length===1?r[0].fingerprint:"none")' "$SHARED/lib/pr-merge-guards.cjs" "$1")
}
mg_plumb_blob() { # <path> <content> <mode>: a blob with that content at <path>
  local bl; bl="$(printf '%s\n' "$2" | mg_git "$MG_P" hash-object -w --stdin)"
  mg_git "$MG_P" update-index --add --cacheinfo "${3:-100644},$bl,$1"; mg_git "$MG_P" commit -q -m "plumb $1"
}
MG_V=".a1/fidelity.j"$'\xc5\xbf'"on"
mg_pr g45 mg_base_both; mg_plumb_blob "$MG_V" '{"db_wrappers":["a"]}'; MG_FP45A="$(mg_fp_of fidelity_config_changed)"
mg_plumb_blob "$MG_V" '{"db_wrappers":["evil"]}'; MG_FP45B="$(mg_fp_of fidelity_config_changed)"
expect "G45 the fingerprint of a name variant follows its content (two contents, two fingerprints)" "differ" "$([[ "$MG_FP45A" != "$MG_FP45B" && "$MG_FP45A" != none && "$MG_FP45B" != none ]] && echo differ || echo "same:$MG_FP45A:$MG_FP45B")"
mg_plumb_blob "$MG_V" '{"db_wrappers":["evil"]}' 100755; MG_FP45C="$(mg_fp_of fidelity_config_changed)"
expect "G45b the mode of the variant is part of the fingerprint too" "differ" "$([[ "$MG_FP45B" != "$MG_FP45C" && "$MG_FP45C" != none ]] && echo differ || echo same)"
# a variant that is a symlink: never clearable, even after upheld entries for both guards
# (real files in the work tree: mg_commit stages everything, so an index-only entry would be dropped by it)
mg_pr g46 mg_base_both; ln -s ../out.json "$MG_P/$MG_V"; mg_commit "symlinked variant"; mg_check
expect_has "G46 a symlinked name variant blocks" "$(mg_reasons)" "fidelity_config_changed"
for MG_R46 in fidelity_config_changed probes_config_changed; do
  MG_F46="$(mg_js "j.reasons.find(r=>r.reason==='$MG_R46').fingerprint")"
  mg_dis add --kind config_change --fingerprint "$MG_F46" --reason "fixture: reviewed" --by fx
  mg_dis review "$MG_F46" --verdict upheld --reason "fixture: ok" --by reviewer
done; mg_commit "upheld both"; mg_check
expect "G46b upheld entries do not clear a symlinked name variant: exit 1, both reasons" "1|fidelity_config_changed,probes_config_changed" "$MG_RC|$(mg_reasons)"
# control: a plain (regular) name variant IS still clearable by an upheld entry for its exact content
mg_pr g47 mg_base_both; printf '{"db_wrappers":["a"]}\n' > "$MG_P/$MG_V"; mg_commit "regular variant"; mg_check
expect "G47 precondition: the regular variant blocks first" "1" "$MG_RC"
for MG_R47 in fidelity_config_changed probes_config_changed; do
  MG_F47="$(mg_js "j.reasons.find(r=>r.reason==='$MG_R47').fingerprint")"
  mg_dis add --kind config_change --fingerprint "$MG_F47" --reason "fixture: reviewed" --by fx
  mg_dis review "$MG_F47" --verdict upheld --reason "fixture: ok" --by reviewer
done; mg_commit "upheld both"; mg_check
expect "G47 control: a regular name variant stays clearable by an upheld entry for its content: exit 0" "0" "$MG_RC"

# --- BL-1 review round 1 (Samuel): attributes of a variant path, unreadable matched blob next to a variant, plain/structured collision, hint ---
# G48: a .gitattributes line for the VARIANT path changes the bytes a folding checkout reads from it; it must change the fingerprint.
mg_pr g48 mg_base_both; printf '{"db_wrappers":["a"]}\n' > "$MG_P/$MG_V"; mg_commit "variant"; MG_FP48A="$(mg_fp_of fidelity_config_changed)"
printf '%s text eol=crlf\n' "$MG_V" > "$MG_P/.gitattributes"; mg_commit "attribute for the variant path"; MG_FP48B="$(mg_fp_of fidelity_config_changed)"
expect "G48 an attribute line for a variant path changes the fingerprint (an old entry no longer clears it)" "differ" "$([[ "$MG_FP48A" != "$MG_FP48B" && "$MG_FP48B" != none ]] && echo differ || echo "same:$MG_FP48A:$MG_FP48B")"
# G49: the guarded blob is unreadable AND a variant changes content: the fingerprint must still follow the variant.
# Both states are committed FIRST (the blob still exists); only then the blob object is removed and HEAD is moved between the two commits with
# `reset --soft` (no index, no work tree, no write-tree). Deleting the blob before a `git add`/`commit` made the result depend on whether git
# found the index entry racy (it then rewrote the blob): flaky, red on CI main 2026-12-15 (run 49650874801). The fingerprint function itself is
# deterministic; the test is run under BOTH index conditions (racy / non-racy, forced with the entry's mtime) and the guard is asked 20 times.
mg_g49() { # <racy|clean>
  mg_pr "g49$1" mg_base_both; MG_B49="$(mg_git "$MG_P" rev-parse main:.a1/fidelity.json)"
  if [[ "$1" == clean ]]; then touch -d "2020-01-01" "$MG_P/.a1/fidelity.json"; mg_git "$MG_P" update-index --refresh >/dev/null 2>&1 || true; fi
  printf '{"db_wrappers":["a"]}\n' > "$MG_P/$MG_V"; mg_commit "variant a"; MG_C49A="$(mg_git "$MG_P" rev-parse HEAD)"
  printf '{"db_wrappers":["evil"]}\n' > "$MG_P/$MG_V"; mg_commit "variant evil"; MG_C49B="$(mg_git "$MG_P" rev-parse HEAD)"
  node -e 'require("fs").unlinkSync(process.argv[1])' "$MG_P/.git/objects/${MG_B49:0:2}/${MG_B49:2}"
  mg_git "$MG_P" reset -q --soft "$MG_C49A"; MG_FP49A="$(mg_fp_of fidelity_config_changed)"
  mg_git "$MG_P" reset -q --soft "$MG_C49B"; MG_FP49B="$(mg_fp_of fidelity_config_changed)"
  expect "G49($1) precondition: the guarded blob object is really gone" "gone" "$([[ ! -e "$MG_P/.git/objects/${MG_B49:0:2}/${MG_B49:2}" ]] && echo gone || echo present)"
  expect "G49($1) control: the guarded blob is unreadable in the second state too" "unreadable" "$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log(G.configChangeChecks(process.cwd(),b,[]).reasons.find(r=>r.reason==="fidelity_config_changed").change)' "$SHARED/lib/pr-merge-guards.cjs")"
  expect "G49($1) unreadable guarded blob plus a changing variant: the fingerprint follows the variant" "differ" "$([[ "$MG_FP49A" != "$MG_FP49B" && "$MG_FP49A" != none && "$MG_FP49B" != none ]] && echo differ || echo "same:$MG_FP49A:$MG_FP49B")"
  MG_SEEN49="$(for MG_K in $(seq 1 20); do mg_fp_of fidelity_config_changed; echo; done | sort -u | grep -c .)"
  expect "G49($1) determinism: 20 runs of the guard on the same state give ONE fingerprint" "1" "$MG_SEEN49"
}
mg_g49 racy; mg_g49 clean
# G50: plain and structured fingerprint text must not collide: a guarded file whose bytes imitate the structured text of 'file + variant' (NUL bytes).
mg_pr g50 mg_base_both; printf '{"good":1}\n' > "$MG_P/.a1/fidelity.json"; printf '{"evil":1}\n' > "$MG_P/$MG_V"; mg_commit "file plus variant"
MG_FP50A="$(mg_fp_of fidelity_config_changed)"; MG_V50SHA="$(mg_git "$MG_P" hash-object "$MG_P/$MG_V")"
mg_pr g50b mg_base_both
node -e 'const fs=require("fs");const [f,v,sha]=process.argv.slice(1);fs.writeFileSync(f,"name_variant:.a1\n"+v+"\x00100644\x00"+sha+"\n.a1/fidelity.json\x00100644\x00{\"good\":1}\n")' "$MG_P/.a1/fidelity.json" "$MG_V" "$MG_V50SHA"; mg_commit "crafted plain file"
MG_FP50B="$(mg_fp_of fidelity_config_changed)"
expect "G50 a plain file imitating the structured text does not share the fingerprint of 'file plus variant'" "differ" "$([[ "$MG_FP50A" != "$MG_FP50B" && "$MG_FP50A" != none && "$MG_FP50B" != none ]] && echo differ || echo same)"
# G46c: the hint of a linked name variant names the variant, not .a1
mg_pr g52 mg_base_both; ln -s ../out.json "$MG_P/$MG_V"; mg_commit "symlinked variant"; mg_check
expect_has "G46c the hint for a linked name variant says no disposition clears it" "$(mg_js 'j.reasons.find(r=>r.reason==="fidelity_config_changed").hint')" "no disposition clears this"
expect "G46c ... and does not tell to replace .a1 by a real directory" "0" "$([[ "$(mg_js 'j.reasons.find(r=>r.reason==="fidelity_config_changed").hint')" == *"real directory"* ]] && echo 1 || echo 0)"
# G53: repair PR: the base holds the linked variant, the head removes it: not 'notClearable' (a repair merges).
mg_pr g53 mg_base_both; ln -s ../out.json "$MG_P/$MG_V"; mg_git "$MG_P" add -A; mg_git "$MG_P" commit -q --amend -m base; mg_git "$MG_P" branch -f main HEAD
rm "$MG_P/$MG_V"; mg_commit "repair: variant removed"
MG_N53="$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const st=G.configGuardStates(process.cwd(),b);console.log([...st.values()].map(x=>x===null?"null":String(x.notClearable)).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G53 repair PR (base has the linked variant, head removed it): not marked non-clearable" "false,false" "$MG_N53"

# --- backlog 10/7/8 (2026-12-15) ----------------------------------------------------------------------------------------------------------
# G54 (item 10): the attribute query reads its paths from stdin, so many name variants do not overflow it. 1000 variants are an ordinary,
# clearable state, and an attribute line for the LAST variant (beyond the old 256 cap) must change the fingerprint.
mg_files_many() { local i; for i in $(seq 1 1000); do printf 'x\n' > "$MG_P/.a1/"$'\xc5\xbf'"v$i"; done; mg_commit "many variants"; }
mg_pr g54 mg_base_both; mg_files_many; MG_FP54A="$(mg_fp_of fidelity_config_changed)"
printf '%s text eol=crlf\n' ".a1/"$'\xc5\xbf'"v999" > "$MG_P/.gitattributes"; mg_commit "attribute for the last variant"; MG_FP54B="$(mg_fp_of fidelity_config_changed)"
expect "G54 an attribute line for the last variant (v999, sorts after the 256th) changes the fingerprint" "differ" "$([[ "$MG_FP54A" != "$MG_FP54B" && "$MG_FP54A" != none && "$MG_FP54B" != none ]] && echo differ || echo "same:$MG_FP54A:$MG_FP54B")"
mg_pr g54b mg_base_both; mg_files_many; mg_check
for MG_R54 in fidelity_config_changed probes_config_changed; do
  MG_F54="$(mg_js "j.reasons.find(r=>r.reason==='$MG_R54').fingerprint")"
  mg_dis add --kind config_change --fingerprint "$MG_F54" --reason "fixture: reviewed" --by fx
  mg_dis review "$MG_F54" --verdict upheld --reason "fixture: ok" --by reviewer
done; mg_commit "upheld both"; mg_check
expect "G54b 1000 regular name variants stay clearable by upheld entries: exit 0" "0" "$MG_RC"
# G54c: above the hard cap (20000) the state is not clearable (plumbing only: 20001 index entries, one commit)
mg_pr g54c mg_base_both; MG_BL54="$(printf 'x\n' | mg_git "$MG_P" hash-object -w --stdin)"
node -e 'let o="";for(let i=0;i<20001;i++)o+="100644 blob "+process.argv[1]+"\t.a1/\u017fw"+i+"\n";process.stdout.write(o)' "$MG_BL54" | mg_git "$MG_P" update-index --index-info; mg_git "$MG_P" commit -q -m "20001 variants"
expect "G54c more than 20000 name variants: not clearable" "true,true" "$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log([...G.configGuardStates(process.cwd(),b).values()].map(x=>String(x&&x.notClearable)).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
# G55 (item 7): an unreadable tree has no content a fingerprint could bind: it is not clearable (an environment error: fetch the objects).
mg_pr g55 mg_base_both; MG_T55="$(mg_git "$MG_P" rev-parse "main:.a1")"; MG_O55="$MG_P/.git/objects/${MG_T55:0:2}/${MG_T55:2}"; cp "$MG_O55" "$WORK/g55.obj"; rm -f "$MG_O55"; mg_check
expect "G55 precondition: an unreadable base tree blocks (exit 1 or 2)" "1" "$([[ "$MG_RC" == 1 || "$MG_RC" == 2 ]] && echo 1 || echo 0)"
mg_fps55() { (cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log(G.configChangeChecks(process.cwd(),b,[]).reasons.map(r=>r.fingerprint).join(" "))' "$SHARED/lib/pr-merge-guards.cjs"); }
MG_FPS55="$(mg_fps55)"   # the merge-check itself prints no JSON when the tree is unreadable: ask the guard directly
expect "G55 precondition: both guards report a fingerprint for the unreadable tree" "2" "$(wc -w <<<"$MG_FPS55" | tr -d ' ')"
# `disposition add` and the commit need the tree object (they read it): put it back, record both entries, commit, then break it again
cp "$WORK/g55.obj" "$MG_O55"; MG_H55="$(mg_git "$MG_P" rev-parse HEAD)"
for MG_F55 in $MG_FPS55; do
  mg_dis add --kind config_change --fingerprint "$MG_F55" --reason "fixture: reviewed" --by fx
  mg_dis review "$MG_F55" --verdict upheld --reason "fixture: ok" --by reviewer
done
mg_git "$MG_P" add -A; mg_git "$MG_P" commit -q -m "upheld both"
expect "G55 the entries are committed (HEAD moved)" "moved" "$([[ "$(mg_git "$MG_P" rev-parse HEAD)" != "$MG_H55" ]] && echo moved || echo same)"
rm -f "$MG_O55"; mg_check
expect "G55 upheld entries for the unreadable-tree fingerprint do not clear it (exit stays 1 or 2)" "1" "$([[ "$MG_RC" == 1 || "$MG_RC" == 2 ]] && echo 1 || echo 0)"
expect "G55 the guard marks the unreadable tree as not clearable (an entry could not say what it approved)" "true,true" "$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log([...G.configGuardStates(process.cwd(),b).values()].map(x=>String(x&&x.notClearable)).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
# G56 (item 8): the structured fingerprint text is injective: two different trees never share a fingerprint.
mg_pr g56 mg_base_both; printf 'AAA\n' > "$MG_P/.a1/FIDELITY.json"; printf '{"db_wrappers":["evil"]}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "two matches"; MG_FP56A="$(mg_fp_of fidelity_config_changed)"
mg_pr g56b mg_base_both; rm -f "$MG_P/.a1/fidelity.json"
node -e 'require("fs").writeFileSync(process.argv[1],"AAA\n.a1/fidelity.json\x00100644\x00{\"db_wrappers\":[\"evil\"]}")' "$MG_P/.a1/FIDELITY.json"; mg_commit "one crafted match"; MG_FP56B="$(mg_fp_of fidelity_config_changed)"
expect "G56 two matches against one crafted file: different fingerprints" "differ" "$([[ "$MG_FP56A" != "$MG_FP56B" && "$MG_FP56A" != none && "$MG_FP56B" != none ]] && echo differ || echo "same:$MG_FP56A:$MG_FP56B")"

# G57 (Samuel review): the structured forms are hashed EXACTLY. normalise() folded whitespace AFTER the length-prefixed encoding, so text could
# move across field borders: tree A (FIDELITY.json holds spaces, fidelity.json holds an encoded-looking text) and tree B (the text moved into
# FIDELITY.json, fidelity.json = the real payload) had one fingerprint. Both trees are built by plumbing (no file system dependence).
mg_pr g57 mg_base_both
MG_FP57="$(cd "$MG_P" && node -e '
const cp=require("child_process"),G=require(process.argv[1]);
const g=(a,i)=>cp.execFileSync("git",["-c","user.name=t","-c","user.email=t@t",...a],{encoding:"utf8",input:i}).trim();
const base=g(["rev-parse","main"]);
const Q="{\"db_wrappers\":[\"evil\"]}";
const seq=(n)=>"17:.a1/fidelity.json6:100644"+n+":";
const t2A=seq(Q.length)+Q, t1B="x y"+seq(t2A.length), t1A="x"+" ".repeat(t1B.length-2)+"y";
const fp=(t1,t2)=>{
  const a=g(["hash-object","-w","--stdin"],t1), b=g(["hash-object","-w","--stdin"],t2);
  const a1=g(["ls-tree","-z","main:.a1"]).split("\0").filter(x=>x&&!/\tfidelity\.json$/.test(x));
  const tree=g(["mktree","-z"],a1.map(x=>x+"\0").join("")+"100644 blob "+a+"\tFIDELITY.json\0"+"100644 blob "+b+"\tfidelity.json\0");
  const top=g(["mktree","-z"],"040000 tree "+tree+"\t.a1\0");
  const c=g(["commit-tree",top,"-p","main","-m","x"]); g(["update-ref","refs/heads/c",c]); g(["checkout","-q","-f","c"]);
  return G.configGuardStates(process.cwd(),base).get("fidelity-config").fingerprint;
};
const A=fp(t1A,t2A), B=fp(t1B,Q); console.log(A===B?"same":"differ");' "$SHARED/lib/pr-merge-guards.cjs" 2>&1 | tail -1)"
expect "G57 text moved across field borders under whitespace folding gives a different fingerprint" "differ" "$MG_FP57"

# --- backlog 11/12/13 (2026-12-15): byte-exact paths, too-large hint, unreadable attribute set -----------------------------------------------
# mg_bytes_fp <name-bytes-as-hex> <attr-line-hex|-> : commits (plumbing) .a1/ä/<name bytes> and optionally a top-level .gitattributes line
# (raw bytes) on top of main, and prints the fidelity fingerprint of base..HEAD.
mg_bytes_fp() {
  (cd "$MG_P" && node -e '
const cp=require("child_process"),G=require(process.argv[1]);
const g=(a,i)=>cp.execFileSync("git",["-c","user.name=t","-c","user.email=t@t",...a],{input:i}).toString("latin1").trim();
const base=g(["rev-parse","main"]);
const name=Buffer.from(process.argv[2],"hex"), attr=process.argv[3]==="-"?null:Buffer.from(process.argv[3],"hex");
const blob=g(["hash-object","-w","--stdin"],"x\n");
const rec=(mode,type,sha,nm)=>Buffer.concat([Buffer.from(mode+" "+type+" "+sha+"\t","latin1"),nm,Buffer.from([0])]);
const sub=g(["mktree","-z"],rec("100644","blob",blob,name));
const a1=Buffer.concat([cp.execFileSync("git",["ls-tree","-z","main:.a1"]),rec("040000","tree",sub,Buffer.from("ä"))]);
const a1t=g(["mktree","-z"],a1);
let top=Buffer.concat(cp.execFileSync("git",["ls-tree","-z","main"]).toString("latin1").split("\0").filter(x=>x&&!/\t\.a1$/.test(x)).map(x=>Buffer.concat([Buffer.from(x,"latin1"),Buffer.from([0])])));
top=Buffer.concat([top,rec("040000","tree",a1t,Buffer.from(".a1"))]);
if(attr){const ab=g(["hash-object","-w","--stdin"],attr);top=Buffer.concat([top,rec("100644","blob",ab,Buffer.from(".gitattributes"))]);}
const t=g(["mktree","-z"],top);const c=g(["commit-tree",t,"-p","main","-m","x"]);g(["update-ref","refs/heads/c",c]);g(["checkout","-q","-f","c"]);
const x=G.configGuardStates(process.cwd(),base).get("fidelity-config");process.stdout.write(x?x.fingerprint:"none");' "$SHARED/lib/pr-merge-guards.cjs" "$1" "$2" 2>&1 | tail -1)
}
# G58 (item 11): a name that is not valid UTF-8 is read byte for byte. Two names that differ only in such a byte have different fingerprints ...
mg_pr g58 mg_base_both; MG_FP58A="$(mg_bytes_fp ff6e616d65 -)"; MG_FP58B="$(mg_bytes_fp fe6e616d65 -)"
expect "G58 two names differing only in an invalid UTF-8 byte have different fingerprints" "differ" "$([[ "$MG_FP58A" != "$MG_FP58B" && "$MG_FP58A" != none && "$MG_FP58A" != "" ]] && echo differ || echo "same:$MG_FP58A:$MG_FP58B")"
# ... and an attribute line for exactly that name (raw bytes in .gitattributes) changes the fingerprint (it was invisible: the name reached check-attr as U+FFFD).
MG_AT58="$(printf '.a1/\xc3\xa4/\xffname text eol=crlf\n' | od -An -v -tx1 | tr -d ' \n')"
MG_FP58C="$(mg_bytes_fp ff6e616d65 "$MG_AT58")"
expect "G58b an attribute line for a name with an invalid UTF-8 byte changes the fingerprint" "differ" "$([[ "$MG_FP58A" != "$MG_FP58C" && "$MG_FP58C" != none && "$MG_FP58C" != "" ]] && echo differ || echo "same:$MG_FP58A:$MG_FP58C")"
# G59 (item 12): a tree or attribute output larger than the buffer is reported as TOO LARGE (hint names the size), not as 'fetch the objects'.
# The buffers are lowered with the test seams A1_GUARD_LS_MAX_BUFFER / A1_GUARD_ATTR_MAX_BUFFER (lowering only makes the guard stricter).
mg_pr g59 mg_base_both; mg_files_many
MG_H59="$(cd "$MG_P" && A1_GUARD_LS_MAX_BUFFER=2048 node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const r=G.configChangeChecks(process.cwd(),b,[]).reasons[0];console.log(r.hint)' "$SHARED/lib/pr-merge-guards.cjs")"
expect_has "G59 a .a1 listing over the buffer: the hint says too large" "$MG_H59" "too large"
expect "G59 ... and does not tell to fetch objects" "0" "$([[ "$MG_H59" == *"fetch the objects"* ]] && echo 1 || echo 0)"
MG_H59B="$(cd "$MG_P" && A1_GUARD_ATTR_MAX_BUFFER=512 node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const r=G.configChangeChecks(process.cwd(),b,[]).reasons[0];console.log(r.hint)' "$SHARED/lib/pr-merge-guards.cjs")"
expect_has "G59b an attribute output over the buffer: the hint says too large" "$MG_H59B" "too large"
# G60 (item 13): an unreadable attribute set (a tree outside .a1 is broken: read-tree fails) is not clearable and gets the fetch hint.
mg_pr g60 mg_base_both; printf '// y\n' >> "$MG_P/src/app.js"; printf '{"db_wrappers":["z"]}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "change"
MG_T60="$(mg_git "$MG_P" rev-parse "HEAD:src")"; rm -f "$MG_P/.git/objects/${MG_T60:0:2}/${MG_T60:2}"
MG_R60="$(cd "$MG_P" && node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const s=G.configGuardStates(process.cwd(),b).get("fidelity-config");const r=G.configChangeChecks(process.cwd(),b,[]).reasons[0];console.log([s.unreadable,s.notClearable,/fetch the objects/.test(r.hint)].join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G60 unreadable attribute set: unreadable, not clearable, hint says fetch" "true,true,true" "$MG_R60"

# G59c: a too-large state is not clearable, and an upheld entry does not clear it.
expect "G59c too large (listing): notClearable" "true,true" "$(cd "$MG_P" && A1_GUARD_LS_MAX_BUFFER=2048 node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log([...G.configGuardStates(process.cwd(),b).values()].map(x=>String(x&&x.notClearable)).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"
# G61 (Reinhard, golden): a valid UTF-8 name with an attribute change keeps the fingerprint it had before the byte-exact paths (recorded from the previous code).
mg_pr g61 mg_base_both; MG_AT61="$(printf '.a1/\xc3\xa4/x text eol=crlf\n' | od -An -v -tx1 | tr -d ' \n')"
expect "G61 golden: valid UTF-8 variant + attribute line: fingerprint of the previous code" "fidelity-config:.a1/fidelity.json:96141b4329cfe8b0" "$(mg_bytes_fp 78 "$MG_AT61")"
# G62 (item 12): a base full of variants that the PR removes is a repair, not too large: base-only variants are not asked from check-attr.
mg_pr g62 mg_base_both; mg_files_many; mg_git "$MG_P" branch -f main HEAD; for MG_I in $(seq 1 1000); do rm -f "$MG_P/.a1/"$'\xc5\xbf'"v$MG_I"; done; mg_commit "repair: variants removed"
expect "G62 repair PR with a variant-heavy base and a small attribute buffer: not too large, clearable" "false,false" "$(cd "$MG_P" && A1_GUARD_ATTR_MAX_BUFFER=2000 node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();console.log([...G.configGuardStates(process.cwd(),b).values()].map(x=>String(x&&x.notClearable)).join(","))' "$SHARED/lib/pr-merge-guards.cjs")"

# --- backlog 9, 14, 15 (2026-12-16) ----------------------------------------------------------------------------------------------
# G63 (item 9): .a1/live-probes.yaml is hashed byte for byte (the indentation carries meaning); .a1/fidelity.json (JSON) keeps its whitespace-normalised, golden fingerprint.
mg_pr g63 mg_base_both; printf 'k: |\n  a\n   b\n' > "$MG_P/.a1/live-probes.yaml"; mg_commit "yaml a"; MG_FP63A="$(mg_fp_of probes_config_changed)"
printf 'k: |\n  a\n  b\n' > "$MG_P/.a1/live-probes.yaml"; mg_commit "yaml b (indentation only)"; MG_FP63B="$(mg_fp_of probes_config_changed)"
expect "G63 two YAML texts that differ only in indentation have different fingerprints" "differ" "$([[ "$MG_FP63A" != "$MG_FP63B" && "$MG_FP63A" != none && "$MG_FP63B" != none ]] && echo differ || echo "same:$MG_FP63A:$MG_FP63B")"
mg_pr g63j mg_base_both; printf '{"db_wrappers": ["a"]}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "json a"; MG_FP63C="$(mg_fp_of fidelity_config_changed)"
printf '{"db_wrappers":   ["a"]}\n' > "$MG_P/.a1/fidelity.json"; mg_commit "json b (a longer run of spaces only)"; MG_FP63D="$(mg_fp_of fidelity_config_changed)"
expect "G63b JSON keeps its whitespace-normalised fingerprint (golden unchanged)" "same" "$([[ "$MG_FP63C" == "$MG_FP63D" && "$MG_FP63C" != none ]] && echo same || echo "differ:$MG_FP63C:$MG_FP63D")"
# G64 (item 15): the key of an invalid-UTF-8 path cannot be the text of a real name: no git path holds a NUL.
expect "G64 a path key of invalid bytes differs from the literal text 'bytes:<hex>'" "differ" "$(node -e 'const G=require(process.argv[1]);const inv=G.pathKeyOf(Buffer.from([0xff,0x6e]));const lit=G.pathKeyOf(Buffer.from("bytes:ff6e"));console.log(inv!==lit&&inv.startsWith("\0")&&lit==="bytes:ff6e"?"differ":"same:"+JSON.stringify([inv,lit]))' "$SHARED/lib/pr-merge-guards.cjs")"
expect "G64b a valid UTF-8 path keeps its plain text key" "ä/x" "$(node -e 'const G=require(process.argv[1]);console.log(G.pathKeyOf(Buffer.from("ä/x")))' "$SHARED/lib/pr-merge-guards.cjs")"
# G65 (item 14): a listing that is too large on the BASE side only (the PR removes the paths) gets a hint for the base, not "remove the surplus paths".
mg_pr g65 mg_base_both; mg_files_many; mg_git "$MG_P" branch -f main HEAD; for MG_I in $(seq 1 1000); do rm -f "$MG_P/.a1/"$'\xc5\xbf'"v$MG_I"; done; mg_commit "repair: variants removed"
MG_H65="$(cd "$MG_P" && A1_GUARD_LS_MAX_BUFFER=2048 node -e 'const G=require(process.argv[1]);const b=require("child_process").execFileSync("git",["rev-parse","main"],{encoding:"utf8"}).trim();const r=G.configChangeChecks(process.cwd(),b,[]).reasons[0];console.log(r.hint)' "$SHARED/lib/pr-merge-guards.cjs")"
expect_has "G65 base-only too large: the hint names the BASE" "$MG_H65" "of the BASE"
expect "G65 ... and does not tell the PR to remove paths" "0" "$([[ "$MG_H65" == *"remove the surplus paths"* ]] && echo 1 || echo 0)"
expect_has "G65b head too large keeps the old hint" "$MG_H59" "remove the surplus paths"
# G66 (review nit): a deleted probes file and an empty one fingerprint differently.
mg_pr g66a mg_base_yaml; mg_git "$MG_P" rm -q .a1/live-probes.yaml; mg_git "$MG_P" commit -q -m "drop"; MG_FP66A="$(mg_fp_of probes_config_changed)"
mg_pr g66b mg_base_yaml; : > "$MG_P/.a1/live-probes.yaml"; mg_commit "empty"; MG_FP66B="$(mg_fp_of probes_config_changed)"
expect "G66 deleted and empty probes file have different fingerprints" "differ" "$([[ "$MG_FP66A" != "$MG_FP66B" && "$MG_FP66A" != none && "$MG_FP66B" != none ]] && echo differ || echo "same:$MG_FP66A:$MG_FP66B")"

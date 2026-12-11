#!/usr/bin/env bash
# Fixture: feature map and `verify map|feature` (spec 033-verify-skill, FR-002, FR-005, FR-010; Waves 2 and 3 add cases-*.sh).
#
# Inputs: corpus/valid-map.json is a hand-written, valid map copy; every planted defect is a node string/JSON edit of that
# copy (never a map derived by the parser under test). corpus/verify.json is the stub config of the golden fixture.
# golden/verify-run.json is the normalized `verify run` output captured from a `git archive main` snapshot taken BEFORE
# spec 033 (fixture-run.sh + normalize-run.cjs), so the expectation cannot move with the code (CONVENTIONS, Class 4).
# The suite builds its own temp repos, so it also runs on a snapshot without .git.
#
# Measured red 2026-12-02 (git-archive snapshot, one production line changed, suite run):
#   verify-feature-map.cjs validateFeatureMap(): unsupported_kind loop disabled                  : S-kind (4 cases)
#   verify-feature-map.cjs validateEntry(): `kind is required` check removed                      : S-kind (missing kind)
#   verify-feature-map.cjs validateFeatureMap(): duplicate-id check disabled                      : S-dup
#   verify-feature-map.cjs validateEntry(): `ID_RE.test` replaced by false-accept                  : S-kebab (8 cases)
#   verify-feature-map.cjs checkReach(): `Array.isArray` check removed (string reach accepted)     : S-reach
#   verify-feature-map.cjs validateEntry(): `expect is required when reach is set` removed         : S-reach
#   verify-feature-map.cjs checkKeys(): unknown-key rejection disabled                             : S-cli (selector control), S-shape
#   verify-feature-map.cjs validateEntry(): a cli entry must carry a selector                      : S-cli and every valid-load case
#   verify-feature-map.cjs checkExpect(): stdout pattern compile check removed                     : S-shape
#   verify-feature-map.cjs loadFeatureMap(): outside-the-project (symlink) check removed           : S-bad-json
#   verify-feature-map.cjs loadFeatureMap(): 1 MiB size check removed                              : S-bad-json
#   verify-feature-map.cjs loadFeatureMap(): not-a-regular-file check removed                      : S-bad-json
#   verify-feature-map.cjs loadFeatureMap(): default path changed                                  : S-valid, S-real-path and 40+ more
#   verify-feature-map.cjs mapHash(): constant instead of sha256                                   : S-real-path
#   verify-feature-map.cjs validateFeatureMap(): result not frozen                                 : S-valid
#   verify-feature-map.cjs globToRegExp(): `**` treated like `*`                                   : S-glob
#   verify-feature-map.cjs readFeatureConfig(): feature_verify check removed                       : S-bad-config
#   verify-feature-map.cjs readFeatureConfig(): feature_map check removed                          : S-bad-config
#   verify-feature-map.cjs readFeatureConfig(): feature_map key ignored                            : S-bad-config, S-real-path
#   verify-cli.cjs featureModule(): masks every error as not_available                             : D3
#   verify-cli.cjs featureModule(): MODULE_NOT_FOUND not handled (crash)                           : D1, D1b
#   verify-cli.cjs cmdVerify(): `verify map` passes [] instead of the remaining args               : D2
#   verify-cli.cjs usage string: `verify feature (` misspelled                                     : D4
#   verify-run.cjs resolveCommands(): a config with feature_verify rejected                        : C3, C3b
#   verify-run.cjs runVerify(): an extra `feature_map` key in the record                           : C2 (golden)
#   fixture-run.sh: the lock isolation (token unset + private A1_VERIFY_LOCK_DIR) removed, suite run as a command of an outer `verify run` : C2 (`lock: "nested"` vs "held"); standalone stays green, so only the nested run proves it
#
# Wave 3 (cases-feature-run/cache/check.sh), measured red 2026-12-02 on a copy of the tree with one production line changed per run:
#   verify-feature-run.cjs failureReason(): `timed_out` rule removed                              : F-timeout
#   verify-feature-run.cjs runEntry(): the single retry (settle's retry callback) replaced by the first record : F-fail, F-flaky, K-9, K-10
#   verify-feature-run.cjs attempt(): reach joined into one `bash -c` string                       : F-meta and 50+ more
#   verify-feature-run.cjs executeEntries(): temp dir not removed in finally                       : F-iso
#   verify-feature-run.cjs executeEntries(): TMPDIR not set per run                                : F-iso, F-flaky
#   verify-run.cjs SUITE_ENV_DROP emptied (snapshot only, Wave 1 file; the group runner is the drop point) : F-iso
#   verify-feature-run.cjs cacheKey(): entry selection left out / map hash left out                : K-5 / K-7
#   verify-feature-run.cjs readFeatureCache(): HEAD sha replaced by a constant                     : K-2, K-3, K-7
#   verify-feature-run.cjs readFeatureCache() / writeFeatureCache(): clean-tree check removed      : K-8 (each)
#   verify-feature-run.cjs writeFeatureCache(): only-all-pass rule removed                         : K-9, K-10, K-11
#   verify-feature-run.cjs runFeatures(): --no-cache still reads / still writes                    : K-3 / K-4
#   verify-feature-run.cjs runFeatures(): unrunnable never fails --all/id; isRunnable ignores `proposed` : F-unrunnable (each)
#   verify-feature-run.cjs selectEntries(): affected selects everything / no base runs nothing     : F-affected, F-overlap / F-nobase
#   verify-feature-cli.cjs spliceFeatureLine(): drops the verify_run line / mergeRecord forgets other features : O-2, O-3, O-5 / O-3
#   verify-feature-check.cjs featureVerifyCheck(): block mode ignored                              : V-1, V-3, V-4, V-5, V-11
#   verify-feature-check.cjs recordCurrent(): staleness check removed                              : V-5
#   verify-feature-check.cjs featureVerifyCheck(): failed-record detection removed                 : V-4, V-6
#   verify-feature-check.cjs affectedEntries(): every entry affected / no base -> none affected    : V-1, V-2, V-4, V-5 / V-11
#   Spy markers: every entry appends its id to a spy file, so "ran / did not run" is a line count (K-2, F-all, F-unrunnable, F-bad).
# PR #158 review round 1, measured red on a git-archive of the pre-fix production tree (A1_FX_TOOLS pointing at it), see the PR notes:
#   verify-feature-check.cjs: map/.a1/verify/** not code for staleness, map_hash unchecked, proposed not demanded, missing map  : V-7, V-9, V-12, V-13
#   verify-feature-run.cjs cleanTree(): a dirty map or .a1/verify/** file still a clean tree                                    : K-7, K-12
#   verify-feature-run.cjs selectEntries(): unmapped changed CLI file does not fall back to all; scope label of one id          : F-fallback, F-scope
#   verify-feature-run.cjs failureReason(): expect.stdout evaluated unbounded                                                    : R-1
#   verify-base.cjs assertSafeOut() absent (both --out writers follow a symlink)                                                 : W-1..W-11
#   verify-map-cli.cjs cmdCheck(): proposed entries not a finding, uncovered not listed                                          : D-proposed, D-uncovered
#   feature-map.json: ten entries whose first probe never loaded the entry's primary module                                      : P-mutation
# PR #158 review round 2, measured red on a git-archive of the round-1 production tree (A1_FX_TOOLS):
#   verify-feature-check.cjs / verify-feature-run.cjs: a changed map file does not make every entry affected                  : V-14, F-mapchanged
#   verify-cli.cjs / verify-feature-cli.cjs: --out validated only at write time (entries/commands already ran)                  : W-12 (both writers)
#   verify-base.cjs isCodeForReuse(): .a1/verify/** not code (tree_clean, reuse)                                                  : C-4
#   feature-map.json: 78 (entry, module) pairs whose module can throw while the entry stays green (round-1 map)                  : P-mutation
# PR #158 review round 3 (load_only), measured red on a git-archive of the round-2 production tree (A1_FX_TOOLS): 19 cases
#   verify-feature-map.cjs: load_only key unknown / not validated                                                             : L-1
#   verify-feature-run.cjs: no load step (a throwing load_only module stays green)                                              : L-2, P-mutation
#   verify-map-cli.cjs: load_only not covered / not listed / dead glob not stale / pruned                                       : L-3
#   verify-feature-run.cjs, verify-feature-cli.cjs: changed load-only files not selected / not named in output and record        : L-4
# Waves 2 and 3 only ADD files named cases-*.sh in this directory; this runner sources them in sorted order.
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"
LIBROOT="$(cd "$(dirname "$TOOLS")/.." && pwd)"   # the tree under test (repo or snapshot) holding _shared/lib
CORPUS="$HERE/corpus"

. "$(cd "$HERE/../lib" && pwd)/tmp.sh" || exit 2
a1_fx_ensure_passwd_home   # inside the outer hull the passwd home is missing (tmpfs over /home); no-op elsewhere (spec 044 family D)
mk_workdir WORK a1-feature-verify

export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0

pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }

g() { local d="$1"; shift; git -C "$d" -c commit.gpgsign=false -c user.name=t -c user.email=t@t "$@"; }

js() { # js <expression over j>: "stmt; expr" form returns the last expression; j = parsed $OUT
  node -e '
    const j=JSON.parse(process.argv[1]); const e=process.argv[2]; const i=e.lastIndexOf("; ");
    const body = i < 0 ? "return (" + e + ")" : e.slice(0, i + 1) + " return (" + e.slice(i + 2) + ")";
    process.stdout.write(String(new Function("j", body)(j)));' "$OUT" "$1" 2>&1; }
check() { # check <label> <js expr over j> <want>   (OUT = last harness output)
  local got; got="$(js "$2")"
  if [[ "$got" == "$3" ]]; then ok "$1"; else bad "$1 (got=$got want=$3; out=$OUT)"; fi
}

# newproj <label> -> $P: plain project dir with .a1/ (no git needed for loader cases)
newproj() { P="$WORK/$1"; a1_fx_rm_tree "${P:?}"; mkdir -p "$P/.a1/verify" "$P/bin"; }
# lm [harness args...] -> OUT: the REAL loader, driven by load-map.cjs
lm() { OUT="$(node "$HERE/load-map.cjs" "$LIBROOT" "$P" "$@" 2>"$WORK/err")"; }
# edit_map <js statements over m (parsed valid map)> -> $P/.a1/verify/feature-map.json
edit_map() {
  node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const f=m.features; new Function("m","f",process.argv[2])(m,f); fs.writeFileSync(process.argv[3], JSON.stringify(m,null,2)+"\n");' \
    "$CORPUS/valid-map.json" "$1" "$P/.a1/verify/feature-map.json"
}
sha() { sha256sum "$1" | cut -d' ' -f1; }

for f in "$HERE"/cases-*.sh; do
  [[ -e "$f" ]] || continue
  . "$f"
done

echo "a1-feature-verify: $pass passed, $fail failed"
[[ $fail -eq 0 ]]

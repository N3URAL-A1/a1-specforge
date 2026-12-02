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
# Waves 2 and 3 only ADD files named cases-*.sh in this directory; this runner sources them in sorted order.
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"
LIBROOT="$(cd "$(dirname "$TOOLS")/.." && pwd)"   # the tree under test (repo or snapshot) holding _shared/lib
CORPUS="$HERE/corpus"

. "$(cd "$HERE/../lib" && pwd)/tmp.sh" || exit 2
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
newproj() { P="$WORK/$1"; rm -rf "${P:?}"; mkdir -p "$P/.a1/verify" "$P/bin"; }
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

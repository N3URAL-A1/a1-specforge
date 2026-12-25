# Sourced by run-tests.sh: .a1/verify.json is read as a regular file only, from commits and from the worktree
# (verify-config-file.cjs). Uses newproj, seal, cfg, stub, vrun, check, js, g, ok, bad. Not named run*.sh on purpose.
#
# Red-making changes (re-inserted in a throwaway copy):
#   product change undone (every reader back to git show / a following stat) -> CF1-CF9, CF4b, CF12b, CF14*, CF15-CF18
#   verify-config-file.cjs: entryId() mode check off, failing lookup reads as empty,
#     lstatOrNull() follows links (measured together)                    -> CF1-CF9, CF4b, CF12b, CF14c, CF14d, CF15-CF18
#   committedConfigDigest() / baseSettings() / verifyConfigAt() back to git show -> CF16 / CF17 / CF18
#   CF10-CF13, CF14, CF14b are controls (behaviour of regular files and absent entries).

cf_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
cf_pkg() { printf '{"scripts":{"test":"node -e 0"}}\n' > "$P/package.json"; }
cf_link() { ln -sfn "$2" "$P/$1"; } # <name> <link text>
cf_refused() { # <label> [vrun args...]: exit 2 bad_config naming the file and the commit or the worktree
  local label="$1"; shift
  vrun "$P" "$@"
  if [[ "$RC" -eq 2 && "$(printf '%s%s' "$OUT" "$ERR" | grep -cE 'bad_config.*\.a1(/verify\.json)? (at [0-9a-f]{12}|in the worktree) ')" -ge 1 ]]; then ok "$label"; else bad "$label (rc=$RC out=$OUT err=$ERR)"; fi
}
cf_pass() { local label="$1" want="$2"; shift 2; vrun "$P" "$@"; if [[ "$RC|$(js 'j.verdict+"/"+j.commands.map(c=>c.id).join()')" == "0|pass/$want" ]]; then ok "$label"; else bad "$label (rc=$RC out=$OUT err=$ERR)"; fi; }
CF_CFG='{"commands":[{"id":"unit","argv":["true"]}]}'
CF_NEW='{"commands":[{"id":"other","argv":["true"]}]}'

# committed entries
newproj cf1; cfg "$CF_CFG"; seal; printf '%s\n' "$CF_NEW" > "$P/.a1/$CF_CFG"; cf_link .a1/verify.json "$CF_CFG"; cf_commit head
cf_refused "CF1 head, --base: read as a regular file only" --base main
newproj cf2; cf_pkg; seal; printf '%s\n' "$CF_NEW" > "$P/.a1/null"; cf_link .a1/verify.json null; cf_commit head
cf_refused "CF2 head, none on the base: read as a regular file only" --base main
newproj cf3; cfg '{"commands":[{"id":"unit","argv":["true"]}],"flaky_base":["a"]}'; seal; mv "$P/.a1/verify.json" "$P/.a1/real.json"; cf_link .a1/verify.json real.json; cf_commit head
cf_refused "CF3 head, regular on the base: read as a regular file only" --base main
newproj cf4; cf_pkg; a1_fx_rm_tree "$P/.a1"; seal; mkdir "$P/kept"; printf '%s\n' "$CF_NEW" > "$P/kept/verify.json"; cf_link .a1 kept; cf_commit head
cf_refused "CF4 head, folder part: .a1 has to be a real folder" --base main
newproj cf4b; cf_pkg; a1_fx_rm_tree "$P/.a1"; printf 'x\n' > "$P/.a1"; seal; a1_fx_rm_tree "$P/.a1"; printf 'y\n' >> "$P/README.md"; cf_commit head
cf_refused "CF4b base: .a1 has to be a real folder" --base main
newproj cf5; cf_pkg; seal; g "$P" update-index --add --cacheinfo "160000,$(g "$P" rev-parse HEAD),.a1/verify.json"; g "$P" commit -q -m head
cf_refused "CF5 head, submodule entry: refused" --base main
newproj cf6; cf_pkg; cf_link .a1/verify.json nowhere; seal
cf_refused "CF6 base, without --base: read as a regular file only"

# worktree entries (nothing committed beyond a regular base)
newproj cf7; cf_pkg; seal; cf_link .a1/verify.json nowhere
cf_refused "CF7 worktree, without --base: read as a regular file only"
newproj cf8; cf_pkg; seal; printf '%s\n' "$CF_NEW" > "$P/.a1/real.json"; cf_link .a1/verify.json real.json
cf_refused "CF8 worktree, second shape: read as a regular file only"
newproj cf9; cf_pkg; a1_fx_rm_tree "$P/.a1"; seal; mkdir "$P/kept"; printf '%s\n' "$CF_NEW" > "$P/kept/verify.json"; cf_link .a1 kept
cf_refused "CF9 worktree, folder part: .a1 has to be a real folder"

# counter cases
newproj cf10; cfg "$CF_CFG"; chmod +x "$P/.a1/verify.json"; seal; printf 'x\n' >> "$P/README.md"; cf_commit head
cf_pass "CF10 mode 100755 is a regular file" unit --base main
newproj cf11; cf_pkg; a1_fx_rm_tree "$P/.a1"; seal; printf 'x\n' >> "$P/README.md"; cf_commit head
cf_pass "CF11 no .a1 at all: the detected command" "npm run test" --base main
newproj cf12; mkdir -p "$P/sub/.a1"; printf '%s\n' "$CF_CFG" > "$P/sub/.a1/verify.json"; seal
CF_ROOT="$P"; P="$CF_ROOT/sub"; cf_pass "CF12 project in a subfolder: its regular config is read" unit
cf_link .a1/verify.json nowhere; cf_refused "CF12b project in a subfolder: read as a regular file only"
newproj cf13; cfg "$CF_CFG"; seal; cfg "$CF_NEW"; cf_commit head; vrun "$P" --base main
CF_FP="$(js 'j.config_changed.fingerprint')"
(cd "$P" && node "$TOOLS" disposition add --kind config_change --fingerprint "$CF_FP" --reason fixture --by fx >/dev/null 2>&1) || bad "CF13 add"
(cd "$P" && node "$TOOLS" disposition review "$CF_FP" --verdict upheld --reason fixture --by reviewer >/dev/null 2>&1) || bad "CF13 review"
cf_commit approval; cf_pass "CF13 a regular change with an upheld approval passes" unit --base main

# the module itself
cf_unit() { node -e 'const m=require(process.argv[1]);try{console.log(String(m.configTextAt(process.argv[2],process.argv[3],process.argv[4]||"")).trim())}catch(e){console.log(e.reason)}' "$REPO_ROOT/_shared/lib/verify-config-file.cjs" "$P" "$@"; }
cf_is() { [[ "$2" == "$3" ]] && ok "$1" || bad "$1 (expected '$2', got '$3')"; }
newproj cf14; cfg "$CF_CFG"; mkdir -p "$P/sub/.a1"; printf '%s\n' "$CF_NEW" > "$P/sub/.a1/verify.json"; seal
CF_SHA="$(g "$P" rev-parse HEAD)"
cf_is "CF14 a tree prefix reads that folder's file" "$CF_NEW" "$(cf_unit "$CF_SHA" sub/)"
cf_is "CF14b an absent entry is null" "null" "$(cf_unit "$CF_SHA" none/)"
cf_is "CF14c a failing tree lookup is git_failed, never absent" "git_failed" "$(cf_unit 0000000000000000000000000000000000000000)"
CF_OID="$(g "$P" rev-parse HEAD:.a1/verify.json)"; chmod 000 "$P/.git/objects/${CF_OID:0:2}/${CF_OID:2}"
CF_GOT="$(cf_unit "$CF_SHA")"
[[ "$CF_GOT" == git_failed || "$(id -u)" == 0 ]] && ok "CF14d an unreadable blob is git_failed, never absent" || bad "CF14d ($CF_GOT)"

# the other readers keep their error behaviour and never use the content of a refused entry
newproj cf15; cfg "$CF_CFG"; seal; mv "$P/.a1/verify.json" "$P/.a1/real.json"; cf_link .a1/verify.json real.json
for cf_sub in "affected-map --check" "map check"; do
  OUT="$(cd "$P" && node "$TOOLS" verify $cf_sub --project "$P" 2>"$WORK/err")"; RC=$?
  [[ "$RC" -eq 2 && "$(printf '%s%s' "$OUT" "$(cat "$WORK/err")" | grep -c 'bad_config')" -ge 1 ]] && ok "CF15 verify $cf_sub: read as a regular file only" || bad "CF15 verify $cf_sub (rc=$RC out=$OUT)"
done
cf_commit link; CF_SHA="$(g "$P" rev-parse HEAD)"
CF_GOT="$(node -e 'const m=require(process.argv[1]);process.stdout.write(String(m.committedConfigDigest(process.argv[2],process.argv[3],"")))' "$REPO_ROOT/_shared/lib/verify-reuse.cjs" "$P" "$CF_SHA")"
cf_is "CF16 verify reuse: a refused entry has no digest, so no report matches it" "null" "$CF_GOT"
CF_GOT="$(node -e 'const m=require(process.argv[1]);const s=m.baseSettings(process.argv[2],process.argv[3]);process.stdout.write(JSON.stringify(s))' "$REPO_ROOT/_shared/lib/verify-parallel.cjs" "$P" "$CF_SHA" 2>&1 | grep -o 'bad_config' | head -1)"
cf_is "CF17 parallel settings: a refused base entry is bad_config" "bad_config" "$CF_GOT"

newproj cf18; cfg "$CF_CFG"; seal; printf '%s\n' "$CF_NEW" > "$P/.a1/$CF_NEW"; cf_link .a1/verify.json "$CF_NEW"
CF_FP="$(node -e 'console.log(require(process.argv[1]).configChange(JSON.parse(process.argv[2]),JSON.parse(process.argv[3])).fingerprint)' "$REPO_ROOT/_shared/lib/verify-base.cjs" "$CF_CFG" "$CF_NEW")"
(cd "$P" && node "$TOOLS" disposition add --kind config_change --fingerprint "$CF_FP" --reason fixture --by fx >/dev/null 2>&1) || bad "CF18 add"
cf_commit head
OUT="$(cd "$P" && node "$TOOLS" disposition stale --base main --project "$P" 2>"$WORK/err")"; RC=$?
check "CF18 disposition stale: a refused entry is unevaluated" 0 'j.entries[0].status+"/"+j.entries[0].reason' "unevaluated/needs_verify_run"

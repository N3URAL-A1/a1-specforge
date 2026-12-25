# Sourced by run-tests.sh: .a1/verify.json is read as a regular file only, from commits and from the worktree
# (verify-config-file.cjs). Uses newproj, seal, cfg, stub, vrun, check, js, g, ok, bad. Not named run*.sh on purpose.
#
# Red-making changes (re-inserted in a throwaway copy, each measured alone):
#   entryId(): mode check removed                                          -> CF1-CF3, CF4b, CF5, CF16-CF18
#   configTextOnDisk(): type checks removed                                -> CF7-CF9, CF12b, CF15
#   both together                                                          -> also CF4, CF6
#   gitOut(): a failing lookup reads as empty                              -> CF14c, CF14d
#   readProjectConfig(): a null config accepted                            -> CF19
#   attribute check of the commit reader removed                           -> CF20, CF20b
#   failed attribute lookup accepted                                       -> CF23
#   readability check of the committed .gitattributes removed              -> CF25
#   attribute check of the worktree reader removed                         -> CF22
#   the wording of git 2.56 for a .git file that leads nowhere removed     -> CF27
#   every failed worktree lookup taken as "no repository"                  -> CF28
#   CF10-CF13, CF14, CF14b, CF21, CF24 are controls; CF26 goes red with the lookup done in the clone itself.

cf_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
cf_pkg() { printf '{"scripts":{"test":"node -e 0"}}\n' > "$P/package.json"; }
cf_link() { ln -sfn "$2" "$P/$1"; } # <name> <link text>
cf_plain() { a1_fx_rm_tree "$P/.a1/verify.json"; printf '%s\n' "$CF_NEW" > "$P/.a1/verify.json"; } # regular again, so only the commit reader can refuse
cf_refused() { # <label> [vrun args...]: exit 2 bad_config naming the file and the commit or the worktree
  local label="$1"; shift
  vrun "$P" "$@"
  if [[ "$RC" -eq 2 && "$(printf '%s%s' "$OUT" "$ERR" | grep -cE 'bad_config.*\.a1(/verify\.json)? (at [0-9a-f]{12}|in the worktree) ')" -ge 1 ]]; then ok "$label"; else bad "$label (rc=$RC out=$OUT err=$ERR)"; fi
}
cf_pass() { local label="$1" want="$2"; shift 2; vrun "$P" "$@"; if [[ "$RC|$(js 'j.verdict+"/"+j.commands.map(c=>c.id).join()')" == "0|pass/$want" ]]; then ok "$label"; else bad "$label (rc=$RC out=$OUT err=$ERR)"; fi; }
CF_CFG='{"commands":[{"id":"unit","argv":["true"]}]}'
CF_NEW='{"commands":[{"id":"other","argv":["true"]}]}'

# committed entries
newproj cf1; cfg "$CF_CFG"; seal; printf '%s\n' "$CF_NEW" > "$P/.a1/real.json"; cf_link .a1/verify.json real.json; cf_commit head; cf_plain
cf_refused "CF1 head, --base: read as a regular file only" --base main
newproj cf2; cf_pkg; seal; printf '%s\n' "$CF_NEW" > "$P/.a1/real.json"; cf_link .a1/verify.json real.json; cf_commit head; cf_plain
cf_refused "CF2 head, none on the base: read as a regular file only" --base main
newproj cf3; cfg '{"commands":[{"id":"unit","argv":["true"]}],"flaky_base":["a"]}'; seal; mv "$P/.a1/verify.json" "$P/.a1/real.json"; cf_link .a1/verify.json real.json; cf_commit head; cf_plain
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

newproj cf19; cfg "$CF_CFG"; seal; cfg null
OUT="$(cd "$P" && node "$TOOLS" verify map check --project "$P" 2>"$WORK/err")"; RC=$?
check "CF19 a config that is the literal null is not 'no config'" 2 'j.error+"/"+j.message' "bad_config/.a1/verify.json must be an object"

# content attributes: the head commits one, the uncommitted .gitattributes is empty, so only the commit reader can refuse
cf_attr() { printf '%s\n' "$1" > "$P/.gitattributes"; }
cf_at() { # <label> [vrun args...]: refused by the commit reader
  local label="$1"; shift
  vrun "$P" "$@"
  if [[ "$RC" -eq 2 && "$(printf '%s%s' "$OUT" "$ERR" | grep -cE 'bad_config.*\.a1/verify\.json at [0-9a-f]{12} has the attribute')" -ge 1 ]]; then ok "$label"; else bad "$label (rc=$RC out=$OUT err=$ERR)"; fi
}
cf_n=0
for cf_a in working-tree-encoding=UTF-8 filter=any ident; do
  cf_n=$((cf_n + 1))
  newproj "cf20$cf_n"; cfg "$CF_CFG"; seal; cf_attr ".a1/verify.json $cf_a"; cf_commit head; cf_attr ""
  cf_at "CF20 $cf_a on the head commit: refused with --base" --base main
  newproj "cf20b$cf_n"; cfg "$CF_CFG"; cf_attr ".a1/verify.json $cf_a"; seal; cf_attr ""; cf_commit head
  cf_at "CF20b $cf_a on the base commit: refused with --base" --base main
done
cf_n=0
for cf_a in ".a1/verify.json eol=crlf" ".a1/verify.json text" ".a1/verify.json -filter -ident" "README.md ident"; do
  cf_n=$((cf_n + 1))
  newproj "cf21$cf_n"; cfg "$CF_CFG"; seal; cf_attr "$cf_a"; cf_commit head
  cf_pass "CF21 allowed: $cf_a" unit --base main
done

newproj cf25; cfg "$CF_CFG"; cf_attr ".a1/verify.json ident"; seal
CF_SHA="$(g "$P" rev-parse HEAD)"; CF_OID="$(g "$P" rev-parse HEAD:.gitattributes)"; mv "$P/.git/objects/${CF_OID:0:2}/${CF_OID:2}" "$WORK/cf25-blob"
cf_is "CF25 an unreadable committed .gitattributes is git_failed, never 'no attributes'" "git_failed" "$(cf_unit "$CF_SHA")"

newproj cf26; cfg "$CF_CFG"; seal; printf '.a1/verify.json filter=any\n' > "$P/.git/info/attributes"
cf_is "CF26 the commit reader takes the attributes of the commit, not of this clone" "$CF_CFG" "$(cf_unit "$(g "$P" rev-parse HEAD)")"

newproj cf22; cfg "$CF_CFG"; seal; cf_attr ".a1/verify.json ident"
vrun "$P"
if [[ "$RC" -eq 2 && "$(printf '%s%s' "$OUT" "$ERR" | grep -c 'bad_config.*\.a1/verify\.json in the worktree has the attribute')" -ge 1 && "$(printf '%s%s' "$OUT" "$ERR" | grep -cF "$WORK")" -eq 0 ]]; then ok "CF22 worktree: refused without --base, no host path in the text"; else bad "CF22 (rc=$RC out=$OUT err=$ERR)"; fi

newproj cf23; cfg "$CF_CFG"; seal
CF_GOT="$(node -e 'const m=require(process.argv[1]);try{m.configTextAt(process.argv[2],process.argv[3],"",undefined,()=>null);console.log("read")}catch(e){console.log(e.reason)}' "$REPO_ROOT/_shared/lib/verify-config-file.cjs" "$P" "$(g "$P" rev-parse HEAD)")"
cf_is "CF23 a failing attribute lookup is git_failed" "git_failed" "$CF_GOT"
mkdir -p "$WORK/cf24/.a1"; printf '%s\n' "$CF_CFG" > "$WORK/cf24/.a1/verify.json"; printf '.a1/verify.json ident\n' > "$WORK/cf24/.gitattributes"
CF_GOT="$(GIT_CEILING_DIRECTORIES="$WORK" node -e 'process.stdout.write(require(process.argv[1]).configTextOnDisk(process.argv[2]).trim())' "$REPO_ROOT/_shared/lib/verify-config-file.cjs" "$WORK/cf24" 2>&1)"
cf_is "CF24 outside a repository there is no attribute to refuse" "$CF_CFG" "$CF_GOT"

# The words of git differ between versions, so a stand-in git gives them here (exit 128, one line on stderr).
mkdir -p "$WORK/cf27bin" "$WORK/cf27/.a1"; printf '%s\n' "$CF_CFG" > "$WORK/cf27/.a1/verify.json"
printf '#!/bin/sh\nprintf "%%s\\n" "$CF_SAYS" >&2\nexit 128\n' > "$WORK/cf27bin/git"; chmod +x "$WORK/cf27bin/git"
cf_says() { CF_SAYS="$1" PATH="$WORK/cf27bin:$PATH" node -e 'try{console.log(require(process.argv[1]).configTextOnDisk(process.argv[2]).trim())}catch(e){console.log(e.reason)}' "$REPO_ROOT/_shared/lib/verify-config-file.cjs" "$WORK/cf27"; }
cf_is "CF27 a .git file that leads nowhere, words of git 2.56: like outside a repository" "$CF_CFG" "$(cf_says 'fatal: gitfile does not point to a valid repository: /x/.git')"
cf_is "CF27b the same, words of git 2.53" "$CF_CFG" "$(cf_says 'fatal: not a git repository: /x/nope')"
cf_is "CF28 any other failure of the lookup stays git_failed" "git_failed/git_failed" "$(cf_says "fatal: detected dubious ownership in repository at '/x'")/$(cf_says 'fatal: unable to read tree')"

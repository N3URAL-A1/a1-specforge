# Sourced by run-tests.sh: detection files are read as regular files only (verify-detect-file.cjs). Uses newproj, seal, cfg, stub,
# vrun, js, g, ok, bad. Not named run*.sh on purpose.
#
# Red-making changes (re-inserted in a throwaway copy):
#   gitSource reads with git show / cat-file -e again (product change undone) -> DF1, DF2, DF3, DF4, DF5, DF7, DF9b
#   detectionBlob(): mode check removed                                      -> DF1, DF2, DF3, DF4, DF5, DF7, DF9b
#   REGULAR_MODES without 100755                                             -> DF6
#   gitOut(): a failing git call returns '' instead of git_failed            -> DF8, DF8b
#   DF9a is a control (unchanged behaviour), no mutation turns it red.

df_pkg() { printf '{"scripts":{"test":"%s"}}\n' "$1" > "$P/package.json"; }
df_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
df_link() { ln -sfn "$2" "$P/$1"; } # <name> <link text>
df_new() { newproj "$1"; df_pkg "node -e 0"; }
df_refused() { # <label> <file name the message has to carry>
  vrun "$P" --base main
  if [[ "$RC" -eq 2 && "$(printf '%s%s' "$OUT" "$ERR" | grep -c "bad_config.*$2 at [0-9a-f]\{12\} is not a regular file")" -ge 1 ]]; then ok "$1"; else bad "$1 (rc=$RC out=$OUT err=$ERR)"; fi
}
df_pass() { vrun "$P" --base main; if [[ "$RC|$(js 'j.verdict+"/"+j.commands.map(c=>c.id).join()')" == "0|pass/$2" ]]; then ok "$1"; else bad "$1 (rc=$RC out=$OUT err=$ERR)"; fi; }
DF_OLD='{"scripts":{"test":"node -e 0"}}'

df_new df1; seal; df_pkg true > /dev/null; mv "$P/package.json" "$P/$DF_OLD"; df_link package.json "$DF_OLD"; df_commit head
df_refused "DF1 head: package.json is a link entry: exit 2 bad_config naming file and commit" package.json
df_new df2; seal; df_link yarn.lock package.json; df_commit head
df_refused "DF2 head: a lockfile that is a link entry is refused too" yarn.lock
newproj df3; printf '[pytest]\n' > "$P/real.ini"; df_link pytest.ini real.ini; seal
df_refused "DF3 base: a pytest file that is a link entry is refused" pytest.ini
df_new df4; seal; mv "$P/package.json" "$P/kept.json"; mkdir "$P/package.json"; printf 'x\n' > "$P/package.json/file"; df_commit head
df_refused "DF4 head: a folder named package.json" package.json
df_new df5; seal; g "$P" rm -q --cached package.json; g "$P" update-index --add --cacheinfo "160000,$(g "$P" rev-parse HEAD),package.json"; g "$P" commit -q -m head
df_refused "DF5 head: a submodule entry named package.json" package.json

df_new df6; chmod +x "$P/package.json"; seal; printf 'x\n' >> "$P/README.md"; df_commit head
df_pass "DF6 mode 100755 is a regular file: same run as before; an absent lockfile stays absent (npm)" "npm run test"

# a base with such an entry stops the run also for a repairing head
newproj df7; printf '{"scripts":{"test":"node -e 0"}}\n' > "$P/$DF_OLD"; df_link package.json "$DF_OLD"; seal
df_link package.json real.json; mv "$P/package.json" "$P/old-link"; df_pkg "node -e 0"; df_commit repair
df_refused "DF7 base: link entry, head repairs it: still exit 2" package.json

df_unit() { node -e 'const d=require(process.argv[1]);try{console.log(String(d.detectionText(process.argv[2],process.argv[3],process.argv[4])))}catch(e){console.log(e.reason)}' "$REPO_ROOT/_shared/lib/verify-detect-file.cjs" "$P" "$1" "$2"; }
df_new df8; seal
got="$(df_unit 0000000000000000000000000000000000000000 package.json)"
[[ "$got" == git_failed ]] && ok "DF8 a failing tree lookup is git_failed, never absent" || bad "DF8 ($got)"
OID="$(g "$P" rev-parse HEAD:package.json)"; chmod 000 "$P/.git/objects/${OID:0:2}/${OID:2}"
got="$(df_unit "$(g "$P" rev-parse HEAD)" package.json)"
[[ "$got" == git_failed || "$(id -u)" == 0 ]] && ok "DF8b an unreadable blob is git_failed, never absent" || bad "DF8b ($got)"

# own commands in verify.json: the detection files are read only once the head takes its commands from the detection
df_new df9; cfg '{"commands":[{"id":"unit","argv":["true"]}]}'; df_link yarn.lock package.json; seal
df_pass "DF9a own commands in verify.json: detection files are not read" unit
cfg '{"timeout_ms":600000}'; df_commit drop-commands
df_refused "DF9b the head takes its commands from the detection: the entry at the merge-base is exit 2 bad_config" yarn.lock

# Sourced by run-tests.sh (section I, after I8): I9a..I9m, the own-output allow-list and the status parse of _shared/lib/pr-merge-guards.cjs.
# Uses the suite helpers: expect, g, mc, js, reasons, new_pr, REPO_ROOT. Not named run*.sh on purpose (split out to keep run-tests.sh under 800 lines).
#
# I9 (fix merge-guards-rename-origin-hidden, review SEC-R2-1): the own-output allow-list applies to the WHOLE status entry. A rename/copy is
# own output only when target AND origin are; a rename of a tracked file onto an own-output path deletes it from the tree and stays dirty.
# Mutant arms (a copy of _shared with one change; the named labels must go red):
#   origin of a rename not kept / not judged                      -> I9a, I9b, I9c, I9k
#   statusEntries regex /[RC]/ narrowed to xy[0] only             -> I9l
#   parseStatus: `return null` -> `continue` (rename w/o origin)  -> I9m
#   parseStatus: `return null` -> `continue` (short record)       -> I9m
I9_ODD_NAME=$'src/a b \xc3\xa9.js'; I9_NL_NAME=$'src/n\nl.js'
i9_repo() { # new_pr plus tracked files: src/b.js, odd names, a tracked own-output gate-log (the legit-rename origin); no exclude lines
  new_pr "$1" 0 0; mkdir -p "$P/.a1/phases/p" "$P/.a1/phases/q" "$P/.a1/phases/r" "$P/.a1/verify-cache" "$P/.a1-review"
  printf 'b\n' > "$P/src/b.js"; printf 'odd\n' > "$P/$I9_ODD_NAME"; printf 'nl\n' > "$P/$I9_NL_NAME"; printf '{}\n' > "$P/.a1/phases/p/gate-log.jsonl"
  g "$P" add -A; g "$P" add -f .a1/phases/p/gate-log.jsonl; g "$P" commit -q -m i9; : > "$P/.git/info/exclude"
}
i9_codes() { g "$P" status --porcelain --untracked-files=all | cut -c1-2 | tr '\n' ','; }
i9_dirty() { js 'j.reasons.filter(r=>r.cause==="dirty_tree").map(r=>r.paths.slice().sort().join("|")).join(";")'; }
i9_has() { js "j.reasons.some(r=>r.cause==='dirty_tree'&&r.paths.some(p=>$1))"; }
i9_repo i9a; mkdir -p "$P/.a1/phases/p"
g "$P" mv src/app.js .a1/phases/p/review-rows.jsonl; g "$P" mv src/b.js .a1/phases/q/gate-log.jsonl; mc
expect "I9a premise: two staged renames (R ,R ,)" "R ,R ," "$(i9_codes)"
expect "I9a minimal input: two renames out of src/ onto own-output paths: exit 1 head_mismatch, origins AND targets named" "1|head_mismatch|.a1/phases/p/review-rows.jsonl|.a1/phases/q/gate-log.jsonl|src/app.js|src/b.js" "$RC|$(reasons)|$(i9_dirty)"
for T in .a1/verify-cache/x.json .a1/phases/r/gate-log.jsonl .a1/phases/r/review-rows.jsonl .a1-review/x.md; do
  i9_repo i9b; g "$P" mv src/b.js "$T"; mc
  expect "I9b rename src/b.js onto own-output target $T: exit 1, origin src/b.js dirty" "1|true" "$RC|$(i9_has 'p==="src/b.js"')"
done
i9_repo i9c; g "$P" mv src/app.js .a1/phases/p/review-rows.jsonl; printf 'more\n' >> "$P/.a1/phases/p/review-rows.jsonl"; mc
expect "I9c premise: rename plus worktree modification (RM)" "RM," "$(i9_codes)"
expect "I9c RM onto an own-output path: exit 1, origin src/app.js dirty" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
# I9d is a REGRESSION GUARD, not a red-then-green case: git emits C only when the origin is itself modified, and then the origin shows up as its own
# M entry, so the behavioural assertion also passes before the fix. The statusEntries unit assertion below is what pins the copy entry (target AND origin).
i9_repo i9d; g "$P" config status.renames copies; cp "$P/src/app.js" "$P/.a1/phases/q/review-rows.jsonl"; printf 'module.exports = 9;\n' > "$P/src/app.js"; g "$P" add -A -f .a1/phases/q/review-rows.jsonl src/app.js; PRE="$(i9_codes)"; mc
expect "I9d premise: the status lists a copy and the modified origin (C ,M ,)" "C ,M ," "$PRE"
expect "I9d regression guard: copy of a modified file onto an own-output path: exit 1, origin src/app.js dirty" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
expect "I9d the real statusEntries keeps target AND origin of the copy entry" "C |.a1/phases/q/review-rows.jsonl,src/app.js" "$(cd "$P" && node -e 'const G=require(process.argv[1]);const e=G.statusEntries(process.argv[2]).find(x=>x.xy[0]==="C");console.log(e.xy+"|"+e.paths.join(","))' "$REPO_ROOT/_shared/lib/pr-merge-guards.cjs" "$P")"
i9_repo i9e; rm "$P/src/app.js"; printf '{}\n' > "$P/.a1/phases/p/review-rows.jsonl"; PRE="$(i9_codes)"; mc
expect "I9e premise: unstaged delete plus an untracked own-output file ( D,??,)" " D,??," "$PRE"
expect "I9e a tracked file deleted next to an untracked own-output file stays dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9f; g "$P" rm -q src/app.js; printf '{}\n' > "$P/.a1/phases/r/review-rows.jsonl"; PRE="$(i9_codes)"; mc
expect "I9f premise: staged delete plus an untracked own-output file (D ,??,)" "D ,??," "$PRE"
expect "I9f staged delete next to an untracked own-output file stays dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9g; rm "$P/src/app.js"; ln -s src/b.js "$P/src/app.js"; mc
expect "I9g premise: type change ( T,)" " T," "$(i9_codes)"
expect "I9g type change of a tracked file is dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9h; S1="$(g "$P" rev-parse HEAD:src/app.js)"; S3="$(printf 'theirs\n' | g "$P" hash-object -w --stdin)"
printf '0 0000000000000000000000000000000000000000\tsrc/app.js\n100644 %s 1\tsrc/app.js\n100644 %s 2\tsrc/app.js\n100644 %s 3\tsrc/app.js\n' "$S1" "$S1" "$S3" | g "$P" update-index --index-info; mc
expect "I9h premise: unmerged entry (UU,)" "UU," "$(i9_codes)"
expect "I9h an unmerged path is dirty: exit 1, src/app.js named" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
i9_repo i9i; g "$P" mv .a1/phases/p/gate-log.jsonl .a1/phases/q/review-rows.jsonl; mc
expect "I9i legit: a rename from one own-output path to another stays clean: exit 0, no reasons" "0|0" "$RC|$(js 'j.reasons.length')"
i9_repo i9j; g "$P" mv .a1/phases/p/gate-log.jsonl src/moved.js; mc
expect "I9j a rename from own output to a non-own path is dirty at the target: exit 1, src/moved.js named" "1|true" "$RC|$(i9_has 'p==="src/moved.js"')"
i9_repo i9k; g "$P" mv "$I9_ODD_NAME" .a1/verify-cache/odd.json; g "$P" mv "$I9_NL_NAME" .a1-review/nl.md; mc
expect "I9k renames out of a name with a space plus non-ASCII and out of a name with a newline: exit 1, both origins named" "1|true|true" "$RC|$(i9_has 'p.startsWith("src/a b ")')|$(i9_has 'p.startsWith("src/n")')"
# I9l: the Y-position rename ( R, intent-to-add form) is reachable with real git: the file moved by plain mv, the target added with `add -N`.
i9_repo i9l; mv "$P/src/app.js" "$P/.a1/phases/p/review-rows.jsonl"; g "$P" add -N .a1/phases/p/review-rows.jsonl; PRE="$(i9_codes)"; mc
expect "I9l premise: the real status code is the Y-position rename ( R,)" " R," "$PRE"
expect "I9l intent-to-add rename onto an own-output path: exit 1, origin src/app.js named dirty" "1|true" "$RC|$(i9_has 'p==="src/app.js"')"
# I9m: the pure parse (the seam under statusEntries). Malformed input is null (never a silent skip); valid input still parses, rename origin included.
i9_parse() { node -e 'const G=require(process.argv[1]);const r=G.parseStatus(process.argv[2].replace(/\\0/g,"\0"));console.log(r===null?"null":r.map(e=>e.xy+":"+e.paths.join(",")).join(";"))' "$REPO_ROOT/_shared/lib/pr-merge-guards.cjs" "$1" 2>&1; }
expect "I9m a rename record without its origin token is null" "null" "$(i9_parse 'R  a\0')"
expect "I9m a short record is null" "null" "$(i9_parse 'M\0')"
expect "I9m valid input parses: rename with origin, Y-position rename, plain entry" "R :b,a; R:d,c; M:e" "$(i9_parse 'R  b\0a\0 R d\0c\0 M e\0')"
expect "I9m the empty status parses to no entries" "" "$(i9_parse '')"

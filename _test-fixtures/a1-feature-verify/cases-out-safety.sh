# shellcheck shell=bash
# Cases W-* (--out target safety, PR #158 review SEC-2) and R-*/F-fallback/F-scope (selection and regex bound, M4 and MINOR).
# Sourced by run-tests.sh. W: both writers (`verify feature --out`, `verify run --out`) refuse a symlink, a non-regular file and a
# path whose realpath leaves the project, with exit 2 and the target byte-unchanged. The target of the symlink is a file OUTSIDE
# the project; before the fix the writer followed the link and wrote (and, for verify feature, first read) it.
. "$HERE/cases-feature-0lib.sh"
ST='j.features.map(f=>f.id+":"+f.status).join(",")'

# w_setup <label>: P = repo with a map (alpha), OUTSIDE = a dir outside the project holding victim.md with known content
w_setup() {
  frepo "$1"
  fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
  OUTSIDE="$WORK/$1-outside"; a1_fx_rm_tree "${OUTSIDE:?}"; mkdir -p "$OUTSIDE"
  printf -- '---\nverdict: PASS\n---\nvictim body\n' > "$OUTSIDE/victim.md"; cp "$OUTSIDE/victim.md" "$OUTSIDE/victim.orig"
}
w_unchanged() { cmp -s "$OUTSIDE/victim.md" "$OUTSIDE/victim.orig"; }

# verify feature --out
w_setup wf
ln -s "$OUTSIDE/victim.md" "$P/link.md"
vf --all --out "$P/link.md" --no-cache
check "W-1 feature --out through a symlink to an outside file: exit 2 naming the symlink" "$RC+'|'+j.error+'|'+/symlink/.test(j.message)" "2|usage|true"
w_unchanged && [[ -L "$P/link.md" ]] && ok "W-1 the symlink target is byte-unchanged and the link is still a link" || bad "W-1 target changed or link replaced"
ln -s "$P/src/a.txt" "$P/inlink.md"; cp "$P/src/a.txt" "$WORK/a.orig"
vf --all --out "$P/inlink.md" --no-cache
[[ "$RC" == 2 && -L "$P/inlink.md" ]] && cmp -s "$P/src/a.txt" "$WORK/a.orig" && ok "W-2 a symlink to a file INSIDE the project is refused too, its target unchanged" || bad "W-2 rc=$RC"
mkdir "$P/adir"; vf --all --out "$P/adir" --no-cache
check "W-3 a directory as --out: exit 2" "$RC+'|'+/regular file/.test(j.message)" "2|true"
mkfifo "$P/fifo.md"; OUT="$(cd "$P" && perl -e 'alarm 20; exec @ARGV' node "$TOOLS" verify feature --all --out "$P/fifo.md" --no-cache 2>/dev/null)"; RC=$?   # a regression would block on open(): perl alarm turns it into rc 142
check "W-3 a FIFO as --out: exit 2, not opened (a hang is rc 142)" "$RC+'|'+/regular file/.test(j.message)" "2|true"
ln -s "$OUTSIDE" "$P/linkdir"; vf --all --out "$P/linkdir/new.md" --no-cache
[[ "$RC" == 2 && ! -e "$OUTSIDE/new.md" ]] && ok "W-4 a path through a symlinked directory that leaves the project: exit 2, nothing created outside" || bad "W-4 rc=$RC outside: $(ls "$OUTSIDE")"
vf --all --out "$OUTSIDE/fresh.md" --no-cache
[[ "$RC" == 2 && ! -e "$OUTSIDE/fresh.md" ]] && ok "W-5 a plain path outside the project is refused by verify feature (realpath outside the root)" || bad "W-5 rc=$RC"
vf --all --out "$P/ok.md" --no-cache
[[ "$RC" == 0 && -f "$P/ok.md" && ! -L "$P/ok.md" ]] && ok "W-6 control: a regular new file inside the project is written (exit 0)" || bad "W-6 rc=$RC"
vf --all --out "$P/ok.md" --no-cache
[[ "$RC" == 0 ]] && ok "W-6 control: an existing regular file is updated in place" || bad "W-6 rewrite rc=$RC"

# verify run --out (writeOut), end to end through the CLI
w_run() { OUT="$(cd "$P" && A1_VERIFY_LOCK_DIR="$WORK/vlock-w" node "$TOOLS" verify run --project "$P" --phase fx --no-cache "$@" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
mkdir -p "$WORK/vlock-w"
w_setup wr
mkdir -p "$P/bin"; printf '#!/usr/bin/env bash\nexit 0\n' > "$P/bin/ok"; chmod +x "$P/bin/ok"; cp "$CORPUS/verify.json" "$P/.a1/verify.json"
g "$P" add -A; g "$P" commit -q -m cfg
w_run --out "$P/.a1/V.md"
[[ "$RC" == 0 && -f "$P/.a1/V.md" ]] && ok "W-7 control: verify run --out into the project works (exit 0)" || bad "W-7 control rc=$RC out=$OUT err=$ERR"
ln -s "$OUTSIDE/victim.md" "$P/.a1/link.md"
w_run --out "$P/.a1/link.md"
[[ "$RC" == 2 && "$ERR" == *symlink* ]] && w_unchanged && [[ -L "$P/.a1/link.md" ]] && ok "W-8 verify run --out through a symlink: exit 2, target byte-unchanged" || bad "W-8 rc=$RC err=$ERR"
ln -s "$OUTSIDE" "$P/.a1/linkdir"; w_run --out "$P/.a1/linkdir/new.md"
[[ "$RC" == 2 && ! -e "$OUTSIDE/new.md" ]] && ok "W-9 verify run --out through a symlinked directory leaving the project: exit 2, nothing created outside" || bad "W-9 rc=$RC outside: $(ls "$OUTSIDE")"
mkdir "$P/.a1/adir"; w_run --out "$P/.a1/adir"
[[ "$RC" == 2 && "$ERR" == *"regular file"* ]] && ok "W-10 verify run --out on a directory: exit 2" || bad "W-10 rc=$RC err=$ERR"
# the exported function itself, with a real symlink (not a copy of its logic)
node -e '
  const { writeOut } = require(process.argv[1]); let msg = "none";
  try { writeOut(process.argv[2], { verdict: "pass" }, process.argv[3]); } catch (e) { msg = e.reason + ":" + /symlink/.test(e.message); }
  process.stdout.write(msg);' "$LIBROOT/_shared/lib/verify-cli.cjs" "$P/.a1/link.md" "$P" > "$WORK/w11.txt"
[[ "$(cat "$WORK/w11.txt")" == "usage:true" ]] && w_unchanged && ok "W-11 writeOut() itself throws usage on a symlink and leaves the target alone" || bad "W-11 $(cat "$WORK/w11.txt")"

# F-fallback (M4): a changed CLI file that no entry maps makes --affected run everything
frepo fb
mkdir -p "$P/_shared/lib"; printf 'c\n' > "$P/_shared/lib/core.cjs"; printf 'o\n' > "$P/_shared/lib/other.cjs"; printf 'd\n' > "$P/_shared/notes.md"
g "$P" add -A; g "$P" commit -q -m shared
fmap <<'JSON'
[{"id":"alpha","paths":["_shared/lib/core.cjs"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
g "$P" checkout -q -b feat; printf 'o2\n' >> "$P/_shared/lib/other.cjs"; g "$P" commit -q -am 'change unmapped cli file'
vf --affected --no-cache
check "F-fallback an unmapped changed CLI file: selection all_fallback, both entries run, file named in the output" "$RC+'|'+j.selection+'|'+j.scope+'|'+j.fallback_files.join()+'|'+$ST" "0|all_fallback|all|_shared/lib/other.cjs|alpha:pass,beta:pass"
[[ "$(spy_n)" == 2 ]] && ok "F-fallback the spy shows both entries really ran" || bad "F-fallback spy $(spy_n)"
printf -- '---\nverdict: PASS\n---\nbody\n' > "$P/V.md"; vf --affected --no-cache --out "$P/V.md"
check "F-fallback the record names the selection" "$RC" "0"
grep -q 'all_fallback' "$P/V.md" && ok "F-fallback the written feature_verify record carries selection all_fallback" || bad "F-fallback record: $(cat "$P/V.md" | cut -c1-200)"
g "$P" checkout -q main; g "$P" checkout -q -b feat2; printf 'c2\n' >> "$P/_shared/lib/core.cjs"; g "$P" commit -q -am 'change mapped cli file'; rm -f "$SPY"
vf --affected --no-cache
check "F-fallback control: a changed CLI file that alpha maps selects alpha only (selection affected)" "$RC+'|'+j.selection+'|'+j.fallback_files+'|'+$ST" "0|affected|undefined|alpha:pass"
g "$P" checkout -q main; g "$P" checkout -q -b feat3; printf 'n2\n' >> "$P/_shared/notes.md"; g "$P" commit -q -am 'change a non-cli file'
vf --affected --no-cache
check "F-fallback control: an unmapped non-.cjs file under _shared does not trigger the fallback (no entry affected)" "$RC+'|'+j.selection+'|'+j.features.length" "0|affected|0"

# F-scope: a single id is labelled scope id (not affected)
frepo fi
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
printf -- '---\nverdict: PASS\n---\nbody\n' > "$P/V.md"; vf alpha --no-cache --out "$P/V.md"
check "F-scope verify feature <id>: scope id" "$RC+'|'+j.selection+'|'+j.scope" "0|id|id"
grep -q '"scope":"id"' "$P/V.md" && ok "F-scope the record of a single-id run says scope id" || bad "F-scope record: $(grep feature_verify "$P/V.md" | cut -c1-200)"

# R: a catastrophic expect.stdout pattern is cut off (stdout_regex_timeout, failure), the runner does not hang
frepo rx
fmap <<'JSON'
[{"id":"evil","paths":["src/a.txt"],"script":"printf 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!'","expect":{"exit":0,"stdout":"^(a+)+$"}},
 {"id":"fine","paths":["src/b.txt"],"script":"printf 'hello'","expect":{"exit":0,"stdout":"^h.llo$"}}]
JSON
R_T0=$SECONDS; vf --all --no-cache; R_DT=$((SECONDS - R_T0))
check "R-1 the catastrophic pattern fails with reason stdout_regex_timeout, the plain pattern still passes" "$RC+'|'+j.features.map(f=>f.id+'='+f.status+':'+f.reason).join()" "1|evil=fail:stdout_regex_timeout,fine=pass:null"
[[ "$R_DT" -lt 20 ]] && ok "R-1 the run returned in ${R_DT}s (bounded; an unbounded regex would run for hours)" || bad "R-1 took ${R_DT}s"

# I: the intent sandbox treats the map as owner config and `verify feature` as owner-side (PR #158 review M1). The real exported tables.
node -e '
  const s = require(process.argv[1] + "/_shared/lib/intent-sandbox.cjs");
  const rules = s.ownerConfigDenyRules("/wt");
  const ex = s.INTENT_CHILD_EXCLUSIONS;
  const allowed = Object.values(s.INTENT_CHILD_ALLOWLIST).some((l) => l.includes("verify feature") || l.includes("verify map"));
  process.stdout.write([rules.includes("Edit(//wt/.a1/verify/**)"), rules.includes("Write(//wt/.a1/verify/**)"),
    ["new-feature", "continue-feature"].every((a) => typeof ex[a]["verify feature"] === "string" && typeof ex[a]["verify map"] === "string"), allowed].join("|"));' "$LIBROOT" > "$WORK/i1.txt" 2>&1
[[ "$(cat "$WORK/i1.txt")" == "true|true|true|false" ]] && ok "I-1 .a1/verify/** is denied to the intent child (Edit and Write) and verify feature is excluded next to verify map, on no allowlist" || bad "I-1 $(cat "$WORK/i1.txt")"

# F-mapchanged (round 2): a change to the map file (committed or in the working tree) makes --affected run every entry
frepo fm
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
g "$P" checkout -q -b feat; printf 'a2\n' >> "$P/src/a.txt"; g "$P" commit -q -am 'change a'
vf --affected --no-cache
check "F-mapchanged control: only a.txt changed, the map did not: alpha only" "$RC+'|'+j.selection+'|'+$ST" "0|affected|alpha:pass"
printf '\n' >> "$P/.a1/verify/feature-map.json"; rm -f "$SPY"; vf --affected --no-cache
check "F-mapchanged a working-tree change of the map: selection all_fallback, the map path named, both entries run" "$RC+'|'+j.selection+'|'+j.fallback_files.join()+'|'+$ST" "0|all_fallback|.a1/verify/feature-map.json|alpha:pass,beta:pass"
g "$P" commit -q -am 'map whitespace'; rm -f "$SPY"; vf --affected --no-cache
check "F-mapchanged the same change committed on the branch: all entries" "$RC+'|'+j.selection+'|'+$ST" "0|all_fallback|alpha:pass,beta:pass"

# W-early (round 2): --out is validated BEFORE any entry or command runs (the spy shows nothing ran)
w_setup we
ln -s "$OUTSIDE/victim.md" "$P/link.md"; rm -f "$SPY"
vf --all --out "$P/link.md" --no-cache
[[ "$RC" == 2 && "$(spy_n)" == 0 ]] && ok "W-12 verify feature: a refused --out stops before any entry ran (spy 0)" || bad "W-12 rc=$RC spy=$(spy_n)"
w_setup wer
WSPY="$WORK/wer-spy"; rm -f "$WSPY"
mkdir -p "$P/bin"; printf '#!/usr/bin/env bash\necho ran >> %s\nexit 0\n' "$WSPY" > "$P/bin/ok"; chmod +x "$P/bin/ok"; cp "$CORPUS/verify.json" "$P/.a1/verify.json"
g "$P" add -A; g "$P" commit -q -m cfg
ln -s "$OUTSIDE/victim.md" "$P/.a1/link.md"
w_run --out "$P/.a1/link.md"
[[ "$RC" == 2 && ! -e "$WSPY" ]] && ok "W-12 verify run: a refused --out stops before any command ran (no marker)" || bad "W-12 run rc=$RC marker=$(cat "$WSPY" 2>/dev/null)"
w_run --out "$P/.a1/ok.md"
[[ "$RC" == 0 && -s "$WSPY" ]] && ok "W-12 control: a valid --out runs the command (marker written)" || bad "W-12 control rc=$RC"

# C: .a1/verify/ counts as code for verify_run staleness and reuse (the real exported predicate and filter)
node -e '
  const b = require(process.argv[1] + "/_shared/lib/verify-base.cjs");
  const code = [".a1/verify/feature-map.json", ".a1/verify/fixtures/vault/x.md", "src/a.txt", ".a1/verify.json"].map(b.isCodeForReuse);
  const notCode = [".a1/verify-cache/x", ".a1/phases/p/STATUS.md", ".a1/verifyx/f"].map(b.isCodeForReuse);
  const dirty = b.dirtyPaths([".a1/verify/feature-map.json", ".a1/phases/p/x"]).join();
  process.stdout.write([code.every(Boolean), notCode.some(Boolean), dirty].join("|"));' "$LIBROOT" > "$WORK/c4.txt" 2>&1
[[ "$(cat "$WORK/c4.txt")" == "true|false|.a1/verify/feature-map.json" ]] && ok "C-4 isCodeForReuse/dirtyPaths: .a1/verify/** is code, .a1/verify-cache/, phases and lookalikes are not" || bad "C-4 $(cat "$WORK/c4.txt")"
w_setup wc4
mkdir -p "$P/bin"; printf '#!/usr/bin/env bash\nexit 0\n' > "$P/bin/ok"; chmod +x "$P/bin/ok"; cp "$CORPUS/verify.json" "$P/.a1/verify.json"; g "$P" add -A; g "$P" commit -q -m cfg
printf 'x\n' > "$P/.a1/verify/untracked-fixture.txt"
w_run
check "C-4 verify run with an untracked file under .a1/verify/: tree_clean false (it is a dirty tree)" "$RC+'|'+j.tree_clean" "0|false"
rm -f "$P/.a1/verify/untracked-fixture.txt"; printf 'n\n' > "$P/.a1/phases-note.txt"; w_run
check "C-4 control: an untracked file elsewhere under .a1/ keeps tree_clean true" "$RC+'|'+j.tree_clean" "0|true"

# shellcheck shell=bash
# Sourced by run-tests.sh. An existing .a1/reservations.json that cannot be read or parsed is never an empty registry:
# every command that uses it fails, names the file and the reason, writes nothing and leaves no lock behind.
# Only a missing file counts as empty. Every case drives the real CLI (retro-bind: its exported function).
# Named red-making change: loadReservations returning { reservations: [] } for anything but a missing file.

UR_SECRET="UR-CONTENT-MARKER"
UR_HINT="resolve the conflict or restore the file from git, then repeat"
UR_ID="001-fx"
ur_entry_hint() { echo "correct or remove the entry at index $1 in the file, then repeat"; }
mk_workdir UR unreadable

ur_check() { # name, condition-rc, detail
  if [[ "$2" -eq 0 ]]; then echo "PASS  $1"; pass=$((pass + 1));
  else echo "FAIL  $1"; echo "----- output -----"; echo "$3"; echo "------------------"; fail=$((fail + 1)); fi
}

# The product docs every scene gets (built once; product scaffolding needs no registry).
UR_PRODUCT="$UR/template/docs/product"
for ur_args in "init --project urdemo --title Demo" "add-milestone --id m1 --title M1" \
  "add-feature --id $UR_ID --milestone m1 --title Fx" "feature-init --id $UR_ID"; do
  # shellcheck disable=SC2086  # word splitting is the point: no argument holds a space
  (mkdir -p "$UR/template" && cd "$UR/template" && A1_VAULT_ROOT="$UR/vault" node "$TOOLS" product $ur_args --dir "$UR_PRODUCT") >"$UR/template.log" 2>&1
  ur_check "unreadable-setup: product ${ur_args%% *}" $? "$(cat "$UR/template.log")"
done

ur_scene() { # dir, kind: a fresh project whose registry is of that kind
  local reg="$1/.a1/reservations.json"
  mkdir -p "$1/.a1" "$1/docs"
  cp -R "$UR_PRODUCT" "$1/docs/product"
  case "$2" in
    conflict) printf '<<<<<<< HEAD %s\n{"reservations":[{"type":"migration","value":"1","by":"a"},{"type":"migration","value":"2","by":"b"}]}\n' "$UR_SECRET" >"$reg" ;;
    badjson)  printf '{"reservations":[ %s\n' "$UR_SECRET" >"$reg" ;;
    empty)    : >"$reg" ;;
    null)     printf 'null\n' >"$reg" ;;
    array)    printf '["%s"]\n' "$UR_SECRET" >"$reg" ;;
    noarray)  printf '{"reservations":{"note":"%s"}}\n' "$UR_SECRET" >"$reg" ;;
    nullentry) printf '{"reservations":[{"type":"migration","value":"%s","by":"a"},null]}\n' "$UR_SECRET" >"$reg" ;;
    badpaths) printf '{"reservations":[{"type":"migration","value":"1","by":"a"},{"type":"code_scope","by":"b","paths":["%s",5]}]}\n' "$UR_SECRET" >"$reg" ;;
    stringentry) printf '{"reservations":["%s"]}\n' "$UR_SECRET" >"$reg" ;;
    arrayentry) printf '{"reservations":[["%s"]]}\n' "$UR_SECRET" >"$reg" ;;
    nopaths)  printf '{"reservations":[{"type":"code_scope","by":"%s"}]}\n' "$UR_SECRET" >"$reg" ;;
    strpaths) printf '{"reservations":[{"type":"code_scope","by":"b","paths":"%s"}]}\n' "$UR_SECRET" >"$reg" ;;
    emptypaths) printf '{"reservations":[{"type":"code_scope","by":"b","paths":[]}]}\n' >"$reg" ;;
    directory) mkdir "$reg" ;;
    dangling) ln -s "$1/.a1/nowhere.json" "$reg" ;;
    noperm)   printf '{"reservations":[]}\n' >"$reg"; chmod 000 "$reg" ;;
    missing)  : ;;
    valid)    printf '{"reservations":[{"type":"migration","value":"1","by":"a"}]}\n' >"$reg" ;;
  esac
}

# Type, link target and bytes of everything a command could write; lock and tmp files show up as new entries.
ur_snapshot() {
  node -e '
    const fs = require("fs"), path = require("path");
    const walk = (dir, rel) => fs.readdirSync(dir).sort().forEach((name) => {
      const p = path.join(dir, name), r = path.join(rel, name), st = fs.lstatSync(p);
      if (r === path.join(".a1", "phases")) return; // gate log, not registry state
      if (st.isSymbolicLink()) return console.log("l", r, fs.readlinkSync(p));
      if (st.isDirectory()) { console.log("d", r); return walk(p, r); }
      let body;
      try { body = fs.readFileSync(p).toString("base64"); } catch (e) { body = "unreadable " + st.size + " " + st.mtimeMs; }
      console.log("f", r, body);
    });
    walk(process.argv[1], "");
  ' "$1"
}

UR_COMMANDS="cs-claim cs-check cs-stage cs-release cs-list cr-claim cr-release cr-release-by cr-list quick product-stage product-cancel product-markers"

ur_run() { # dir, command -> UR_OUT (stdout), UR_ERR, UR_RC
  local reg="$1/.a1/reservations.json" argv=()
  case "$2" in
    cs-claim)   argv=(code-scope claim --by zz-probe --scope zz/a.txt --file "$reg") ;;
    cs-check)   argv=(code-scope check --by zz-probe --scope zz/a.txt --file "$reg") ;;
    cs-stage)   argv=(code-scope stage --by zz-probe --set review --file "$reg") ;;
    cs-release) argv=(code-scope release --by zz-probe --file "$reg") ;;
    cs-list)    argv=(code-scope list --file "$reg") ;;
    cr-claim)   argv=(check reservations --claim migration:9 --by zz-probe --file "$reg") ;;
    cr-release) argv=(check reservations --release --claim migration:1 --by a --file "$reg") ;;
    cr-release-by) argv=(check reservations --release --by a --file "$reg") ;;
    cr-list)    argv=(check reservations --list --file "$reg") ;;
    quick)      argv=(quick eligibility --files 1 --diff-lines 1 --scope zz/a.txt --no-migration --no-new-route --no-new-dep --file "$reg") ;;
    product-stage)   argv=(product stage --by "$UR_ID" --set started --dir "$1/docs/product") ;;
    product-cancel)  argv=(product cancel --by "$UR_ID" --dir "$1/docs/product") ;;
    product-markers) argv=(product markers --dir "$1/docs/product") ;;
  esac
  UR_OUT="$(cd "$1" && A1_VAULT_ROOT="$UR/vault" node "$TOOLS" "${argv[@]}" 2>"$UR/stderr")"
  UR_RC=$?
  UR_ERR="$(cat "$UR/stderr")"
}

UR_KINDS="conflict badjson empty null array noarray nullentry badpaths directory dangling"
if [[ "$(id -u)" -ne 0 ]]; then UR_KINDS="$UR_KINDS noperm"; else echo "SKIP  unreadable-noperm (root reads every file)"; fi

for ur_kind in $UR_KINDS; do
  for ur_cmd in $UR_COMMANDS; do
    ur_dir="$UR/$ur_kind-$ur_cmd"
    ur_scene "$ur_dir" "$ur_kind"
    ur_before="$(ur_snapshot "$ur_dir")"
    ur_run "$ur_dir" "$ur_cmd"
    ur_after="$(ur_snapshot "$ur_dir")"
    ur_want=2; ur_text="$UR_ERR"
    # quick answers its own question: without the registry a conflict cannot be excluded
    if [[ "$ur_cmd" == quick ]]; then ur_want=1; ur_text="$UR_OUT"; fi
    ur_ok=0
    [[ "$UR_RC" -eq $ur_want ]] || ur_ok=1
    ur_hint="$UR_HINT"
    # a malformed entry may be committed, so a restore from git is no help: the hint names the entry instead
    case "$ur_kind" in nullentry|badpaths) ur_hint="$(ur_entry_hint 1)" ;; esac
    [[ "$ur_text" == *"$ur_dir/.a1/reservations.json"* && "$ur_text" == *"$ur_hint"* ]] || ur_ok=1
    if [[ "$ur_hint" != "$UR_HINT" ]]; then [[ "$ur_text" != *"$UR_HINT"* ]] || ur_ok=1; fi
    [[ "$UR_OUT$UR_ERR" != *"$UR_SECRET"* ]] || ur_ok=1
    if [[ "$ur_cmd" == quick ]]; then [[ "$UR_OUT" == *NOT_ELIGIBLE* ]] || ur_ok=1; fi
    [[ "$ur_before" == "$ur_after" ]] || ur_ok=1
    ur_check "unreadable-$ur_kind-$ur_cmd (exit $UR_RC, nothing written, no lock left)" $ur_ok "rc=$UR_RC
stdout: $UR_OUT
stderr: $UR_ERR
before: $ur_before
after: $ur_after"
  done
done

# The other malformed entries, and the reason: it names the entry's position (index from 0), never its content.
for ur_case in "nullentry:entry at index 1 is not an object" "badpaths:entry at index 1 (code_scope) has a path that is not a string" \
  "stringentry:entry at index 0 is not an object" "arrayentry:entry at index 0 is not an object" \
  'nopaths:entry at index 0 (code_scope) has no "paths" array' 'strpaths:entry at index 0 (code_scope) has no "paths" array'; do
  ur_kind="${ur_case%%:*}"
  ur_dir="$UR/reason-$ur_kind"
  ur_scene "$ur_dir" "$ur_kind"
  ur_before="$(ur_snapshot "$ur_dir")"
  ur_run "$ur_dir" cs-check
  ur_index="${ur_case#*at index }"
  [[ $UR_RC -eq 2 && "$UR_ERR" == *"${ur_case#*:}"* && "$UR_ERR" == *"$(ur_entry_hint "${ur_index%% *}")"* && "$UR_OUT$UR_ERR" != *"$UR_SECRET"* && "$ur_before" == "$(ur_snapshot "$ur_dir")" ]]
  ur_check "malformed-entry-$ur_kind refused with its position" $? "rc=$UR_RC $UR_OUT $UR_ERR"
done

# Kept as before: an empty paths array is a valid entry that overlaps nothing.
ur_dir="$UR/emptypaths"
ur_scene "$ur_dir" emptypaths
ur_run "$ur_dir" cs-check
[[ $UR_RC -eq 0 ]]; ur_check "empty-paths-entry is accepted and overlaps nothing" $? "rc=$UR_RC $UR_OUT $UR_ERR"

# The CLI never writes an entry it would refuse to read: `check reservations` cannot claim the code_scope type (no paths).
ur_dir="$UR/claim-code-scope"
ur_scene "$ur_dir" valid
ur_before="$(ur_snapshot "$ur_dir")"
UR_OUT="$(node "$TOOLS" check reservations --claim code_scope:x --by zz --file "$ur_dir/.a1/reservations.json" 2>&1)"
UR_RC=$?
[[ $UR_RC -ne 0 && "$UR_OUT" == *"code-scope claim"* && "$ur_before" == "$(ur_snapshot "$ur_dir")" ]]
ur_check "check-reservations refuses a code_scope claim" $? "rc=$UR_RC $UR_OUT"

# Control: a missing file is still an empty registry, for readers and writers.
for ur_cmd in cs-claim cs-check cs-release cs-list cr-claim cr-release cr-release-by cr-list product-stage product-cancel product-markers; do
  ur_dir="$UR/missing-$ur_cmd"
  ur_scene "$ur_dir" missing
  ur_run "$ur_dir" "$ur_cmd"
  [[ "$UR_RC" -eq 0 ]]; ur_check "missing-registry-$ur_cmd is an empty registry" $? "rc=$UR_RC $UR_OUT $UR_ERR"
done
ur_dir="$UR/missing-quick"
ur_scene "$ur_dir" missing
ur_run "$ur_dir" quick
[[ "$UR_OUT" != *"$UR_HINT"* ]]; ur_check "missing-registry-quick names no registry problem" $? "$UR_OUT"

# Control: a valid file keeps its entries when a claim is added.
ur_dir="$UR/valid"
ur_scene "$ur_dir" valid
ur_run "$ur_dir" cs-claim
node -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).reservations;
  process.exit(r.length === 2 && r[0].by === "a" && r[1].by === "zz-probe" ? 0 : 1);
' "$ur_dir/.a1/reservations.json"
ur_check "valid-registry-claim keeps the other entries" $? "rc=$UR_RC $UR_OUT $UR_ERR"

# retro-bind: an unreadable registry holds no scope, so the binding stays refused and nothing throws.
# These cases are also green without the fix (an empty list refuses too). Red-making change: loadReservations throws
# (the fix) while the catch in holdsScope() of retro-bind.cjs is removed: the call then throws instead of answering.
ur_bind() { # dir -> the refusal text of the real bindingProblem()
  GIT_CEILING_DIRECTORIES="$UR" node -e '
    const { bindingProblem } = require(process.argv[1]);
    process.stdout.write(String(bindingProblem("027-x#7", { defer: "027-x#7", paths: [], root: process.argv[2] })));
  ' "$REPO_ROOT/_shared/lib/retro-bind.cjs" "$1" 2>&1
}
for ur_kind in $UR_KINDS; do
  ur_dir="$UR/$ur_kind-bind"
  ur_scene "$ur_dir" "$ur_kind"
  UR_OUT="$(ur_bind "$ur_dir")"; UR_RC=$?
  [[ $UR_RC -eq 0 && "$UR_OUT" == "no code_scope reservation by 027-x"* ]]
  ur_check "unreadable-$ur_kind-retro-bind refuses the binding without crashing" $? "rc=$UR_RC $UR_OUT"
done

#!/usr/bin/env bash
# Cases for the shared path rule (spec 065 FR-008: _shared/lib/path-trust.cjs) and for the shell part of the report helper (FR-015, FR-027:
# _shared/bin/outer-sandbox-report.sh). Sourced by run-tests.sh AFTER cases-report-file.sh (uses rf_scene, rf_stub, rf_json, rf_mutant, RF_SHARED, RF_NODE, RF_DRIVER,
# RF_UID, RF_GID, check, check_rc, OSBX_PATH, STUBS). Groups come from the stub getent of rf_stub, never from the account database of the host.
#
# PT-1   a clean chain is ok                     PT-2  mode 777 and the first bad component is named       PT-3  775 with a foreign group is refused
# PT-4   775 with the private group is ok        PT-5  a second member in getent group is refused          PT-6  another account with this primary group is refused
# PT-7   a link is refused, mid-chain and last   PT-8  another owner is refused, root is accepted          PT-9  the contents of a folder are not checked
# PT-10  missing, outside `from`; osbx_unsafe_mode of the hull gives the old answers
# PT-8c  judgeStat with literal stat results (no file, so it also runs inside the hull): owner root accepted, a foreign owner refused
# TW-6   a module of the fixed list is a link: 97, node did not start (marker)       TW-7  a module, or its folder, writable by others: 97, no marker
#        (each refusal names the file and the cause; TW-6d and TW-7d: the shared folder itself)
# TW-8   a missing argument or a missing OSBX_NODE is 97 and does not abort the calling shell
#
# Mutant arms: group rule reduced to the own primary group -> PT-6   second-member check removed -> PT-5   the check before node removed -> TW-6, TW-7

# pt_tree: $CASE/pt/a/b/c/leaf.txt, every folder 755 and the file 644, owned by the caller
pt_tree() {
  mkdir -p "$CASE/pt/a/b/c" || exit 2
  chmod 755 "$CASE/pt" "$CASE/pt/a" "$CASE/pt/a/b" "$CASE/pt/a/b/c" || exit 2
  printf 'neutral\n' > "$CASE/pt/a/b/c/leaf.txt" && chmod 644 "$CASE/pt/a/b/c/leaf.txt" || exit 2
}
# pt_run <from> <target> [uid]: checkChain of the real module; JSON in $CASE/out
pt_run() { node "$RF_DRIVER" "$RF_SHARED" chain "$1" "$2" "$CASE/hostbin:/usr/bin:/bin" ${3:+"$3"} > "$CASE/out" 2>"$CASE/err"; RC=$?; }
pt_refused() { # <label> <reason> <component>
  check "$1: $2 at $3" "$(rf_json 'j.ok === false && j.reason === process.argv[3] && j.component === process.argv[4]' "$2" "$3" 2>/dev/null; echo $?)" "out: $(head -c 300 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
}
pt_judge() { node "$RF_DRIVER" "$RF_SHARED" judge "$1" "$2" "$3" > "$CASE/out" 2>"$CASE/err"; RC=$?; }   # <stat uid> <stat mode, octal> <caller uid>
pt_ok() { check "$1" "$(rf_json 'j.ok === true'; echo $?)" "out: $(head -c 300 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"; }

pt_1_2() {
  rf_scene pt1; pt_tree; local P="$CASE/pt"
  pt_run "$P" "$P/a/b/c/leaf.txt"; pt_ok "PT-1 a clean chain of own folders and an own file"
  chmod 777 "$P/a/b" "$P/a/b/c" || exit 2
  pt_run "$P" "$P/a/b/c/leaf.txt"; pt_refused "PT-2 mode 777 on two folders: the first one is named, not the child" tool_path_writable "$P/a/b"
  chmod 755 "$P/a/b" "$P/a/b/c"; chmod 666 "$P/a/b/c/leaf.txt" || exit 2
  pt_run "$P" "$P/a/b/c/leaf.txt"; pt_refused "PT-2b a file writable by everyone" tool_path_writable "$P/a/b/c/leaf.txt"
}
pt_1_2

pt_3_4() {
  rf_scene pt3; pt_tree; local P="$CASE/pt"
  chmod 775 "$P/a" || exit 2
  rf_stub "$((RF_GID + 4242))" "fxuser:x:$((RF_GID + 4242)):"
  pt_run "$P" "$P/a/b"; pt_refused "PT-3 mode 775, the group of the folder is not the primary group of the caller" tool_path_writable "$P/a"
  rf_stub "$RF_GID" "fxuser:x:$RF_GID:"
  pt_run "$P" "$P/a/b"; pt_ok "PT-4 mode 775 with the private group (the primary group, named like the user, no other member or account)"
  rf_stub "$RF_GID" "fxuser:x:$RF_GID:fxuser"
  pt_run "$P" "$P/a/b"; pt_ok "PT-4b the user as the only member of the group is still private"
}
pt_3_4

pt_5() {
  rf_scene pt5; pt_tree; local P="$CASE/pt"
  chmod 775 "$P/a" || exit 2
  rf_stub "$RF_GID" "fxuser:x:$RF_GID:fxuser,otheruser"
  pt_run "$P" "$P/a/b"; pt_refused "PT-5 getent group shows a second member" tool_path_writable "$P/a"
}
pt_5
pt_6() {
  rf_scene pt6; pt_tree; local P="$CASE/pt"
  chmod 775 "$P/a" || exit 2
  RF_PASSWD_EXTRA="otheruser:x:99999:$RF_GID::/nonexistent:/bin/false" rf_stub "$RF_GID" "fxuser:x:$RF_GID:"
  pt_run "$P" "$P/a/b"; pt_refused "PT-6 another account has this primary group" tool_path_writable "$P/a"
  rf_stub "$RF_GID" "staff:x:$RF_GID:"
  pt_run "$P" "$P/a/b"; pt_refused "PT-6b the group is not named like the user" tool_path_writable "$P/a"
}
pt_6

pt_7_to_10() {
  rf_scene pt7; pt_tree; local P="$CASE/pt"
  ln -s "$P/a/b" "$P/a/link" || exit 2
  pt_run "$P" "$P/a/link/c"; pt_refused "PT-7 a link in the middle of the chain" tool_path_link "$P/a/link"
  ln -s "$P/a/b/c/leaf.txt" "$P/a/b/last" || exit 2
  pt_run "$P" "$P/a/b/last"; pt_refused "PT-7b the last component is a link" tool_path_link "$P/a/b/last"
  pt_run "$P" "$P/a/b" "$((RF_UID + 1))"; pt_refused "PT-8 an owner that is neither the caller nor root (the caller is a different uid)" tool_path_owner "$P"
  if [ "$(ls -ldn /usr | awk '{print $3}')" = 0 ]; then
    pt_run /usr /usr/bin "$((RF_UID + 1))"; pt_ok "PT-8b control: folders of root pass for any caller"
  else
    skp "PT-8b control: /usr does not belong to uid 0 here (user namespace of the hull); root is accepted by judgeStat, shown outside the hull"
  fi
  pt_judge 0 40755 "$((RF_UID + 1))"; check "PT-8c judgeStat accepts the owner root (uid 0, mode 40755) for a caller that is not root" "$(rf_json 'j.why === null'; echo $?)" "out: $(head -c 200 "$CASE/out")"
  pt_judge 12345 40755 "$RF_UID"; check "PT-8d judgeStat refuses another owner (uid 12345) with tool_path_owner" "$(rf_json 'j.why === "tool_path_owner"'; echo $?)" "out: $(head -c 200 "$CASE/out")"
  chmod 777 "$P/a/b/c" || exit 2
  pt_run "$P" "$P/a/b/c"; pt_refused "PT-9 the target folder itself is judged" tool_path_writable "$P/a/b/c"
  pt_run "$P" "$P/a/b"; pt_ok "PT-9b the contents of a folder are not checked: a writable child below the target does not count"
  pt_run "$P" "$P/a/missing/x"; pt_refused "PT-10 a missing component" tool_path_missing "$P/a/missing"
  pt_run "$P/a" "$P/other"; pt_refused "PT-10b a target outside of from" tool_path_outside "$P/other"
}
pt_7_to_10

pt_unsafe_mode() {   # osbx_unsafe_mode of the hull: the shell rule keeps its answers (it accepts ANY own primary group and never reads getent)
  rf_scene pt10c; pt_tree; local P="$CASE/pt" a b
  chmod 775 "$P/a" || exit 2; chmod 777 "$P/a/b" || exit 2
  rf_stub "$((RF_GID + 4242))" "fxuser:x:$((RF_GID + 4242)):"   # the new rule refuses 775 here (PT-3); the old one must still accept it
  a="$(env -i PATH=/usr/bin:/bin bash -c '. "$1"; osbx_unsafe_mode "$2"; echo $?' _ "$RF_SHARED/bin/outer-sandbox.sh" "$P/a" 2>/dev/null)"
  b="$(env -i PATH=/usr/bin:/bin bash -c '. "$1"; osbx_unsafe_mode "$2"; echo $?' _ "$RF_SHARED/bin/outer-sandbox.sh" "$P/a/b" 2>/dev/null)"
  check "PT-10c osbx_unsafe_mode: 775 with the own group is still safe (1), 777 still unsafe (0)" "$([[ "$a $b" = "1 0" ]]; echo $?)" "775: $a 777: $b"
}
pt_unsafe_mode

# ---- TW-6, TW-7: the shell part checks the .cjs files like a helper, before node starts ----
TW_N=0
# tw_scene <name>: sets CASE and TW_FX: a _shared folder with every file of OSBX_REPORT_MODULES (the helper writes the marker named by its first argument) and TW_MODULES
tw_scene() {
  local m
  rf_scene "$1"; TW_FX="$CASE/fx/_shared"
  TW_MODULES=(); while IFS= read -r m; do TW_MODULES+=("$m"); done < <(bash -c '. "$1"; printf "%s\n" "${OSBX_REPORT_MODULES[@]}"' _ "$RF_SHARED/bin/outer-sandbox-report.sh")
  mkdir -p "$TW_FX/bin" "$TW_FX/lib" && chmod 755 "$CASE/fx" "$TW_FX" "$TW_FX/bin" "$TW_FX/lib" || exit 2
  for m in "${TW_MODULES[@]}"; do printf '%s\n' 'module.exports = {};' > "$TW_FX/$m" && chmod 644 "$TW_FX/$m" || exit 2; done
  printf '%s\n' 'require("fs").writeFileSync(process.argv[2], "started");' > "$TW_FX/bin/outer-bug-report.cjs" || exit 2
}
# tw_run [stat stub path]: osbx_report_run on $TW_FX with a fresh marker (TW_MARK); stdout/stderr in $CASE/out, $CASE/err; RC. With a path, the stat stub reports another owner for it.
tw_run() {
  TW_N=$((TW_N + 1)); TW_MARK="$CASE/marks/node-$TW_N"
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="$OSBX_PATH" HOME="$CASE/home" LANG=C.UTF-8 TW_NODE="$RF_NODE" STUB_FOREIGN_PATH="${1:-}" STUB_STAT_DIR="$STUBS:$OSBX_PATH" \
    bash -c '. "$1"; . "$2"; OSBX_NODE=$TW_NODE; if [ -n "$STUB_FOREIGN_PATH" ]; then OSBX_FIXED_PATH=$STUB_STAT_DIR; fi; osbx_report_run "$3" "$4"' _ "$RF_SHARED/bin/outer-sandbox.sh" "$RF_SHARED/bin/outer-sandbox-report.sh" "$TW_FX" "$TW_MARK" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
tw_refused() { # <label> <file name in the message> <cause text in the message>: exit 97, node did not start, the message names the file and the cause
  check "$1: exit 97 and node did not start (no marker)" "$([[ "$RC" -eq 97 && ! -e "$TW_MARK" ]]; echo $?)" "rc=$RC marker: $(ls "$TW_MARK" 2>&1 | head -c 100)" "err: $(head -c 300 "$CASE/err")"
  check "$1: stderr names $2 and says: $3" "$(grep -qF -- "$2" "$CASE/err" && grep -qF -- "$3" "$CASE/err"; echo $?)" "err: $(head -c 300 "$CASE/err")"
}

tw_6() {
  tw_scene tw6
  tw_run
  check "TW-6a control: every module is a plain file of the caller: node starts (the marker is written), exit 0" "$([[ "$RC" -eq 0 && "$(cat "$TW_MARK" 2>/dev/null)" = started ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  mv "$TW_FX/lib/path-trust.cjs" "$CASE/fx/elsewhere.cjs" && ln -s "$CASE/fx/elsewhere.cjs" "$TW_FX/lib/path-trust.cjs" || exit 2
  tw_run; tw_refused "TW-6 a module of the fixed list is a link" path-trust.cjs "regular file or a symlink"
  tw_scene tw6c; tw_run "$TW_FX/lib/not-a-module.cjs"
  check "TW-6c control: the stat stub is active but names another path: every module is accepted, node starts" "$([[ "$RC" -eq 0 && -e "$TW_MARK" ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  tw_run "$TW_FX/lib/io-scalar.cjs"
  tw_refused "TW-6c a module of another owner (the stat stub reports uid 99999)" io-scalar.cjs "belongs to another user"
  tw_scene tw6d; mv "$TW_FX" "$CASE/fx/real-shared" && ln -s "$CASE/fx/real-shared" "$TW_FX" || exit 2
  tw_run; tw_refused "TW-6d the shared folder itself is a link" "$TW_FX" "is a symlink"
}
tw_6

tw_7() {
  tw_scene tw7
  chmod 666 "$TW_FX/lib/io-scalar.cjs" || exit 2
  tw_run; tw_refused "TW-7 a module writable by others (666)" io-scalar.cjs "writable by other users"
  tw_scene tw7b; chmod 777 "$TW_FX/lib" || exit 2
  tw_run; tw_refused "TW-7b the folder of the modules is writable by others (777)" bug-report-file.cjs "directory that is writable"
  tw_scene tw7c; chmod 664 "$TW_FX/lib/io-scalar.cjs" || exit 2
  tw_run
  check "TW-7c control: a group-writable module of the own primary group (664, umask 002) is accepted, node starts" "$([[ "$RC" -eq 0 && -e "$TW_MARK" ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
}
tw_7

tw_7d() {
  tw_scene tw7d; chmod 777 "$TW_FX" || exit 2
  tw_run; tw_refused "TW-7d the shared folder itself is writable by others (777)" "$TW_FX" "writable by other users"
  tw_scene tw7e; tw_run "$TW_FX"
  tw_refused "TW-7e the shared folder itself belongs to another user (the stat stub reports uid 99999)" "$TW_FX" "belongs to another user"
}
tw_7d

# tw_8_run <bash snippet after sourcing both files>: a cleared environment; stdout/stderr in $CASE/out, $CASE/err
tw_8_run() {
  env -i PATH="$OSBX_PATH" HOME="$CASE/home" LANG=C.UTF-8 TW_NODE="$RF_NODE" \
    bash -c '. "$1"; . "$2"; '"$1" _ "$RF_SHARED/bin/outer-sandbox.sh" "$RF_SHARED/bin/outer-sandbox-report.sh" "$TW_FX" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
tw_8() {
  tw_scene tw8
  tw_8_run 'unset OSBX_NODE; osbx_report_run "$3"; echo "after=$?"'
  check "TW-8 OSBX_NODE is not set: the function returns 97 and the calling shell goes on" "$(grep -qx 'after=97' "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
  tw_8_run 'osbx_report_run; echo "after=$?"'
  check "TW-8b osbx_report_run without the shared folder: 97, the shell goes on" "$(grep -qx 'after=97' "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
  tw_8_run 'osbx_report_check; echo "after=$?"'
  check "TW-8c osbx_report_check without the shared folder: 97, the shell goes on" "$(grep -qx 'after=97' "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
  tw_8_run 'osbx_report_one; echo "after=$?"'
  check "TW-8d osbx_report_one without a file: 97, the shell goes on" "$(grep -qx 'after=97' "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
}
tw_8

rf_mutant "group rule reduced to the own primary group" pt_6 PT-6 lib/path-trust.cjs 'identity.privateGroup === true && st.gid === identity.gid' 'st.gid === identity.gid'
rf_mutant "second-member check removed" pt_5 PT-5 lib/path-trust.cjs 'members.every((m) => m === own.name)' 'true'
rf_mutant "the .cjs check before node removed (link)" tw_6 TW-6 bin/outer-sandbox-report.sh '  osbx_report_check "$root" || return' '  :'
rf_mutant "the .cjs check before node removed (writable)" tw_7 TW-7 bin/outer-sandbox-report.sh '  osbx_report_check "$root" || return' '  :'
rf_mutant "the check of the shared folder removed" tw_7d TW-7d bin/outer-sandbox-report.sh '  osbx_report_dir "$root" || return' '  :'

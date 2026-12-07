#!/usr/bin/env bash
# Cases for the nested-cap contract (spec 037, FR-027, SC-009, SC-010): the reference inner wrapper
# stub-wrapper.sh skips its own systemd scope exactly when it proves the cap from the cgroup of its own
# process, and exits 99 without running anything in every other case. Sourced by run-tests.sh.
#
# The wrapper reads a FAKE cgroup (A1_PROC_SELF_CGROUP, A1_CGROUP_ROOT), so no real cgroup is needed.
# The wrapper's command writes a marker file; "exit 99" is only proven together with "marker absent".
#
# Red-making changes (each re-inserted into stub-wrapper.sh and proven red, see the wave report):
#   - accept memory.max "max" as finite                      -> stub_wrapper_no_cap_exits_99 (M1)
#   - skip the memory.swap.max = 0 check                     -> stub_wrapper_no_cap_exits_99 (S1, S2)
#   - treat a v1 / multi-line cgroup file as v2              -> stub_wrapper_no_cap_exits_99 (V1, V2)
#   - run the command when a cgroup file is unreadable       -> stub_wrapper_no_cap_exits_99 (R1..R3)
#   - run without timeout or with a cap of 1800 s or more    -> stub_wrapper_inside_cap (C2, C3)
#   - call systemd-run inside a proven cap                   -> stub_wrapper_inside_cap (C4)

WRAPPER="$SUITE_DIR/stub-wrapper.sh"

# nested_case <name> <proc-file-content> [<memory.max> [<memory.swap.max>]]: "-" = file not created.
# fresh case dir, a fake cgroup tree under $CASE/cg/root/<path from the proc line> and a recording timeout shim.
nested_case() {
  local name=$1 proc=$2 mmax=${3-"-"} smax=${4-"-"} path
  mk_workdir CASE "$name"
  mkdir -p "$CASE/log" "$CASE/marks" "$CASE/shim" "$CASE/cg/root" || exit 2
  printf '%s' "$proc" > "$CASE/cg/proc"
  path="$(sed -n 's/^0:://p' "$CASE/cg/proc" | head -1)"
  if [[ "$path" == /* ]]; then
    mkdir -p "$CASE/cg/root$path"
    [[ "$mmax" != "-" ]] && printf '%s\n' "$mmax" > "$CASE/cg/root$path/memory.max"
    [[ "$smax" != "-" ]] && printf '%s\n' "$smax" > "$CASE/cg/root$path/memory.swap.max"
  fi
  cat > "$CASE/shim/timeout" <<SHIM
#!/usr/bin/env bash
echo "\$1" >> "$CASE/log/timeout.argv"
exec "$TOOLS/timeout" "\$@"
SHIM
  chmod +x "$CASE/shim/timeout"
}

# run_wrapper <wrapper args...>: runs the stub wrapper with the fake cgroup; status in RC.
run_wrapper() {
  env -i PATH="$CASE/shim:$STUBS:$TOOLS" HOME="$CASE" LANG=C.UTF-8 STUB_LOG="$CASE/log" \
    A1_PROC_SELF_CGROUP="$CASE/cg/proc" A1_CGROUP_ROOT="$CASE/cg/root" ${OSBX_ENV[@]+"${OSBX_ENV[@]}"} \
    bash "$WRAPPER" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
marker() { [[ -e "$CASE/marks/ran" ]]; }
touch_marker=(touch)   # the command: touch <marker>

if [[ ! -f "$WRAPPER" ]]; then bad "N0 the stub wrapper exists: _test-fixtures/a1-outer-sandbox/stub-wrapper.sh"; fi

# ---------- stub_wrapper_inside_cap: finite memory.max and swap 0 -> the command runs under timeout ----------
V2='0::/user.slice/outer.scope
'
OSBX_ENV=()
nested_case n-cap "$V2" 4294967296 0
run_wrapper -- "${touch_marker[@]}" "$CASE/marks/ran"
check_rc "C1 stub_wrapper_inside_cap: finite memory.max and swap 0 -> the command ran and the wrapper exits 0" 0
check "C1a the command's marker file exists" "$(marker; echo $?)"
check "C2 the default time cap is 900 s (timeout 900) and below 1800" "$([[ "$(cat "$CASE/log/timeout.argv" 2>/dev/null)" == 900 ]]; echo $?)" "timeout argv: $(cat "$CASE/log/timeout.argv" 2>/dev/null)"
check "C4 inside a proven cap the wrapper starts no systemd scope of its own" "$([[ ! -e "$CASE/log/systemd.main.argv" && ! -e "$CASE/log/systemd.probe.argv" ]]; echo $?)"

nested_case n-cap-rc "$V2" 1073741824 0
run_wrapper -- bash -c 'exit 7'
check_rc "C5 the command's exit status passes through" 7

nested_case n-cap-secs "$V2" 1073741824 0
OSBX_ENV=("A1_WRAPPER_SECS=60")
run_wrapper -- "${touch_marker[@]}" "$CASE/marks/ran"
check "C3 A1_WRAPPER_SECS=60 lowers the cap (timeout 60)" "$([[ "$(cat "$CASE/log/timeout.argv" 2>/dev/null)" == 60 ]]; echo $?)" "timeout argv: $(cat "$CASE/log/timeout.argv" 2>/dev/null)"

for secs in 1800 99999 abc 0 "-5"; do
  nested_case "n-cap-bad-$secs" "$V2" 1073741824 0
  OSBX_ENV=("A1_WRAPPER_SECS=$secs")
  run_wrapper -- "${touch_marker[@]}" "$CASE/marks/ran"
  check "C3b A1_WRAPPER_SECS=$secs (not below 1800 or not a number) -> exit 99, command not run" "$([[ $RC -eq 99 ]] && ! marker; echo $?)" "exit $RC; $(head -c 300 "$CASE/err")"
done
OSBX_ENV=()

nested_case n-cap-timeout "$V2" 1073741824 0
OSBX_ENV=("A1_WRAPPER_SECS=1")
run_wrapper -- sleep 30
check_rc "C6 the wrapper's own time cap ends the command cleanly (timeout status 124)" 124
OSBX_ENV=()

# ---------- stub_wrapper_no_cap_exits_99: every other case -> 99 and no marker ----------
no_cap() { # no_cap <label> <proc> <memory.max> <swap>
  local label=$1; shift
  nested_case "n-nocap-${label%% *}" "$@"
  run_wrapper -- "${touch_marker[@]}" "$CASE/marks/ran"
  check "stub_wrapper_no_cap_exits_99 $label -> exit 99 and no marker" "$([[ $RC -eq 99 ]] && ! marker; echo $?)" "exit $RC; stderr: $(head -c 300 "$CASE/err")"
  check "  $label: a reason is printed on stderr" "$([[ -s "$CASE/err" ]]; echo $?)"
}
no_cap "M1 memory.max is 'max' (no finite cap)" "$V2" max 0
no_cap "M2 memory.max is 0" "$V2" 0 0
no_cap "M3 memory.max is not a number" "$V2" "12x" 0
no_cap "M4 memory.max is empty" "$V2" "" 0
no_cap "S1 memory.swap.max is 'max'" "$V2" 4294967296 max
no_cap "S2 memory.swap.max is 1024 (not 0)" "$V2" 4294967296 1024
no_cap "S3 memory.swap.max is missing" "$V2" 4294967296 -
no_cap "R1 memory.max is missing" "$V2" - -
no_cap "V1 cgroup v1 (hierarchy lines with controllers only)" $'12:memory:/user.slice\n4:cpu:/user.slice\n' 4294967296 0
no_cap "V2 hybrid file (v1 lines plus the v2 line)" $'12:memory:/user.slice\n0::/user.slice/outer.scope\n' 4294967296 0
no_cap "V3 v2 line first, then a v1 line (not one pure v2 line)" $'0::/user.slice/outer.scope\n12:memory:/user.slice\n' 4294967296 0
no_cap "U1 unparsable cgroup file" 'garbage without structure' 4294967296 0
no_cap "U2 empty cgroup file" '' 4294967296 0
no_cap "U3 v2 line without an absolute path" $'0::relative/path\n' 4294967296 0
no_cap "U4 v2 path with a .. component" $'0::/a/../b\n' 4294967296 0
no_cap "U5 the root cgroup (no memory.max there)" $'0::/\n' - -

nested_case n-nocap-r2 "$V2" 4294967296 0
run_wrapper -- "${touch_marker[@]}" "$CASE/marks/ran" # control run first, then break the proc file path
env -i PATH="$CASE/shim:$STUBS:$TOOLS" HOME="$CASE" STUB_LOG="$CASE/log" A1_PROC_SELF_CGROUP="$CASE/cg/does-not-exist" A1_CGROUP_ROOT="$CASE/cg/root" \
  bash "$WRAPPER" -- touch "$CASE/marks/ran2" >"$CASE/out" 2>"$CASE/err"; RC=$?
check "stub_wrapper_no_cap_exits_99 R2 the cgroup file is unreadable (missing) -> exit 99 and no marker" "$([[ $RC -eq 99 && ! -e "$CASE/marks/ran2" ]]; echo $?)" "exit $RC"

nested_case n-nocap-r3 "$V2" 4294967296 0
chmod 000 "$CASE/cg/root/user.slice/outer.scope/memory.max"
if [[ -r "$CASE/cg/root/user.slice/outer.scope/memory.max" ]]; then skp "R3 unreadable memory.max (mode 000): running as a user that ignores file modes"
else
  run_wrapper -- "${touch_marker[@]}" "$CASE/marks/ran"
  check "stub_wrapper_no_cap_exits_99 R3 memory.max is unreadable (mode 000) -> exit 99 and no marker" "$([[ $RC -eq 99 ]] && ! marker; echo $?)" "exit $RC"
fi

# usage: no command -> 97, nothing run
nested_case n-usage "$V2" 4294967296 0
run_wrapper
check_rc "W1 no '-- <command>' -> usage, exit 97" 97
nested_case n-usage2 "$V2" 4294967296 0
run_wrapper "${touch_marker[@]}" "$CASE/marks/ran"
check "W2 a command without '--' is refused (exit 97, not run)" "$([[ $RC -eq 97 ]] && ! marker; echo $?)" "exit $RC"
OSBX_ENV=()

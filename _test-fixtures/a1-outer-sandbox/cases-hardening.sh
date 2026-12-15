#!/usr/bin/env bash
# Cases for the hardening of fix round 1 (spec 043; Samuel SEC-2..SEC-6). Sourced by run-tests.sh after cases-guardlint.sh (uses case_start, run_osbx, rh_case, rh_run, rh_skip, hp_case,
# hp_run, gm_mutant, check, check_rc, ok, bad, skp, argv_seq, SCRIPT, OSBX_PATH). Fixture sockets live under a fixture dir of the case only; no case ever connects to a socket of the host.
#
# SS   unix sockets that are reachable through a visible file system path (the network namespace does not help: a filesystem socket is reached by its path):
#      tmpfs over the directories of the known daemons (/var/snap, /var/lib/lxd, /var/lib/docker, /var/lib/libvirt, when present), and a scan of the root file system
#      plus every bind-visible directory (--ro-path, --rw-path): a socket found is covered by /dev/null (stat says character device, connect says refused);
#      one that cannot be covered safely (a name with control characters, more than 64 of them) is a setup failure (97) naming the socket
# SD   the systemd-run dollar probe: any answer but the two known ones is a setup failure (97, fail closed)
# RW   --rw-path must not overlap the common git dir, the git dir, the pointer files, the hull's own directory or a --ro-path
# HG   the helper loader is as strict as the runner's known-good check: not writable by other, not writable by a foreign group, the directory likewise, owned by the caller or root
# HP   the host tools of the git state checks (find, sha256sum, ls, sort, git) are looked up on a fixed PATH (/usr/bin:/bin), never on the caller's
#
# Mutant arms (a hull copy with one change; the named label must go red):
#   socket scan not applied -> SS1   fixed daemon dirs not hidden -> SS2   control characters accepted -> SS3   no cap on the number covered -> SS3b
#   unknown dollar probe answer accepted -> SD1   overlap check removed -> RW1..RW5   loader mode check removed -> HG1, HG2   directory check removed -> HG3   caller PATH used -> HP1

SS_DIRS=(/var/snap /var/lib/lxd /var/lib/docker /var/lib/libvirt)
ss_sock() { python3 -c 'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])' "$1"; }   # a socket file (bound, nobody listens): the fixture of every case here

ss_runs() {
  local d want got
  if [[ "$RH_MODE" = none ]]; then rh_skip "SS fixture socket in a bind-visible directory"; else
    rh_case ss1; mkdir -p -m 700 "$CASE/base" "$CASE/fx" || exit 2
    ss_sock "$CASE/fx/s"; echo keep > "$CASE/fx/keep"
    [[ -S "$CASE/fx/s" ]] || { bad "SS1 setup: the fixture socket was not made"; return 0; }
    rh_run "$CASE/wt" --ro-path "$CASE/fx" -- bash -c 'if [ -S "$1/s" ]; then echo SOCKET; elif [ -c "$1/s" ]; then echo COVERED; else echo OTHER; fi; [ -f "$1/keep" ] && echo KEEP' _ "$CASE/fx"
    check "SS1 a socket inside a bind-visible directory is not a socket inside the hull (covered: character device), the other files there stay" "$([[ "$(cat "$CASE/out")" == $'COVERED\nKEEP' ]]; echo $?)" "rc=$RC out: $(head -c 300 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
    check "SS1b the fixture socket on the host is untouched (still a socket)" "$([[ -S "$CASE/fx/s" ]]; echo $?)"
    rh_case ss3; mkdir -p -m 700 "$CASE/base" "$CASE/fx" || exit 2
    ss_sock "$CASE/fx/$(printf 'a\nb')"
    rh_run "$CASE/wt" --ro-path "$CASE/fx" -- true
    check "SS3 a socket whose name has a control character cannot be covered safely: exit 97, the socket is named, nothing started" "$([[ "$RC" -eq 97 ]] && grep -q 'socket' "$CASE/err" && grep -q "fx/a" "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 400 "$CASE/err")"
    rh_case ss3b; mkdir -p -m 700 "$CASE/base" "$CASE/fx" || exit 2
    for n in $(seq 1 66); do ss_sock "$CASE/fx/s$n" || exit 2; done
    rh_run "$CASE/wt" --ro-path "$CASE/fx" -- true
    check "SS3b more than 64 sockets found: exit 97 (too many to cover), the count is named" "$([[ "$RC" -eq 97 ]] && grep -qi 'too many' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 400 "$CASE/err")"
  fi
  # the daemons' directories: what is present on THIS host must be a tmpfs argument, what is absent must not be (a stub bwrap logs the argv)
  case_start ss2; run_osbx "$CASE/wt" -- true
  for d in "${SS_DIRS[@]}"; do
    want=absent; [[ -d "$d" ]] && want=present
    got=absent; argv_seq "$CASE/log/bwrap.main.argv" --tmpfs "$d" && got=present
    check "SS2 $d: tmpfs over it exactly when it exists on this host ($want)" "$([[ "$got" = "$want" ]]; echo $?)" "got $got, want $want"
  done
}
ss_runs
gm_mutant "socket scan not applied" ss_runs SS1 'osbx_sock_mask || return $OSBX_EXIT_SETUP' 'true'
gm_mutant "daemon directories not hidden" ss_runs SS2 'OSBX_SOCK_DIRS=(/var/snap /var/lib/lxd /var/lib/docker /var/lib/libvirt)' 'OSBX_SOCK_DIRS=()'
gm_mutant "control characters accepted" ss_runs SS3 '*[[:cntrl:]]*) osbx_err "cannot cover the socket' '*[[:cntrl:]][[:cntrl:]][[:cntrl:]][[:cntrl:]]*) osbx_err "cannot cover the socket'
gm_mutant "no cap on the sockets covered" ss_runs SS3b 'OSBX_SOCK_MAX=64' 'OSBX_SOCK_MAX=9999'

sd_runs() {
  case_start sd1; OSBX_ENV=(STUB_SD_PROBE_OUT=garbage); run_osbx "$CASE/wt" -- true
  check "SD1 the dollar probe answers something unknown: exit 97, nothing started" "$([[ "$RC" -eq 97 ]] && ! test -e "$CASE/log/bwrap.main.calls"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  check "SD1b the message names the probe" "$(grep -qi 'dollar' "$CASE/err"; echo $?)" "err: $(head -c 300 "$CASE/err")"
  case_start sd2; OSBX_ENV=(STUB_SD_PROBE_OUT='$'); run_osbx "$CASE/wt" -- true
  check_rc "SD2 control: the probe says systemd expands dollars (the known answer): the run goes on" 0
  case_start sd3; OSBX_ENV=(STUB_SD_PROBE_OUT='$$'); run_osbx "$CASE/wt" -- true
  check_rc "SD3 control: the probe says systemd does not expand (the other known answer): the run goes on" 0
}
sd_runs
gm_mutant "unknown dollar probe answer accepted" sd_runs SD1 '*) osbx_err "systemd-run printed an unexpected answer to the dollar probe; refusing to run (the words of the command could reach the payload changed)"; return $OSBX_EXIT_SETUP;;' '*) OSBX_SD_EXPANDS=0;;'

rw_runs() {
  local g
  case_start rw1; mkdir -p "$CASE/scratch" "$CASE/ro" "$CASE/ro/inner" "$CASE/hull"; chmod 755 "$CASE/scratch" "$CASE/ro" "$CASE/ro/inner" "$CASE/hull"
  git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init
  cp "$SCRIPT" "$CASE/hull/outer-sandbox.sh"; cp "${SCRIPT%/*}/outer-sandbox-prefix.sh" "${SCRIPT%/*}/rm-guard.sh" "$CASE/hull/" 2>/dev/null; chmod 755 "$CASE/hull"/*.sh
  run_osbx "$CASE/wt" --rw-path "$CASE/scratch" -- true
  check_rc "RW0 control: a disjoint scratch directory is accepted" 0
  mkdir -p "$CASE/wt/.git/rwsub"; chmod 755 "$CASE/wt/.git" "$CASE/wt/.git/rwsub"   # not group-writable: the overlap rule is what must refuse
  run_osbx "$CASE/wt" --rw-path "$CASE/wt/.git" -- true
  check "RW1 --rw-path equal to the common git dir: exit 97, named" "$([[ "$RC" -eq 97 ]] && grep -q 'overlap' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  run_osbx "$CASE/wt" --rw-path "$CASE/wt/.git/rwsub" -- true
  check_rc "RW2 --rw-path below the git dir (a place where a hook would live): exit 97" 97
  run_osbx "$CASE/wt" --rw-path "$CASE/wt" -- true
  check_rc "RW3 --rw-path above the git dir (the work tree itself holds it): exit 97" 97
  run_osbx "$CASE/wt" --ro-path "$CASE/ro" --rw-path "$CASE/ro/inner" -- true
  check_rc "RW4 --rw-path below a --ro-path (it would make the read-only tree writable): exit 97" 97
  run_osbx "$CASE/wt" --ro-path "$CASE/ro/inner" --rw-path "$CASE/ro" -- true
  check_rc "RW4b --rw-path above a --ro-path: exit 97" 97
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" bash "$CASE/hull/outer-sandbox.sh" "$CASE/wt" --rw-path "$CASE/hull" -- true >"$CASE/out" 2>"$CASE/err"; RC=$?
  check_rc "RW5 --rw-path equal to the hull's own directory (script and helper would be writable): exit 97" 97
}
rw_runs
gm_mutant "overlap check removed" rw_runs RW1 'osbx_rw_overlap "$common" "$gitdir" || return $OSBX_EXIT_SETUP' 'true'

# HG: the helper loader (the helper is sourced and runs OUTSIDE the sandbox)
# hg_chgrp <group> <path>: chgrp, and success only when it took effect (inside the outer hull the supplementary groups map to one id and chgrp fails or changes nothing)
hg_chgrp() { chgrp "$1" "$2" 2>/dev/null && [[ -n "$(find "$2" -maxdepth 0 -group "$1" 2>/dev/null)" ]]; }
hg_runs() {
  local grp
  grp="$(for g in $(id -G); do [[ "$g" != "$(id -g)" ]] && { echo "$g"; break; }; done)"
  if [[ -z "$grp" ]]; then skp "HG1..HG3 foreign group: the caller has no group besides the primary one here"; return 0; fi
  hp_case hg1; chmod 755 "$CASE/hull"; chmod 664 "$CASE/hull/$HP_NAME"
  if hg_chgrp "$grp" "$CASE/hull/$HP_NAME"; then
    hp_run -- --help
    check_rc "HG1 helper writable by a FOREIGN group: exit 97" 97
  else skp "HG1 helper writable by a FOREIGN group: chgrp to group $grp has no effect here (the caller's groups are mapped to one id), so the file has no foreign group to test"; fi
  hp_case hg2; chmod 755 "$CASE/hull"; chmod 664 "$CASE/hull/$HP_NAME"
  hp_run -- --help
  check_rc "HG2 control: helper writable by the caller's OWN primary group (a default checkout, umask 002): accepted" 0
  hp_case hg3; chmod 775 "$CASE/hull"
  if hg_chgrp "$grp" "$CASE/hull"; then
    hp_run -- --help
    check_rc "HG3 the hull's directory writable by a foreign group: exit 97" 97
  else skp "HG3 the hull's directory writable by a foreign group: chgrp to group $grp has no effect here (the caller's groups are mapped to one id), so the directory has no foreign group to test"; fi
  hp_case hg4; chmod 757 "$CASE/hull"
  hp_run -- --help
  check_rc "HG4 the hull's directory writable by everyone: exit 97" 97
}
hg_runs
gm_mutant "helper group-write check removed" hg_runs HG1 'if osbx_unsafe_mode "$h"; then' 'if false; then'
gm_mutant "hull directory check removed" hg_runs HG3 '! osbx_unsafe_mode "$OSBX_SELF_DIR"' 'true'

# (env is not in the list below: the sandbox's first program is looked up inside it, a stub bwrap uses the sandbox PATH on the host)
# HP: a PATH that names a directory with fake host tools in front must not get them run by the hull (git state checks, mkdir, realpath, stat, bwrap, systemd-run ...): osbx_main works on the fixed host PATH from its first line (Samuel R2-1)
hpath_runs() {
  local t
  case_start hpa; mkdir -p "$CASE/evil" "$CASE/wt/sub"; chmod 755 "$CASE/evil"
  for t in git find sha256sum ls sort uname mkdir realpath stat bwrap systemd-run timeout rm; do printf '#!/usr/bin/env bash\necho %s >> "%s"\nexec "$(PATH=/usr/bin:/bin command -v %s)" "$@"\n' "$t" "$CASE/marks/evil-ran" "$t" > "$CASE/evil/$t"; chmod 755 "$CASE/evil/$t"; done
  OSBX_PATH="$CASE/evil:$STUBS:$TOOLS"; OSBX_HOST="$STUBS:$TOOLS"   # the caller's PATH has the fake tools in front; the hull's host tools come from its fixed path (the test seam names the stubs)
  run_osbx "$CASE/wt" -- true
  check_rc "HP0 the run itself works with fake tools in front of PATH" 0
  check "HP1 none of the fake host tools was taken from the caller's PATH by the hull's host-side checks" "$([[ ! -s "$CASE/marks/evil-ran" ]]; echo $?)" "ran: $(sort -u "$CASE/marks/evil-ran" 2>/dev/null | tr '\n' ' ')"
  OSBX_PATH="$STUBS:$TOOLS"; OSBX_HOST=""
}
hpath_runs
gm_mutant "caller PATH used for the host tools" hpath_runs HP1 'OSBX_HOST_PATH=${A1_OUTER_HOST_PATH:-$OSBX_FIXED_PATH}' 'OSBX_HOST_PATH=$PATH'
gm_mutant "osbx_main keeps the caller's PATH" hpath_runs HP1 'PATH=$OSBX_HOST_PATH   # R2-1' ':'

# HL (Samuel R3-1): the helper loader runs at script load, before osbx_main could check the test seam: it must never take a tool from the seam (A1_OUTER_HOST_PATH=.:/usr/bin and a ./realpath in the cwd)
hl_runs() {
  local t
  case_start hl; mkdir -p "$CASE/evilcwd"; chmod 755 "$CASE/evilcwd"
  for t in realpath stat id; do printf '#!/usr/bin/env bash\necho %s >> "%s"\nexec "$(PATH=/usr/bin:/bin command -v %s)" "$@"\n' "$t" "$CASE/marks/loader-ran" "$t" > "$CASE/evilcwd/$t"; chmod 755 "$CASE/evilcwd/$t"; done
  ( cd "$CASE/evilcwd" && env -i PATH="$STUBS:$TOOLS" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_HOST_PATH=.:/usr/bin bash "$SCRIPT" --help >"$CASE/out" 2>"$CASE/err" ); RC=$?
  check "HL1 A1_OUTER_HOST_PATH=.:/usr/bin with fake realpath, stat, id in the cwd: the loader ran none of them" "$([[ ! -s "$CASE/marks/loader-ran" ]]; echo $?)" "ran: $(sort -u "$CASE/marks/loader-ran" 2>/dev/null | tr '\n' ' ') rc=$RC"
}
hl_runs
gm_mutant "loader takes its tools from the seam" hl_runs HL1 'local PATH=$OSBX_FIXED_PATH self h m' 'local PATH=$OSBX_HOST_PATH self h m'
gm_mutant "unsafe-mode check takes its tools from the seam" hl_runs HL1 'local PATH=$OSBX_FIXED_PATH m g;' 'local PATH=$OSBX_HOST_PATH m g;'

# ND (CI shape, fix round 3): the hull works on a fixed PATH, but node must be found where the caller has it (CI: /opt/hostedtoolcache/...). It is resolved ONCE from the caller's PATH, absolute
# entries only, or taken from A1_OUTER_NODE. Hull tools without node (a host dir that lacks it) stand in for a host whose /usr/bin has no node.
nd_setup() { # nd_setup <name>: rh_case with an outer_sandbox config, a recording node in $CASE/nodebin, a host tool dir without node in $CASE/hosttools
  local t p real; real="$(type -P node)"
  rh_case "$1"; mkdir -p -m 700 "$CASE/base" || exit 2
  px_commit '{"outer_sandbox":{"network":"off"}}'
  mkdir -p -m 755 "$CASE/nodebin" "$CASE/hosttools" "$CASE/evilcwd" || exit 2
  printf '#!/bin/sh\necho real >> "%s"\nexec "%s" "$@"\n' "$CASE/marks/node-real" "$real" > "$CASE/nodebin/node"; chmod 755 "$CASE/nodebin/node"
  printf '#!/bin/sh\necho evil >> "%s"\nexec "%s" "$@"\n' "$CASE/marks/node-evil" "$real" > "$CASE/evilcwd/node"; chmod 755 "$CASE/evilcwd/node"
  for t in "$TOOLS"/*; do [[ "${t##*/}" = node ]] || ln -s "$(readlink -f "$t")" "$CASE/hosttools/${t##*/}"; done
  for t in bwrap systemd-run printf; do p="$(PATH="$RH_PATH" type -P "$t")" && ln -sf "$p" "$CASE/hosttools/$t"; done
}
nd_run() { # nd_run <caller PATH> <cwd> [env...]: the real hull on the host dir without node; status in RC
  local cp=$1 cwd=$2; shift 2
  ( cd "$cwd" && env -i PATH="$cp" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" \
      A1_OUTER_HOST_PATH="$CASE/hosttools" "$@" bash "$SCRIPT" "$CASE/wt" -- true >"$CASE/out" 2>"$CASE/err" ); RC=$?
}
nd_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "ND node found on the caller's PATH"; return 0; fi
  nd_setup nd1; nd_run "$CASE/nodebin:$RH_PATH" "$CASE"
  check "ND1 node only in a custom absolute dir of the caller's PATH (the fixed host PATH has none): the config is read, the run passes" "$([[ "$RC" -eq 0 && -s "$CASE/marks/node-real" ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  nd_setup nd2; nd_run ".:$CASE/nodebin:$RH_PATH" "$CASE/evilcwd"
  check "ND2 a '.' entry with a fake node in the cwd in front of PATH: the fake is never run" "$([[ ! -s "$CASE/marks/node-evil" ]]; echo $?)" "rc=$RC ran: $(cat "$CASE/marks/node-evil" 2>/dev/null)"
  nd_setup nd3; nd_run "$RH_PATH" "$CASE" "A1_OUTER_NODE=$CASE/nodebin/node"
  check "ND3 A1_OUTER_NODE (absolute, as the runner sets it): that node reads the config" "$([[ "$RC" -eq 0 && -s "$CASE/marks/node-real" ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  nd_setup nd4; nd_run "$RH_PATH" "$CASE" "A1_OUTER_NODE=nodebin/node"
  check "ND4 a relative A1_OUTER_NODE: exit 97" "$([[ "$RC" -eq 97 ]] && grep -q 'absolute' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  nd_setup nd5; nd_run "relative/bin:$CASE/nodebin:$RH_PATH" "$CASE"
  check "ND5 a relative entry in front of an absolute one: the absolute node is used" "$([[ "$RC" -eq 0 && -s "$CASE/marks/node-real" ]]; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
}
nd_runs
gm_mutant "node looked up on the fixed PATH only" nd_runs ND1 '  IFS=: read -ra parts <<<"$OSBX_CALLER_PATH"' '  IFS=: read -ra parts <<<""'
gm_mutant "relative PATH entries used for node" nd_runs ND2 '    case "$e" in /*) ;; *) continue;; esac   # relative' '    case "$e" in /*) ;; *) ;; esac   # relative'
gm_mutant "A1_OUTER_NODE not checked for an absolute path" nd_runs ND4 'case "$c" in /*) ;; *) osbx_err "refusing: A1_OUTER_NODE must be an absolute path"; return 1;; esac' ':'

# HV: the test seam A1_OUTER_HOST_PATH takes absolute directories only (a relative or empty entry would put the work tree or the current directory on the hull's tool path)
hv_runs() {
  case_start hv
  OSBX_ENV=(A1_OUTER_HOST_PATH="rel/bin:/usr/bin"); run_osbx "$CASE/wt" -- true
  check "HV1 a relative entry in A1_OUTER_HOST_PATH: exit 97, nothing started" "$([[ "$RC" -eq 97 ]] && grep -q 'absolute directories' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  OSBX_ENV=(A1_OUTER_HOST_PATH="/usr/bin::/bin"); run_osbx "$CASE/wt" -- true
  check_rc "HV2 an empty entry (current directory): exit 97" 97
  OSBX_ENV=()
}
hv_runs
gm_mutant "relative host path accepted" hv_runs HV1 '*::*|*:[!/]*) osbx_err "refusing: A1_OUTER_HOST_PATH' 'x) osbx_err "refusing: A1_OUTER_HOST_PATH'

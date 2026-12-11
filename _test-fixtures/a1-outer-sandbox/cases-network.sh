#!/usr/bin/env bash
# Cases for the network rules of the outer sandbox hull (spec 043 Wave 3: FR-003, FR-012, FR-013, FR-014). Sourced by run-tests.sh after
# cases-gitmeta.sh (uses gm_mutant, rh_* helpers, run_osbx, check, check_rc, nothing_started).
#
# What the owner approved (record 2026-12-10-spec-043-hulle-freigabe, an amendment of spec 037 "stays online"): the hull has NO network by
# default (--unshare-net); the network is on only for network "on" in the trusted config (a stub function until Wave 4) or A1_OUTER_NETWORK=1.
#
# Two layers: NS/NN/NC/NO/NV/NG/NI/NH are stub cases (the argv the hull builds); NP are probes through the REAL hull and a real bwrap
# (skipped by name where RH_MODE=none). The probes are loopback only: the host side (net-host.py) starts its own listeners, the payload
# (payload-net.sh) only connects and closes, the "external" address is TEST-NET-1 and fails at connect() with ENETUNREACH (no route in
# the private net namespace), so no packet leaves. No gh call, no internet.
#
# Mutant arms (each is re-inserted into a copy of the hull; the named label must go red):
#   default online (the 043b logic)            -> NS1, NP1a..NP1d
#   DNS bind kept with the network off         -> NS2
#   tmpfs /tmp, /run, /var/tmp removed         -> NS3a, NS3b, NS3c (argv); tmpfs /var/tmp removed also NP1c (a host socket in the scratch root)
#   gh dir bound without A1_OUTER_GH=1         -> NS4
#   A1_OUTER_NETWORK not read / config not read-> NN1 / NC1
#   network warning dropped                    -> NN3
#   A1_OUTER_OFFLINE no longer wins            -> NO3
#   install refusal also with the network off  -> NI4; refusal removed with the network on -> NI1
#   gh refusal removed                         -> NG1
#   always --unshare-net (network never on)    -> NN1, NP2

NET_RESOLVE_NAME="resolve"

# src_osbx <config answer> <script args...>: like run_osbx, but through osbx_main of the SOURCED hull with outer_config_network replaced by a
# function that prints <config answer> and the DNS dir replaced by $CASE/resolve (so "bound or not" is measurable on every host).
src_osbx() {
  local ans=$1; shift
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" NETANS="$ans" RESDIR="$CASE/$NET_RESOLVE_NAME" \
    ${OSBX_ENV[@]+"${OSBX_ENV[@]}"} bash -c '. "$1" || exit 2; shift; outer_config_network() { echo "$NETANS"; }; OSBX_RESOLVE_DIR=$RESDIR; osbx_main "$@"; exit $?' \
    osbx-src "$SCRIPT" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}

# net_case <name> [env...]: stub case dir with a fake gh dir and a fake DNS dir
net_case() {
  case_start "$1"; shift
  mkdir -p "$CASE/ghdir" "$CASE/$NET_RESOLVE_NAME" && echo "oauth_token: secret-token-value" > "$CASE/ghdir/hosts.yml" || exit 2
  OSBX_ENV=("A1_OUTER_GH_DIR=$CASE/ghdir" "$@")
}
net_argv() { echo "$CASE/log/bwrap.main.argv"; }
net_warnings() { grep -c 'WARNING: the network is ON' "$CASE/err"; }

# ---------- FR-012: default off, isolation of the filesystem sockets, no gh dir ----------
net_stub_default() {
  net_case ns-default
  src_osbx off "$CASE/wt" -- true
  local A; A=$(net_argv)
  check_rc "NS0 default run" 0
  check "NS1 default: --unshare-net is in the bwrap argv" "$(grep -qx -- '--unshare-net' "$A"; echo $?)" "argv: $(tr '\n' ' ' < "$A" 2>/dev/null)"
  check "NS2 default: the DNS dir is not bound (network off)" "$(! grep -qF -- "$CASE/$NET_RESOLVE_NAME" "$A"; echo $?)"
  check "NS3a tmpfs over /tmp" "$(argv_seq "$A" --tmpfs /tmp; echo $?)"
  check "NS3b tmpfs over /run (the host's D-Bus, ssh-agent and docker sockets are hidden)" "$(argv_seq "$A" --tmpfs /run; echo $?)"
  check "NS3c tmpfs over /var/tmp" "$(argv_seq "$A" --tmpfs /var/tmp; echo $?)"
  check "NS4 default: no gh dir, no .config/gh, no vault, no token in the argv" "$(! grep -Eq "ghdir|\.config/gh|hosts\.yml|N3URAL-Vault|secret-" "$A"; echo $?)"
  check "NS5 default: no network warning, no deprecation note" "$([[ "$(net_warnings)" -eq 0 ]] && ! grep -qi 'deprecated' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
net_stub_default
net_stub_on() {
  net_case nn-env "A1_OUTER_NETWORK=1"
  src_osbx off "$CASE/wt" -- true
  local A; A=$(net_argv)
  check_rc "NN0 A1_OUTER_NETWORK=1 run" 0
  check "NN1 A1_OUTER_NETWORK=1: no --unshare-net" "$(! grep -qx -- '--unshare-net' "$A"; echo $?)"
  check "NN2 A1_OUTER_NETWORK=1: the DNS dir is bound read-only" "$(argv_seq "$A" --ro-bind "$CASE/$NET_RESOLVE_NAME" "$CASE/$NET_RESOLVE_NAME"; echo $?)"
  check "NN3 A1_OUTER_NETWORK=1: exactly one warning line naming the exposure" "$([[ "$(net_warnings)" -eq 1 ]] && grep -q 'abstract unix sockets' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  check "NN4 A1_OUTER_NETWORK=1 alone does not bind the gh dir" "$(! grep -Eq "ghdir|\.config/gh" "$A"; echo $?)"
  local v
  for v in 0 yes true ""; do
    net_case nv-other "A1_OUTER_NETWORK=$v"
    src_osbx off "$CASE/wt" -- true
    check "NV1 A1_OUTER_NETWORK='$v' is not exactly 1: network stays off" "$(grep -qx -- '--unshare-net' "$(net_argv)" && [[ "$(net_warnings)" -eq 0 ]]; echo $?)"
  done
}
net_stub_on
net_stub_cfg() {
  net_case nc-cfg
  src_osbx on "$CASE/wt" -- true
  local A; A=$(net_argv)
  check "NC1 network \"on\" from the trusted config: no --unshare-net and the DNS dir is bound" "$(! grep -qx -- '--unshare-net' "$A" && grep -qF -- "$CASE/$NET_RESOLVE_NAME" "$A"; echo $?)"
  check "NC2 network \"on\" from the trusted config: one warning line" "$([[ "$(net_warnings)" -eq 1 ]]; echo $?)"
  net_case nc-cfg-other
  src_osbx maybe "$CASE/wt" -- true
  check "NC3 any config answer other than on keeps the network off" "$(grep -qx -- '--unshare-net' "$(net_argv)"; echo $?)"
}
net_stub_cfg
net_stub_offline() {
  net_case no-off "A1_OUTER_OFFLINE=1"
  src_osbx off "$CASE/wt" -- true
  check "NO1 A1_OUTER_OFFLINE=1 is accepted and the network stays off" "$([[ "$RC" -eq 0 ]] && grep -qx -- '--unshare-net' "$(net_argv)"; echo $?)"
  check "NO2 it prints exactly one deprecation note" "$([[ "$(grep -c 'A1_OUTER_OFFLINE is deprecated' "$CASE/err")" -eq 1 ]]; echo $?)" "err: $(cat "$CASE/err")"
  net_case no-both "A1_OUTER_OFFLINE=1" "A1_OUTER_NETWORK=1"
  src_osbx on "$CASE/wt" -- npm ci
  local A; A=$(net_argv)
  check "NO3 A1_OUTER_OFFLINE=1 wins over A1_OUTER_NETWORK=1 and the config: --unshare-net, no DNS bind, no warning, install not refused" "$([[ "$RC" -ne 97 ]] && grep -qx -- '--unshare-net' "$A" && ! grep -qF -- "$CASE/$NET_RESOLVE_NAME" "$A" && [[ "$(net_warnings)" -eq 0 ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  net_case no-zero "A1_OUTER_OFFLINE=0"
  src_osbx off "$CASE/wt" -- true
  check "NO4 A1_OUTER_OFFLINE=0 is not exactly 1: no deprecation note, network off by default" "$(grep -qx -- '--unshare-net' "$(net_argv)" && ! grep -qi 'deprecated' "$CASE/err"; echo $?)"
}
net_stub_offline

# ---------- FR-003: gh needs the network ----------
net_stub_gh() {
  net_case ng-off "A1_OUTER_GH=1"
  src_osbx off "$CASE/wt" -- true
  check_rc "NG1 A1_OUTER_GH=1 with the network off is refused" 97
  check "NG2 refused before anything was created (no base dir, no run dir, stubs idle)" "$([[ ! -e "$CASE/base" ]] && nothing_started; echo $?)"
  check "NG3 the message names A1_OUTER_NETWORK=1 and that gh has nothing to reach" "$(grep -q 'A1_OUTER_NETWORK=1' "$CASE/err" && grep -qi 'nothing to reach' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  net_case ng-on "A1_OUTER_GH=1" "A1_OUTER_NETWORK=1"
  src_osbx off "$CASE/wt" -- true
  local A; A=$(net_argv)
  check_rc "NG4 A1_OUTER_GH=1 with A1_OUTER_NETWORK=1 runs" 0
  check "NG5 the gh dir is bound read-only below the run home" "$(grep -qxF -- "$CASE/ghdir" "$A" && grep -q '/home/.config/gh$' "$A"; echo $?)"
  check "NG6 both warnings are printed (network, then gh token)" "$([[ "$(net_warnings)" -eq 1 ]] && grep -q 'can read the gh token' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  net_case ng-cfg "A1_OUTER_GH=1"
  src_osbx on "$CASE/wt" -- true
  check_rc "NG7 A1_OUTER_GH=1 with network \"on\" from the config runs" 0
}
net_stub_gh

# ---------- FR-013: install commands are refused only while the network is on ----------
net_stub_install() {
  local c
  for c in "npm ci" "pip install requests" "uv sync" "bash -c npm_ci"; do
    case "$c" in "bash -c npm_ci") set -- bash -c 'npm ci && echo done';; *) set -- $c;; esac
    net_case ni-on "A1_OUTER_NETWORK=1"
    src_osbx off "$CASE/wt" -- "$@"
    check "NI1 [$c] with the network on: refused with 97, nothing created, message says the network is on and to fetch outside" "$([[ "$RC" -eq 97 && ! -e "$CASE/base" ]] && nothing_started && grep -qi 'network is on' "$CASE/err" && grep -qi 'outside the sandbox' "$CASE/err"; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  done
  net_case ni-cfg
  src_osbx on "$CASE/wt" -- npm ci
  check_rc "NI2 npm ci with network \"on\" from the config: refused" 97
  net_case ni-off
  src_osbx off "$CASE/wt" -- npm ci
  check "NI4 npm ci with the network off is NOT refused: it reaches the sandbox with --unshare-net and fails by itself (127: npm absent)" "$([[ "$RC" -ne 97 && -e "$(net_argv)" ]] && grep -qx -- '--unshare-net' "$(net_argv)"; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  net_case ni-off-other "A1_OUTER_NETWORK=0"
  src_osbx off "$CASE/wt" -- pip install requests
  check "NI5 A1_OUTER_NETWORK=0 (network stays off): pip install is not refused" "$([[ "$RC" -ne 97 && -e "$(net_argv)" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
  net_case ni-notinstall "A1_OUTER_NETWORK=1"
  src_osbx off "$CASE/wt" -- npm test
  check "NI6 a non-install command with the network on is not refused" "$([[ "$RC" -ne 97 && -e "$(net_argv)" ]]; echo $?)"
}
net_stub_install

# ---------- --help ----------
net_stub_help() {
  case_start nh-help
  run_osbx --help
  local H="$CASE/out" flat
  flat=$(tr '\n' ' ' < "$H" | tr -s ' ')
  check "NH1 --help states that the sandbox has no network by default (--unshare-net)" "$(grep -q -- '--unshare-net' "$H" && grep -qi 'no network by default' <<<"$flat"; echo $?)"
  check "NH2 --help names A1_OUTER_NETWORK=1 and the warning it brings" "$(grep -q 'A1_OUTER_NETWORK=1' "$H" && grep -qi 'warning' "$H"; echo $?)"
  check "NH3 --help marks A1_OUTER_OFFLINE as deprecated" "$(grep -q 'A1_OUTER_OFFLINE' "$H" && grep -qi 'deprecated' "$H"; echo $?)"
  check "NH4 --help says that other ways to run foreign code are not detected" "$(grep -qi 'other ways to run foreign code are not detected' <<<"$flat"; echo $?)"
  check "NH5 --help says install commands are refused only while the network is on" "$(grep -qi 'refused with exit 97 only while the network is on' <<<"$flat"; echo $?)"
  check "NH6 --help says A1_OUTER_GH=1 needs the network and is refused (97) without it" "$(grep -qi 'A1_OUTER_GH=1 with the network off is refused' <<<"$flat"; echo $?)"
  check "NH7 --help no longer calls the offline variable mandatory or the default online" "$(! grep -qi 'mandatory' "$H" && ! grep -qi 'default is online' "$H"; echo $?)"
}
net_stub_help

# ---------- FR-014: probes through the REAL hull ----------
# net_real <label> <mode off|on> [hull env...]: one real run of payload-net.sh in a fresh case; $CASE/out has the probe lines,
# $CASE/report the host side counts of the listeners (HOSTSAW ...). The payload lives in the worktree (the real home is hidden inside).
net_real() {
  local mode=$1; shift
  rh_case "$1"; shift
  RH_ENV=("$@")
  mkdir -p "$CASE/sock" || exit 2
  cp "$SUITE_DIR/payload-net.sh" "$CASE/wt/payload-net.sh" || exit 2
  local args=(off @PORT@ @ABSTRACT@ @HOSTSOCK@ @WTSOCK@ "${SSH_AUTH_SOCK:--}")
  [[ "$mode" = on ]] && args=(on @PORT@ @ABSTRACT@)
  env -i PATH="$RH_PATH" ${RH_HOSTP:+A1_OUTER_HOST_PATH="$RH_HOSTP"} XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 \
    A1_OUTER_BASE="$CASE/base" ${RH_ENV[@]+"${RH_ENV[@]}"} \
    python3 -I "$SUITE_DIR/net-host.py" "$CASE/report" "$CASE/sock" "$CASE/wt/w.sock" -- \
    bash "$SCRIPT" "$CASE/wt" -- bash ./payload-net.sh "${args[@]}" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
# net_saw <key>: the count the host listener <key> (tcp, abstract, hostsock, wtsock) accepted
net_saw() { sed -n "s/.*[ ]$1=\([0-9]*\).*/\1/p" "$CASE/report" 2>/dev/null | head -1; }

net_probe_off() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "NP1 network probes with the network off"; return 0; fi
  net_real off np-off
  local O="$CASE/out" other
  check_rc "NP1 run through the real hull, network off (default)" 0
  check "NP1a loopback: a connect to the host's 127.0.0.1 listener fails" "$(grep -q '^REFUSED tcp-loopback' "$O" && [[ "$(net_saw tcp)" = 0 ]]; echo $?)" "out: $(head -c 500 "$O")" "err: $(head -c 400 "$CASE/err")"
  check "NP1b external address (TEST-NET-1) fails at connect with ENETUNREACH: no route, no packet" "$(grep -q '^REFUSED external errno=101' "$O"; echo $?)" "out: $(head -c 500 "$O")"
  check "NP1c filesystem unix socket of the host (a socket in the scratch root, D-Bus, docker, X11, ssh-agent paths) fails" "$(grep -q '^REFUSED fs-hostsock' "$O" && [[ "$(net_saw hostsock)" = 0 ]]; echo $?)" "out: $(head -c 500 "$O")"
  other=$(grep '^CONNECTED' "$O" | grep -v '^CONNECTED fs-worktree$')
  check "NP1c2 none of the fixed host socket paths (/run/user/<uid>/bus, docker.sock, /tmp/.X11-unix/X*, ssh-agent) connects" "$([[ -z "$other" ]]; echo $?)" "connected: $other"
  check "NP1d abstract unix socket created by the host before the start is not reachable" "$(grep -q '^REFUSED abstract' "$O" && [[ "$(net_saw abstract)" = 0 ]]; echo $?)" "out: $(head -c 500 "$O")"
  check "NP1e positive control of the socket probe: the repo's own socket below the worktree connects" "$(grep -q '^CONNECTED fs-worktree' "$O" && [[ "$(net_saw wtsock)" -ge 1 ]]; echo $?)" "out: $(head -c 500 "$O")"
  check "NP1f no network warning in the default run" "$([[ "$(net_warnings)" -eq 0 ]]; echo $?)"
}
net_probe_off
net_probe_on() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "NP2 positive network probe"; return 0; fi
  net_real on np-on "A1_OUTER_NETWORK=1"
  local O="$CASE/out"
  check_rc "NP2 run through the real hull, A1_OUTER_NETWORK=1" 0
  check "NP2a positive probe: the connect to the host's 127.0.0.1 listener succeeds and the listener saw it" "$(grep -q '^CONNECTED tcp-loopback' "$O" && [[ "$(net_saw tcp)" -ge 1 ]]; echo $?)" "out: $(head -c 500 "$O")" "err: $(head -c 400 "$CASE/err")"
  check "NP2b with the network on the host's abstract socket IS reachable (the exposure the warning names; proves the NP1d probe can see it)" "$(grep -q '^CONNECTED abstract' "$O" && [[ "$(net_saw abstract)" -ge 1 ]]; echo $?)"
  check "NP2c exactly one warning line" "$([[ "$(net_warnings)" -eq 1 ]]; echo $?)" "err: $(cat "$CASE/err")"
  net_real on np-on-offline "A1_OUTER_NETWORK=1" "A1_OUTER_OFFLINE=1"
  check "NP2d A1_OUTER_OFFLINE=1 wins: the same connect fails" "$(grep -q '^REFUSED tcp-loopback' "$CASE/out" && [[ "$(net_saw tcp)" = 0 ]]; echo $?)" "out: $(head -c 500 "$CASE/out")"
}
net_probe_on

# ---------- mutant arms ----------
if [[ -f "$SCRIPT" ]]; then
  gm_mutant "default online (043b)" net_stub_default NS1 '  OSBX_NET=off
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]' '  OSBX_NET=on
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]'
  gm_mutant "DNS bind kept with the network off" net_stub_default NS2 'bw+=(--unshare-net)' 'bw+=(--unshare-net); [ -d "$OSBX_RESOLVE_DIR" ] && bw+=(--ro-bind "$OSBX_RESOLVE_DIR" "$OSBX_RESOLVE_DIR")'
  gm_mutant "tmpfs /tmp removed" net_stub_default NS3a '--proc /proc --tmpfs /tmp)' '--proc /proc)'
  gm_mutant "tmpfs /run removed" net_stub_default NS3b 'bw+=(--tmpfs /run)' ':'
  gm_mutant "tmpfs /var/tmp removed" net_stub_default NS3c 'if osbx_tmpfs_vartmp; then bw+=(--tmpfs /var/tmp); fi' ':'
  gm_mutant "gh dir bound without A1_OUTER_GH=1" net_stub_default NS4 'if [ "${A1_OUTER_GH:-}" = 1 ]; then
    gh_dir=' 'if true; then
    gh_dir='
  gm_mutant "A1_OUTER_NETWORK not read" net_stub_on NN1 '[ "${A1_OUTER_NETWORK:-}" = 1 ] ||' 'false ||'
  gm_mutant "network warning dropped" net_stub_on NN3 'if [ "$OSBX_NET" = on ]; then
    osbx_err "WARNING' 'if false; then
    osbx_err "WARNING'
  gm_mutant "config not read" net_stub_cfg NC1 '|| [ "$(outer_config_network)" = on ]' '|| false'
  gm_mutant "OFFLINE=1 no longer wins" net_stub_offline NO3 'if [ "${A1_OUTER_OFFLINE:-}" = 1 ]; then
    osbx_err' 'if false; then
    osbx_err'
  gm_mutant "install refusal also with the network off" net_stub_install NI4 'if [ "$OSBX_NET" = on ] && osbx_is_install_cmd "$@"; then' 'if osbx_is_install_cmd "$@"; then'
  gm_mutant "install refusal removed" net_stub_install NI1 'if [ "$OSBX_NET" = on ] && osbx_is_install_cmd "$@"; then' 'if false; then'
  gm_mutant "gh refusal removed" net_stub_gh NG1 'if [ "${A1_OUTER_GH:-}" = 1 ] && [ "$OSBX_NET" != on ]; then' 'if false; then'
  if [[ "$RH_MODE" != none ]]; then
    gm_mutant "default online (043b), real probes" net_probe_off NP1a 'OSBX_NET=off
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]' 'OSBX_NET=on
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]'
    gm_mutant "default online (043b), abstract probe" net_probe_off NP1d 'OSBX_NET=off
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]' 'OSBX_NET=on
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]'
    gm_mutant "tmpfs /var/tmp removed, real host socket probe" net_probe_off NP1c 'if osbx_tmpfs_vartmp; then bw+=(--tmpfs /var/tmp); fi' ':'
    gm_mutant "network never on (always --unshare-net), positive probe" net_probe_on NP2a '    OSBX_NET=on
  fi' '    OSBX_NET=off
  fi'
  fi
fi

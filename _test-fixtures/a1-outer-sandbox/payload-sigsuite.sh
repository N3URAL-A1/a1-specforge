#!/usr/bin/env bash
# Payload of the signal cases (cases-signals.sh, spec 048-hull-init-process, roadmap 059): runs inside the hull as the COMMAND of a real run.
# Runs only inside the outer sandbox: A1_OUTER_SANDBOX=1 comes from the hull's own --setenv; anything else exits 2 before a single change is made.
# Modes (cwd = the worktree):
#   suite                               an ai-harness-like signal suite (launcher stand-in, rc_hardcap-style forwarder, SigIgn of a child, no child left);
#                                       one "OK <check>", "BAD <check>" or "SKIP <check>" line per check, then "TOTAL <n>"; exit 0 only when no check is BAD
#   trap <SIG[,SIG]...> <marker> <code> writes "started" to <marker> once the traps are set; a trapped signal writes "got <SIG>" and exits <code>
#   stubborn <marker> <token>           traps TERM (writes "got TERM", keeps running); starts a child "sleep <token>" that ignores TERM
#   pid                                 prints "<own pid> <parent pid>" (the PID layout: bwrap's reaper is 1, the command is 2)
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
mode=${1:-}

# ---- suite mode -------------------------------------------------------------------------------------------------------------------------
SUITE_CHECKS=7
bad_n=0; total=0
report() { total=$((total + 1)); echo "$1 $2"; [ "$1" != BAD ] || bad_n=$((bad_n + 1)); }

# the launcher stand-in (the claude-rc-launch pattern): traps HUP, TERM and INT, stops its child, then dies by the same signal
LAUNCHER='
child=""
stop() { [ -z "$child" ] || { kill "$child" 2>/dev/null; wait "$child" 2>/dev/null; }; trap - "$1"; kill -s "$1" "$$"; }
trap "stop HUP" HUP; trap "stop TERM" TERM; trap "stop INT" INT
sleep 30 & child=$!
echo "ready $child"
wait "$child"
exit 9'

# launcher_status <SIG>: prints "<wait status> <child pid>"; the wait status is negative for death by a signal (python), "hung" when it did not end in 5 s
launcher_status() {
  python3 -I -c '
import signal, subprocess, sys
name = sys.argv[1]
p = subprocess.Popen(["bash", "-c", sys.argv[2], "launcher"], stdout=subprocess.PIPE, text=True, start_new_session=True)
child = p.stdout.readline().split()[1]
p.send_signal(getattr(signal, "SIG" + name))
try:
    st = p.wait(timeout=5)
except subprocess.TimeoutExpired:
    p.kill(); p.wait(); st = "hung"
print(st, child)' "$1" "$LAUNCHER" 2>/dev/null
}

# rc_hardcap-style forwarder (copy-style stand-in): runs a command as its child, forwards HUP, TERM and INT to it and ends with 128+N.
# Like a nohup-aware forwarder it keeps a signal that was already ignored when it started.
RCCAP='
my $pid = fork(); die "fork: $!" unless defined $pid;
if (!$pid) { exec @ARGV or exit 127 }
my %num = (HUP => 1, INT => 2, TERM => 15); my $got = 0;
for my $s (keys %num) { next if defined $SIG{$s} && $SIG{$s} eq "IGNORE"; $SIG{$s} = sub { $got = $num{$_[0]}; kill $_[0], $pid }; }
open(my $f, ">", $ENV{RC_READY}) or die "ready: $!"; print $f "ready\n"; close $f;
1 while waitpid($pid, 0) == -1 && $!{EINTR};
exit(128 + $got) if $got;
exit($? >> 8);'

# running <pid>: success while the process exists and is not a zombie (a finished child of this shell stays a zombie until it is waited for)
running() { local st; st="$(awk '{print $3}' "/proc/$1/stat" 2>/dev/null)"; [ -n "$st" ] && [ "$st" != Z ]; }

# rc_of <SIG>: starts the forwarder around a long sleep, sends <SIG>, waits at most 5 s: prints the exit code, or "none" when it did not end
rc_of() {
  local sig=$1 ready="$PWD/.rc-ready.$$.$1" pid i=0 rc
  : > "$ready"
  RC_READY=$ready perl -e "$RCCAP" sleep 30 >/dev/null 2>&1 &
  pid=$!
  while [ ! -s "$ready" ] && [ "$i" -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
  kill -s "$sig" "$pid" 2>/dev/null
  i=0
  while running "$pid" && [ "$i" -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
  if running "$pid"; then kill -KILL "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; echo none
  else wait "$pid"; rc=$?; echo "$rc"; fi
}

suite() {
  local have_py=0 have_perl=0 sig want res st child kids="" k left
  command -v python3 >/dev/null 2>&1 && have_py=1
  command -v perl >/dev/null 2>&1 && have_perl=1
  # 1. a child of this process has every signal at its default
  res="$(bash -c 'grep ^SigIgn /proc/self/status' | awk '{print $2}')"
  if [ "$res" = 0000000000000000 ]; then report OK "sigign-child"; else report BAD "sigign-child (SigIgn=$res)"; fi
  # 2. the launcher dies by HUP, TERM and INT (wait status -1, -15, -2)
  for sig in HUP TERM INT; do
    case $sig in HUP) want=-1;; TERM) want=-15;; INT) want=-2;; esac
    if [ "$have_py" = 0 ]; then report SKIP "launcher-$sig (no python3)"; continue; fi
    read -r st child <<<"$(launcher_status "$sig")"
    [ -z "${child:-}" ] || kids="$kids $child"
    if [ "${st:-}" = "$want" ]; then report OK "launcher-$sig"; else report BAD "launcher-$sig (wait status ${st:-none}, wanted $want)"; fi
  done
  # 3. the forwarder gives 129 on HUP and 143 on TERM
  for sig in HUP TERM; do
    case $sig in HUP) want=129;; TERM) want=143;; esac
    if [ "$have_perl" = 0 ]; then report SKIP "rc-hardcap-$sig (no perl)"; continue; fi
    res="$(rc_of "$sig")"
    if [ "$res" = "$want" ]; then report OK "rc-hardcap-$sig"; else report BAD "rc-hardcap-$sig (rc $res, wanted $want)"; fi
  done
  # 4. no child of the launchers is left
  left=""
  for k in $kids; do
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do kill -0 "$k" 2>/dev/null || break; sleep 0.1; done
    if kill -0 "$k" 2>/dev/null; then left="$left $k"; fi
  done
  if [ -z "$left" ]; then report OK "no-child-left"; else report BAD "no-child-left (still running:$left)"; fi
  echo "TOTAL $total"
  [ "$total" -eq "$SUITE_CHECKS" ] && [ "$bad_n" -eq 0 ]
}

# ---- trap / stubborn / pid --------------------------------------------------------------------------------------------------------------
case "$mode" in
  suite) suite; exit $? ;;
  trap)
    sigs=${2:?signals}; marker=${3:?marker}; code=${4:?exit code}
    for s in ${sigs//,/ }; do trap "echo 'got $s' > '$marker'; exit $code" "$s"; done
    echo started > "$marker"
    while :; do sleep 60 & wait $!; done ;;
  stubborn)
    marker=${2:?marker}; token=${3:?token}
    ( trap '' TERM; exec sleep "$token" ) &
    trap "echo 'got TERM' > '$marker'" TERM
    echo started > "$marker"
    while :; do sleep 60 & wait $!; done ;;
  pid) echo "$$ $PPID" ;;
  *) echo "usage: payload-sigsuite.sh suite | trap <SIG[,SIG]> <marker> <code> | stubborn <marker> <token> | pid" >&2; exit 64 ;;
esac

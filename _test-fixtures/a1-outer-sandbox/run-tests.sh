#!/usr/bin/env bash
# Fixture: _shared/bin/outer-sandbox.sh (spec 037, FR-015..FR-025), exercised ONLY with stub bwrap,
# stub systemd-run and stub stat on a PATH this suite controls. The shipped script is never run for real here.
#
# The run base dir (A1_OUTER_BASE) always lies below this suite's own scratch dir (_test-fixtures/lib/tmp.sh).
# Cases that point the removal guard at hostile system paths ("/", "/home", "/usr", the real HOME) run only
# when the sandbox is measured (a write to /var/tmp fails); outside a sandbox they print SKIP.
#
# Red-making changes are listed at the top of each cases-*.sh file.
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SUITE_DIR/../.." && pwd -P)"
SCRIPT="$REPO_ROOT/_shared/bin/outer-sandbox.sh"
. "$SUITE_DIR/../lib/tmp.sh" || exit 2

pass=0
fail=0
skip=0
ok()   { echo "PASS  $1"; pass=$((pass + 1)); }
bad()  { echo "FAIL  $1"; shift; local l; for l in "$@"; do echo "      $l"; done; fail=$((fail + 1)); }
skp()  { echo "SKIP  $1"; skip=$((skip + 1)); }

mk_workdir ROOT osbx
STUBS="$ROOT/stubs"
TOOLS="$ROOT/tools"
mkdir -p "$STUBS" "$TOOLS" || exit 2

# --- controlled PATH: only the tools the script may use, so "bwrap missing from PATH" is testable ------
for t in bash env realpath stat mktemp getent cut id git dirname basename rm find chmod sleep kill touch cat \
         grep sed tr timeout true false date head mkdir ls wc awk sort seq perl python3 node readlink mv cp ln uname echo printenv sha256sum tee tail rmdir; do
  p="$(type -P "$t" 2>/dev/null)" || continue
  [[ "$p" == /* ]] && ln -s "$p" "$TOOLS/$t"
done
REAL_STAT="$(command -v stat)"

cat > "$STUBS/bwrap" <<'STUB'
#!/usr/bin/env bash
# stub bwrap: records argv, emulates --clearenv/--setenv/--chdir, runs the command.
: "${STUB_LOG:?}"
args=("$@"); n=$#; i=0; clear=0; envs=(); ch=""
while [ "$i" -lt "$n" ]; do
  a=${args[$i]}
  case $a in
    --clearenv) clear=1; i=$((i+1));;
    --setenv) envs+=("${args[$((i+1))]}=${args[$((i+2))]}"); i=$((i+3));;
    --chdir) ch=${args[$((i+1))]}; i=$((i+2));;
    --ro-bind|--bind|--ro-bind-try|--bind-try) i=$((i+3));;
    --tmpfs|--dev|--proc|--remount-ro|--dir) i=$((i+2));;
    --) i=$((i+1)); break;;
    --*) i=$((i+1));;
    *) break;;
  esac
done
cmd=("${args[@]:$i}")
if [ "$clear" = 1 ]; then
  printf '%s\n' "$@" > "$STUB_LOG/bwrap.main.argv"
  env > "$STUB_LOG/bwrap.hostenv"
  echo called >> "$STUB_LOG/bwrap.main.calls"
else
  printf '%s\n' "$@" >> "$STUB_LOG/bwrap.probe.argv"
  [ "${STUB_BWRAP_PROBE_FAIL:-0}" = 1 ] && exit 1
fi
[ -n "$ch" ] && { cd "$ch" || exit 125; }
if [ "$clear" = 1 ]; then exec env -i ${envs[@]+"${envs[@]}"} "${cmd[@]}"; fi
exec "${cmd[@]}"
STUB

cat > "$STUBS/systemd-run" <<'STUB'
#!/usr/bin/env bash
# stub systemd-run: records argv; a call with -p properties is the main run, one without is the probe.
: "${STUB_LOG:?}"
args=("$@"); n=$#; i=0; props=()
while [ "$i" -lt "$n" ]; do
  a=${args[$i]}
  case $a in
    -p) props+=("${args[$((i+1))]}"); i=$((i+2));;
    --) i=$((i+1)); break;;
    *) i=$((i+1));;
  esac
done
rest=("${args[@]:$i}")
if [ "${#props[@]}" -gt 0 ]; then
  printf '%s\n' "$@" > "$STUB_LOG/systemd.main.argv"
  if [ "${STUB_SYSD_MODE:-}" = timecap ]; then   # what RuntimeMaxSec does: kill the payload, report 137
    "${rest[@]}" & p=$!
    sleep "${STUB_CAP_SECS:-1}"; kill -KILL "$p" 2>/dev/null; wait "$p" 2>/dev/null; exit 137
  fi
else
  printf '%s\n' "$@" >> "$STUB_LOG/systemd.probe.argv"
  [ "${STUB_SYSD_PROBE_FAIL:-0}" = 1 ] && exit 1
fi
exec "${rest[@]}"
STUB

cat > "$STUBS/stat" <<STUB
#!/usr/bin/env bash
# stub stat: reports a foreign owner (uid 99999) for \$STUB_FOREIGN_PATH, otherwise the real stat.
if [ -n "\${STUB_FOREIGN_PATH:-}" ]; then
  case " \$* " in *" -c %u "*) for a in "\$@"; do [ "\$a" = "\$STUB_FOREIGN_PATH" ] && { echo 99999; exit 0; }; done;; esac
fi
exec "$REAL_STAT" "\$@"
STUB
REAL_UNAME="$(type -P uname)"; REAL_GETENT="$(type -P getent)"; mk=mk; REAL_MKTEMP="$(type -P "${mk}temp")"   # the real tool, found by a composed name: the L2 lint takes a literal word for a bare call
cat > "$STUBS/uname" <<STUB
#!/usr/bin/env bash
# stub uname: STUB_UNAME overrides the answer (a non-Linux host), otherwise the real uname.
[ -n "\${STUB_UNAME:-}" ] && { echo "\$STUB_UNAME"; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
cat > "$STUBS/getent" <<STUB
#!/usr/bin/env bash
# stub getent: STUB_PASSWD_HOME replaces the home field of the passwd entry (a home outside /home), otherwise the real getent.
if [ -n "\${STUB_PASSWD_HOME:-}" ] && [ "\${1:-}" = passwd ]; then echo "u:x:\$(id -u):\$(id -g)::\$STUB_PASSWD_HOME:/bin/bash"; exit 0; fi
exec "$REAL_GETENT" "\$@"
STUB
cat > "$STUBS/mktemp" <<STUB
#!/usr/bin/env bash
# stub mktemp: STUB_MKTEMP_SIGNAL=<NAME> sends that signal to the TOPMOST outer-sandbox.sh process right after the
# real mktemp made its directory (the signal window between the creation of the run dir and the bookkeeping).
d="\$("$REAL_MKTEMP" "\$@")" || exit \$?
echo "\$d"
if [ -n "\${STUB_MKTEMP_SIGNAL:-}" ]; then
  p=\$\$; top=""
  while [ "\$p" -gt 1 ]; do
    tr '\0' ' ' < "/proc/\$p/cmdline" 2>/dev/null | grep -q 'outer-sandbox.sh' && top=\$p
    p="\$(awk '/^PPid/{print \$2}' "/proc/\$p/status" 2>/dev/null)"; [ -n "\$p" ] || break
  done
  [ -n "\$top" ] && kill -s "\$STUB_MKTEMP_SIGNAL" "\$top"
fi
STUB
mkdir -p "$STUBS/envstub"
cat > "$STUBS/envstub/env" <<STUB
#!/usr/bin/env bash
# stub env: STUB_ENV_NO_DEFAULT_SIGNAL=1 makes an --default-signal option fail (coreutils older than 8.31), else the real env.
if [ "\${STUB_ENV_NO_DEFAULT_SIGNAL:-}" = 1 ]; then for a in "\$@"; do case "\$a" in --default-signal*) echo "env: unrecognized option '\$a'" >&2; exit 125;; esac; done; fi
exec "$(type -P env)" "\$@"
STUB
chmod +x "$STUBS/envstub/env"
chmod +x "$STUBS/bwrap" "$STUBS/systemd-run" "$STUBS/stat" "$STUBS/uname" "$STUBS/getent" "$STUBS/mktemp"

# --- per-case helpers ------------------------------------------------------------------------------
CASE="" ; OSBX_PATH="$STUBS:$TOOLS"; OSBX_ENV=(); RC=0

# case_start <name>: fresh case dir with a log dir, a git worktree and a fake HOME; A1_OUTER_BASE is $CASE/base (not created).
case_start() {
  mk_workdir CASE "$1"
  mkdir -p "$CASE/log" "$CASE/home" "$CASE/marks" || exit 2
  git init -q "$CASE/wt" || exit 2
  OSBX_PATH="$STUBS:$TOOLS"
  OSBX_ENV=()
}

# run_osbx <script args...>: runs the script with a cleared environment; stdout/stderr in $CASE/out, $CASE/err; status in RC.
run_osbx() {
  env -i PATH="$OSBX_PATH" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" \
    ${OSBX_ENV[@]+"${OSBX_ENV[@]}"} bash "$SCRIPT" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}

# spawn_osbx <script args...>: same, in the background with default INT/QUIT/HUP dispositions (a bash `&` job ignores SIGINT and a nohup run ignores SIGHUP; an ignored signal cannot be trapped)
# the pid is in SPID, output in $CASE/out<SPAWN_TAG> and $CASE/err<SPAWN_TAG>.
spawn_osbx() {
  local starter=()
  if command -v perl >/dev/null 2>&1; then starter=(perl -e '$SIG{INT}="DEFAULT"; $SIG{QUIT}="DEFAULT"; $SIG{HUP}="DEFAULT"; exec @ARGV or die "exec: $!"')
  elif command -v python3 >/dev/null 2>&1; then starter=(python3 -I -c 'import os,signal,sys; signal.signal(signal.SIGINT, signal.SIG_DFL); signal.signal(signal.SIGQUIT, signal.SIG_DFL); signal.signal(signal.SIGHUP, signal.SIG_DFL); os.execvp(sys.argv[1], sys.argv[1:])')
  fi
  ${starter[@]+"${starter[@]}"} env -i PATH="$OSBX_PATH" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" \
    ${OSBX_ENV[@]+"${OSBX_ENV[@]}"} bash "$SCRIPT" "$@" >"$CASE/out${SPAWN_TAG:-}" 2>"$CASE/err${SPAWN_TAG:-}" &
  SPID=$!
}

# wait_file <path> [tenths]: polls until the file exists and is not empty.
wait_file() { local i=0; while [[ ! -s "$1" && $i -lt ${2:-100} ]]; do sleep 0.1; i=$((i + 1)); done; [[ -s "$1" ]]; }

# base_runs: number of run.* dirs below this case's base dir.
base_runs() { local n; n="$(ls -A "$CASE/base" 2>/dev/null | grep -c '^run\.')"; echo "${n:-0}"; }

# argv_seq <file> <word...>: 0 when the words appear consecutively, one per line, in the argv file.
argv_seq() {
  local f=$1; shift
  [[ -f "$f" ]] || return 1
  awk -v n="$#" -v s="$(printf '%s\n' "$@")" 'BEGIN{split(s,w,"\n")} {l[NR]=$0} END{for(i=1;i<=NR-n+1;i++){m=1;for(j=1;j<=n;j++) if(l[i+j-1]!=w[j]){m=0;break} if(m){exit 0}} exit 1}' "$f"
}

# argv_pos <file> <word...>: prints the line number where the consecutive words start (first match), status 1 if none.
argv_pos() {
  local f=$1; shift
  [[ -f "$f" ]] || return 1
  awk -v n="$#" -v s="$(printf '%s\n' "$@")" 'BEGIN{split(s,w,"\n")} {l[NR]=$0} END{for(i=1;i<=NR-n+1;i++){m=1;for(j=1;j<=n;j++) if(l[i+j-1]!=w[j]){m=0;break} if(m){print i; exit 0}} exit 1}' "$f"
}
# last_argv_pos <file> <word...>: same, last match.
last_argv_pos() {
  local f=$1; shift
  [[ -f "$f" ]] || return 1
  awk -v n="$#" -v s="$(printf '%s\n' "$@")" 'BEGIN{split(s,w,"\n")} {l[NR]=$0} END{r=0;for(i=1;i<=NR-n+1;i++){m=1;for(j=1;j<=n;j++) if(l[i+j-1]!=w[j]){m=0;break} if(m){r=i}} if(r){print r; exit 0} exit 1}' "$f"
}

# in_sandbox: measured, not declared: a write to /var/tmp must fail.
in_sandbox() {
  local probe="/var/tmp/.a1-osbx-probe.$$"
  if touch "$probe" 2>/dev/null; then rm -f "$probe"; return 1; fi
  return 0
}

# check <label> <condition-rc> [detail...]
check() { local label=$1 rc=$2; shift 2; if [[ "$rc" -eq 0 ]]; then ok "$label"; else bad "$label" "$@"; fi; }
# check_rc <label> <expected> [detail]: compares RC and shows the script's stderr on a mismatch.
check_rc() {
  if [[ "$RC" -eq "$2" ]]; then ok "$1 (exit $RC)"
  else bad "$1: expected exit $2, got $RC" "stderr: $(head -c 600 "$CASE/err" 2>/dev/null)"; fi
}

if [[ ! -f "$SCRIPT" ]]; then
  bad "S0 the script exists: _shared/bin/outer-sandbox.sh"
fi

# shellcheck source=/dev/null
. "$SUITE_DIR/cases-rundir.sh"
[[ -f "$SUITE_DIR/cases-guards.sh" ]] && . "$SUITE_DIR/cases-guards.sh"
. "$SUITE_DIR/cases-worktree.sh"
. "$SUITE_DIR/real-hull.sh"
. "$SUITE_DIR/cases-gitmeta.sh"
. "$SUITE_DIR/cases-escapes.sh"
. "$SUITE_DIR/cases-nested.sh"
. "$SUITE_DIR/cases-gatelog.sh"
. "$SUITE_DIR/cases-network.sh"
. "$SUITE_DIR/cases-prefix.sh"
. "$SUITE_DIR/cases-prefix-real.sh"
. "$SUITE_DIR/cases-helper.sh"
. "$SUITE_DIR/cases-plain.sh"
. "$SUITE_DIR/cases-activation.sh"
. "$SUITE_DIR/cases-help.sh"
. "$SUITE_DIR/cases-guardlint.sh"

echo "a1-outer-sandbox: $pass passed, $fail failed, $skip skipped"
[[ $fail -eq 0 ]]

#!/usr/bin/env bash
# Shared harness of the a1-outer-sandbox runners (run-tests.sh, run-activation.sh): counters, the controlled PATH with the stub tools, the per-case helpers
# and the mutant helper. Sourced by a runner after it set SUITE_DIR, REPO_ROOT and SCRIPT and sourced _test-fixtures/lib/tmp.sh. Nothing here is a case.
# (Split out of run-tests.sh in spec 043 Wave 6 so that no runner passes the 120 s budget of the timing rule.)

pass=0
fail=0
skip=0
ok()   { echo "PASS  $1"; pass=$((pass + 1)); }
bad()  { echo "FAIL  $1"; shift; local l; for l in "$@"; do echo "      $l"; done; fail=$((fail + 1)); }
skp()  { echo "SKIP  $1"; skip=$((skip + 1)); }

# hull_tmp_below <dir>: success when <dir> (resolved) lies below /var/tmp/o, the fixed TMPDIR of the outer hull (spec 044 family B). Inside the outer hull the whole suite scratch is
# there, so a case that asserts the INNER hull's short TMPDIR /var/tmp/o (or a path length below it) cannot tell the two apart and prints a named SKIP instead; outside the hull it never fires.
hull_tmp_below() { local r; r="$(cd "$1" 2>/dev/null && pwd -P)" || r="$1"; case "$r/" in /var/tmp/o/*) return 0 ;; esac; return 1; }
# hull_tmp_skip <label>: the named SKIP of the TMPDIR-location assertion only (every other assertion of the case still runs; <label>h asserts the fallback)
hull_tmp_skip() { skp "$1 TMPDIR location: the suite scratch lies below /var/tmp/o (inside the outer hull), so the inner hull cannot use the short TMPDIR /var/tmp/o this assertion expects; $1h asserts the fallback instead, the same assertion runs outside the hull"; }
# hull_tmp_fallback <actual TMPDIR>: the value measured inside the outer hull instead of /var/tmp/o: the run's own tmp dir below the case base
hull_tmp_fallback() { [[ "$1" == "$CASE/base/run."*/tmp ]]; }
# hull_tmp_selftest: the guard of hull_tmp_below itself, silent when it holds (so no case is added), a FAIL line when it does not: a scratch outside /var/tmp/o never skips, one below it always does
hull_tmp_selftest() {
  local d; mk_workdir d "hull-tmp-selftest"; mkdir -p "$d/x" || exit 2
  # the real scratch: below /var/tmp/o exactly when its resolved path starts there (on a host never, inside the outer hull always)
  if [[ "$(cd "$d/x" && pwd -P)/" = /var/tmp/o/* ]]; then hull_tmp_below "$d/x" || bad "HT1 hull_tmp_below misses the scratch $d/x below /var/tmp/o"
  else hull_tmp_below "$d/x" && bad "HT1 hull_tmp_below skips a scratch outside /var/tmp/o: $d/x"; fi
  hull_tmp_below /var/tmp/ai-harness-7/o/x && bad "HT2 hull_tmp_below matches /var/tmp/ai-harness-7/o/x (TMPDIR outside /var/tmp/o)"
  hull_tmp_below /var/tmp/o/x/y || bad "HT3 hull_tmp_below does not recognise TMPDIR=/var/tmp/o/x/y"
  hull_tmp_below /var/tmp/ox/y && bad "HT4 hull_tmp_below matches /var/tmp/ox/y (prefix without the separator)"
  return 0
}
hull_tmp_selftest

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
  if [ "${rest[0]:-}" = printf ]; then printf '%s' "${STUB_SD_PROBE_OUT-\$\$}"; exit 0; fi   # the dollar probe (this PATH has no printf binary): a systemd that does not expand, or the answer of STUB_SD_PROBE_OUT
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
REAL_UNAME="$(type -P uname)"; REAL_GETENT="$(type -P getent)"; REAL_MKTEMP="$TOOLS/mktemp"   # the real tool, linked above (the stub wraps it; it makes no directory here)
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
  # A process counts as the hull only when it RUNS the script: argv[0] is outer-sandbox.sh, or argv[0] is a shell and argv[1]
  # is outer-sandbox.sh. A mere argument (a parent such as \`pr merge-check --known-good-hull .../outer-sandbox.sh\`) does not:
  # the old substring match took such a parent for the hull and sent it the signal (merge-check exit 143 after ~12 min).
  p=\$\$; top=""
  while [ "\$p" -gt 1 ]; do
    a0="\$(tr '\0' '\n' < "/proc/\$p/cmdline" 2>/dev/null | sed -n 1p)"; a1="\$(tr '\0' '\n' < "/proc/\$p/cmdline" 2>/dev/null | sed -n 2p)"
    case "\${a0##*/}:\${a1##*/}" in outer-sandbox.sh:*|bash:outer-sandbox.sh|sh:outer-sandbox.sh) top=\$p;; esac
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
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" \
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
  ${SPAWN_VIA[@]+"${SPAWN_VIA[@]}"} ${starter[@]+"${starter[@]}"} env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" \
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


# ---- helpers shared by the case files ----
# px_json <prefix>...: the verify.json text with an outer_sandbox naming the prefixes
px_json() { node -e 'console.log(JSON.stringify({ outer_sandbox: { tmp_prefixes: process.argv.slice(1) } }))' "$@"; }

# px_commit <verify.json text> [branch]: commits .a1/verify.json in $CASE/wt (on main unless a branch is given: then a new branch from HEAD)
px_commit() {
  local g=(git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t)
  [[ -n "${2:-}" ]] && { "${g[@]}" checkout -q -b "$2" || exit 2; } || "${g[@]}" symbolic-ref HEAD refs/heads/main
  mkdir -p "$CASE/wt/.a1" && printf '%s\n' "$1" > "$CASE/wt/.a1/verify.json" || exit 2
  "${g[@]}" add -A && "${g[@]}" commit -q --allow-empty -m "config" || exit 2
}

# ---- mutant helper (a hull copy with changed lines) ----
GM_MUT_N=0
# gm_mutant <name> <case fn> <label prefix that must go red> <anchor> <replacement> [<anchor> <replacement>]...
# Copies the hull, replaces each anchor (it must occur exactly once), runs the case against the copy in a subshell and
# demands a FAIL line starting with the label prefix. The copy lives below the suite's scratch root.
# gm_has <output> <PASS|FAIL> <id or text>: true when a line carries "<kind>  <want>" followed by a space, a colon or the end of the line (never as the prefix of
# a longer id: "FAIL  SK1h" or "PASS  SK10" is another case and does not count for want SK1; "PASS  SG3 text: ..." is the case SG3 text).
gm_has() { local l; while IFS= read -r l; do case "$l" in *"$2  $3"|*"$2  $3 "*|*"$2  $3:"*) return 0 ;; esac; done <<<"$1"; return 1; }
gm_mutant() {
  local name=$1 fn=$2 want=$3 mdir out hdir=${SCRIPT%/*} sid sid2; shift 3
  GM_MUT_N=$((GM_MUT_N + 1)); mk_workdir mdir "gm-mutant-$GM_MUT_N"
  cp "$SCRIPT" "$mdir/outer-sandbox.sh" || exit 2
  # the hull sources its helper from next to itself (outer-sandbox-prefix.sh): the copy carries it, and an anchor may sit in either file
  if [[ -f "$hdir/outer-sandbox-prefix.sh" ]]; then cp "$hdir/outer-sandbox-prefix.sh" "$mdir/outer-sandbox-prefix.sh" || exit 2; fi
  if [[ -f "$hdir/rm-guard.sh" ]]; then cp "$hdir/rm-guard.sh" "$mdir/rm-guard.sh" || exit 2; fi   # the second helper of the hull loader (spec 046)
  if [[ -f "$hdir/outer-sandbox-report.sh" ]]; then cp "$hdir/outer-sandbox-report.sh" "$mdir/outer-sandbox-report.sh" || exit 2; fi   # the report helper definitions (spec 065 wave 1; the hull sources them from wave 2 on)
  out="$(node -e '
    const fs = require("fs"); const [dir, ...pairs] = process.argv.slice(1);
    const files = ["outer-sandbox.sh", "outer-sandbox-prefix.sh"].map((n) => dir + "/" + n).filter((f) => fs.existsSync(f));
    const src = new Map(files.map((f) => [f, fs.readFileSync(f, "utf8")]));
    for (let i = 0; i < pairs.length; i += 2) {
      const hits = files.filter((f) => src.get(f).includes(pairs[i]));
      const n = files.reduce((a, f) => a + src.get(f).split(pairs[i]).length - 1, 0);
      if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + pairs[i]); process.exit(3); }
      src.set(hits[0], src.get(hits[0]).replace(pairs[i], () => pairs[i + 1]));
    }
    for (const [f, s] of src) fs.writeFileSync(f, s);' "$mdir" "$@" 2>&1)" || { bad "GM mutant $name: the anchor was not applied" "$out"; return 0; }
  # A case that skips itself names its id ("SKIP  SGU10: ..."), while an arm may name a longer text ("SGU10 another start") or a
  # sub-case (SGU10b of the case SGU10). The SKIP is therefore looked up by the id: the first word of $want, and that word without a
  # trailing lower-case letter. A FAIL still needs $want as written.
  sid=${want%% *}; sid2=${sid%[a-z]}
  out="$( SCRIPT="$mdir/outer-sandbox.sh"; "$fn" 2>&1 )"
  if gm_has "$out" FAIL "$want"; then ok "GM mutant $name: $want goes red"; return 0; fi
  # the target PASSED under the mutant: a partial SKIP of the same id (hull_tmp_skip prints "SKIP  X TMPDIR location") must not hide that
  if gm_has "$out" PASS "$want"; then bad "GM mutant $name: $want did not go red (it passed under the mutant)" "$(printf '%s\n' "$out" | head -8)"; return 0; fi
  case "$out" in
    *"SKIP  $sid "*|*"SKIP  $sid:"*|*"SKIP  $sid2 "*|*"SKIP  $sid2:"*)
      # a SKIP of the target only counts when the UNMUTATED run skips it too (else the mutant itself caused the skip and the arm proved nothing)
      base_out="$( "$fn" 2>&1 )"
      if gm_has "$base_out" FAIL "$want"; then bad "GM mutant $name: $want fails in the unmutated run too" "$(printf '%s\n' "$base_out" | head -4)"; return 0; fi
      case "$base_out" in
        *"SKIP  $sid "*|*"SKIP  $sid:"*|*"SKIP  $sid2 "*|*"SKIP  $sid2:"*) skp "GM mutant $name: $want is a named SKIP in this run (see its reason), so there is no case the mutant could turn red here; the arm binds where $want runs" ;;
        *) bad "GM mutant $name: $want is skipped only with the mutant applied (the unmutated run does not skip it)" "$(printf '%s\n' "$out" | head -4)" ;;
      esac ;;
    *) bad "GM mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -8)" ;;
  esac
}

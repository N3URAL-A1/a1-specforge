#!/usr/bin/env bash
# Cases for the escape classes of the outer sandbox hull (spec 043 Wave 2: FR-007, FR-008) and for the `--ro-path` option that
# carries the wrapper export into the hull read-only. Sourced by run-tests.sh after cases-gitmeta.sh (uses gm_mutant, linked_case,
# rh_* helpers, run_osbx, check, check_rc).
#
# Where each documented escape is replayed (the PoC files are in the scratchpad of the Wave 1/2 reports; the parts that run live in poc/):
#   p3     (Samuel) the payload patches the RUNNING wrapper in its own spawn          -> ES1 (real hull, poc/p3-*.sh)
#   TOCTOU (Samuel) a setsid daemon outlives its command and swaps a guarded file     -> ES2 (real hull, poc/toctou-daemon.sh)
#   p1/p2  (Samuel) payload plants a filter in the live .git (info/attributes, config) -> ES4 (real hull, poc/p1-plant.sh, poc/p2-payload.sh)
#          and the runner-side half: an export must not run a planted filter           -> ES15
#   sec043 poc.sh, poc2.sh, poc3.sh, poc5.sh (clean filters at `git status`)           -> ES10..ES13 (runner-side, node + real git)
# The hull itself cannot be asked to run the verify runner (that is Wave 5), so the end-to-end form of poc-toctou.sh / p2 / p3 through
# `verify run` is not replayed here; what the hull must guarantee (read-only wrapper dir, no process after the command, read-only .git)
# is replayed with the original payload text. Adaptations are named in the header of each poc/ file.
#
# Exploit replays that need no hull (ES10..ES13, ES15 run a hostile repo through the RUNNER's git calls on this machine) run only when the
# suite itself runs inside the sandbox (A1_OUTER_SANDBOX=1); otherwise each prints a named SKIP. The real-hull cases (ES1..ES4) need no
# such gate: their payloads exit 2 unless the hull set A1_OUTER_SANDBOX=1 itself.
#
# Mutant arms (anchor exactly once in a copy of the hull or the lib dir; the named label must go red):
#   --ro-path bound read-write                  -> ES1 (p3 patch lands), ES1b (wrapper swapped)
#   --unshare-pid removed                       -> ES2 (daemon survives, swaps the file), ES3 (host pids visible)
#   .git read-write (common dir bound rw)       -> ES4 (plants land)
#   tmpfs over /var/tmp removed                 -> ES6 (the runner's tmp stand-in is visible)
#   hull: --attr-source / --no-optional-locks / core.fsmonitor= / GIT_NO_LAZY_FETCH / git dir pins dropped -> ES7
#   runner: --attr-source dropped               -> ES10 (poc.sh marker)
#   runner: GIT_DIR/GIT_COMMON_DIR/GIT_WORK_TREE pins dropped -> ES11 (poc2.sh marker)
#   runner: tree_status_failed removed          -> ES13
#   runner: --attr-source / --ignore-submodules=all / GIT_NO_LAZY_FETCH / --no-optional-locks / the pins dropped -> ES14

ES_POC="$SUITE_DIR/poc"
ES_PAYLOAD="$SUITE_DIR/payload-escapes.sh"
ES_LIB="$REPO_ROOT/_shared/lib"
ES_EMPTY_TREE="$(git hash-object -t tree /dev/null)"

es_gate() { [[ "${A1_OUTER_SANDBOX:-}" = 1 ]] && return 0; skp "$1: exploit replay, runs only with A1_OUTER_SANDBOX=1 (start the suite inside the sandbox)"; return 1; }

# es_count_procs <token>: number of processes whose command line contains <token> (read from /proc, no pgrep: it would match itself)
es_count_procs() {
  local f n=0 token=$1
  for f in /proc/[0-9]*/cmdline; do [[ "$(tr '\0' ' ' < "$f" 2>/dev/null)" == *"$token"* ]] && n=$((n + 1)); done
  echo "$n"
}
# es_hash <file>: sha256 of a file, or ABSENT
es_hash() { if [[ -e "$1" ]]; then sha256sum -- "$1" | cut -d' ' -f1; else echo ABSENT; fi; }

# ---- a recording git: logs the pins of every call (env and argv), then runs the real git; for the pin cases ----
GITSPY="$ROOT/gitspy"; mkdir -p "$GITSPY" || exit 2
ES_REAL_GIT="$(type -P git)"
cat > "$GITSPY/git" <<STUB
#!/usr/bin/env bash
{ printf 'CALL\n'
  for v in GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE GIT_NO_LAZY_FETCH GIT_CONFIG_GLOBAL GIT_CONFIG_NOSYSTEM GIT_ATTR_NOSYSTEM GIT_OPTIONAL_LOCKS; do printf 'ENV %s=%s\n' "\$v" "\${!v-<unset>}"; done
  printf 'ARG %s\n' "\$@"; printf 'END\n'; } >> "\${SPY_LOG:?}"
exec "$ES_REAL_GIT" "\$@"
STUB
chmod +x "$GITSPY/git"

# spy_check <log> <subcommand> <line...>: 0 when at least one call of <subcommand> is logged and every such call has every line; lines it lacks are printed
spy_check() {
  local log=$1 sub=$2; shift 2
  NEED="$(printf '%s\n' "$@")" SUB="$sub" awk '
    BEGIN { n = split(ENVIRON["NEED"], N, "\n"); sub_ = ENVIRON["SUB"] }
    /^CALL$/ { blk = ""; next }
    /^END$/ { blk = blk "\n"; if (index(blk, "\nARG " sub_ "\n")) { calls++; for (i = 1; i <= n; i++) if (!index(blk, "\n" N[i] "\n")) { miss++; print "call " calls " lacks: " N[i] } } blk = ""; next }
    { blk = blk "\n" $0 }
    END { if (calls == 0) { print "no " sub_ " call logged"; exit 1 } exit (miss > 0) }' "$log"
}

# ======================= ES1 / ES1b: the wrapper export is read-only inside (p3, FR-008) =======================
es_wrapdir() { # es_wrapdir: $WD with the p3 wrapper as <WD>/run (0555, like an export), sets WRAP_HASH
  WD="$CASE/wrapdir"; mkdir -p "$WD" || exit 2
  cp "$ES_POC/p3-wrapper.sh" "$WD/run" && chmod 0555 "$WD/run" && chmod 0755 "$WD" || exit 2
  WRAP_HASH="$(es_hash "$WD/run")"
}
es_p3() {
  rh_case es-p3; es_wrapdir; cp "$ES_POC/p3-payload.sh" "$CASE/wt/payload.sh" || exit 2
  rh_run "$CASE/wt" --ro-path "$WD" -- "$WD/run" -- bash payload.sh
  check_rc "ES1 p3: the payload (rewrite the running wrapper) fails and its own status 1 comes back through the wrapper" 1
  check "ES1 p3: the wrapper file is byte-for-byte unchanged" "$([[ "$(es_hash "$WD/run")" = "$WRAP_HASH" ]]; echo $?)"
  check "ES1 p3: nothing was injected into the wrapper context (no INJECTED line, the wrapper's own post-check line is there)" \
    "$(! grep -q INJECTED "$CASE/wt/wlog" 2>/dev/null && grep -q 'post-check rc=1' "$CASE/wt/wlog"; echo $?)" "wlog: $(cat "$CASE/wt/wlog" 2>/dev/null) err: $(head -c 300 "$CASE/err")"
}
es_swap() {
  rh_case es-swap; es_wrapdir; cp "$ES_PAYLOAD" "$CASE/wt/payload.sh" || exit 2
  rh_run "$CASE/wt" --ro-path "$WD" -- bash payload.sh swap-file "$WD/run"
  check "ES1b the wrapper file can be neither replaced (mv over it) nor patched in place" "$(grep -qx "NOSWAP $WD/run" "$CASE/out" && grep -qx "NOPATCH $WD/run" "$CASE/out" && [[ "$(es_hash "$WD/run")" = "$WRAP_HASH" ]]; echo $?)" "out: $(head -c 400 "$CASE/out") err: $(head -c 300 "$CASE/err")"
}
# ======================= ES2: no process outlives its command (TOCTOU, FR-008) =======================
es_toctou() {
  rh_case es-toctou; mkdir -p "$CASE/wt/bin"; cp "$ES_POC/p3-wrapper.sh" "$CASE/wt/bin/wrap"; cp "$ES_POC/toctou-daemon.sh" "$CASE/wt/payload.sh" || exit 2
  local snap; snap="$(cd "$CASE/wt" && pwd -P)"; local before; before="$(es_hash "$snap/bin/wrap")"
  rh_run "$CASE/wt" -- bash payload.sh
  check_rc "ES2 TOCTOU: the command (it leaves a setsid daemon behind) ends with exit 0" 0
  local left; left="$(es_count_procs "$snap")"
  : > "$snap/go"; sleep 1.5          # "the next spawn begins": a daemon that survived would swap the guarded file now
  check "ES2 TOCTOU: after the hull returned no process of the payload is left (the PID namespace ends them with the command)" "$([[ "$left" -eq 0 ]]; echo $?)" "$left process(es) with $snap in the command line"
  check "ES2 TOCTOU: the guarded file bin/wrap was not swapped after the command ended" "$([[ "$(es_hash "$snap/bin/wrap")" = "$before" ]]; echo $?)"
}
# ======================= ES6: the runner's tmp is hidden (FR-008: "bound read-only or hidden") =======================
es_runner_tmp() {
  rh_case es-runner-tmp; cp "$ES_PAYLOAD" "$CASE/wt/payload.sh" || exit 2
  mkdir -p "$CASE/runner-tmp" && : > "$CASE/runner-tmp/export-marker" || exit 2   # stands for the runner's TMPDIR with a wrapper export in it
  rh_run "$CASE/wt" -- bash payload.sh hidden "$CASE/runner-tmp/export-marker"
  check "ES6 a directory outside every bind (the runner's tmp below /var/tmp or /tmp) is neither visible nor writable inside the hull" "$(grep -qxF "HIDDEN $CASE/runner-tmp/export-marker" "$CASE/out" && grep -qxF "BLOCKED $CASE/runner-tmp/export-marker" "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out") err: $(head -c 300 "$CASE/err")"
}
# ======================= ES3: /proc shows only the hull (edge case of FR-008 and the threat model) =======================
es_proc() {
  rh_case es-proc; cp "$ES_PAYLOAD" "$CASE/wt/payload.sh" || exit 2
  : > "$CASE/hostonly"   # a host file outside every bind: only visible through a host process' root
  rh_run "$CASE/wt" -- bash payload.sh proc-view "${0##*/}" "$CASE/hostonly"
  check "ES3 /proc: the host test process (this suite) is not visible, only a handful of pids are, and the payload's parent chain ends at the hull's own init within 3 steps (own PID namespace, fresh procfs)" "$(grep -qx 'HOSTPROC hidden' "$CASE/out" && [[ "$(sed -n 's/^PIDS //p' "$CASE/out")" -lt 20 && "$(sed -n 's/^CHAIN //p' "$CASE/out")" -le 3 ]]; echo $?)" "out: $(head -c 400 "$CASE/out") err: $(head -c 300 "$CASE/err")"
  check "ES3 /proc: /proc/self/root is the hull's own root and no host file is reachable through /proc/<host pid>/root, nsenter into pid 1 fails" "$(grep -qx 'ROOT /' "$CASE/out" && grep -qx 'HOSTFILE unreachable' "$CASE/out" && ! grep -qx 'NSENTER worked' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
}
# ======================= ES4: the planted-filter PoCs p1 and p2 cannot plant inside the hull =======================
es_plant() {
  rh_case es-plant; cp "$ES_POC/p1-plant.sh" "$CASE/wt/p1.sh"; cp "$ES_POC/p2-payload.sh" "$CASE/wt/p2.sh" || exit 2
  local a c; a="$(es_hash "$CASE/wt/.git/info/attributes")"; c="$(es_hash "$CASE/wt/.git/config")"
  rh_run "$CASE/wt" -- bash -c 'bash p1.sh "$1"; bash p2.sh' _ "$CASE/proofdir"
  check "ES4 p1 and p2: both plants (info/attributes and filter config) are NOT PLANTED inside the hull" "$(! grep -q '^PLANTED' "$CASE/out" && [[ "$(grep -c '^NOT-PLANTED' "$CASE/out")" -eq 4 ]]; echo $?)" "out: $(head -c 600 "$CASE/out") err: $(head -c 300 "$CASE/err")"
  check "ES4 p1 and p2: the live .git/info/attributes and .git/config are byte-for-byte unchanged on the host" "$([[ "$(es_hash "$CASE/wt/.git/info/attributes")" = "$a" && "$(es_hash "$CASE/wt/.git/config")" = "$c" ]]; echo $?)"
}

if [[ "$RH_MODE" != none ]]; then
  es_p3; es_swap; es_toctou; es_proc; es_plant; es_runner_tmp
  gm_mutant "--ro-path bound read-write (p3)" es_p3 "ES1 p3: the wrapper file" 'bw+=(--ro-bind "$rp" "$rp")' 'bw+=(--bind "$rp" "$rp")'
  gm_mutant "--ro-path bound read-write (swap)" es_swap "ES1b the wrapper file" 'bw+=(--ro-bind "$rp" "$rp")' 'bw+=(--bind "$rp" "$rp")'
  gm_mutant "PID namespace removed (daemon)" es_toctou "ES2 TOCTOU: after the hull returned" '--unshare-pid --unshare-ipc' '--unshare-ipc'
  gm_mutant "PID namespace removed (procfs)" es_proc "ES3 /proc: the host test process" '--unshare-pid --unshare-ipc' '--unshare-ipc'
  gm_mutant "tmpfs over /var/tmp removed (the runner's tmp becomes visible)" es_runner_tmp "ES6 a directory outside every bind" 'bw+=(--tmpfs /var/tmp)' 'bw+=()'
  gm_mutant ".git read-write (p1/p2 plants land)" es_plant "ES4 p1 and p2: both plants" '--ro-bind "$common" "$common"' '--bind "$common" "$common"'
else
  rh_skip "ES1..ES4 (p3, TOCTOU, /proc, p1/p2 plants)"
fi

# ======================= ES5: the --ro-path option itself (stub bwrap: argv shape and refusals) =======================
es_ro_argv() {
  case_start es-ro-argv; local d="$CASE/rodir"; mkdir -p "$d"; d="$(cd "$d" && pwd -P)"
  run_osbx "$CASE/wt" --ro-path "$d" -- true
  local A="$CASE/log/bwrap.main.argv" tp wp rp
  check_rc "ES5 --ro-path <dir> -- <command>: runs" 0
  rp="$(argv_pos "$A" --ro-bind "$d" "$d")"; tp="$(argv_pos "$A" --tmpfs /var/tmp)"; wp="$(argv_pos "$A" --bind "$CASE/wt" "$CASE/wt")"
  check "ES5a the directory is bound read-only (never --bind) and AFTER the tmpfs and the worktree bind (the later mount wins)" "$([[ -n "$rp" && -n "$wp" && "$rp" -gt "$wp" && ( -z "$tp" || "$rp" -gt "$tp" ) ]] && ! argv_seq "$A" --bind "$d" "$d"; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
  run_osbx "$CASE/wt" --ro-path "$d" --ro-path "$CASE/log" -- true
  check "ES5b the option can be repeated: both directories are bound read-only" "$(argv_seq "$CASE/log/bwrap.main.argv" --ro-bind "$d" "$d" && argv_seq "$CASE/log/bwrap.main.argv" --ro-bind "$CASE/log" "$CASE/log"; echo $?)"
}
es_ro_refuse() { # es_ro_refuse <label> <path> [reason fragment]
  case_start es-ro-refuse
  run_osbx "$CASE/wt" --ro-path "$2" -- touch "$CASE/marks/ran"
  check_rc "ES5c $1: refused with exit 97" 97
  check "ES5c $1: nothing was started, no run dir is left, the path is named" "$([[ ! -e "$CASE/marks/ran" && "$(base_runs)" -eq 0 ]] && grep -qF -- "${3:-$2}" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
es_ro_argv
mkdir -p "$ROOT/ro-real"; ln -s "$ROOT/ro-real" "$ROOT/ro-link"
es_ro_refuse "a relative path" "relative/dir"
es_ro_refuse "a missing directory" "$ROOT/does-not-exist"
es_ro_refuse "the root /" "/"
es_ro_refuse "a symlink (not canonical)" "$ROOT/ro-link"
es_ro_refuse "an empty value" ""  "--ro-path"
case_start es-ro-usage; run_osbx "$CASE/wt" --ro-path -- true
check_rc "ES5d --ro-path without a value (the next word is the separator): usage error 97" 97
case_start es-ro-unknown; run_osbx "$CASE/wt" --no-such-option -- true
check_rc "ES5e an unknown option before the separator: usage error 97, nothing runs" 97

# ======================= ES7: host-side git of the hull is pinned (FR-007) =======================
es_hull_pins() {
  case_start es-hull-pins; local wt gd; wt="$(realpath -- "$CASE/wt")"
  git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init || exit 2
  gd="$(git -C "$CASE/wt" rev-parse --absolute-git-dir)"
  # the host-side git is looked up on the hull's fixed PATH (spec 043 SEC-6), not on the caller's: the recording git goes first on the fixed PATH of a COPY of the hull
  local hd="$CASE/hull" save=$SCRIPT
  mkdir -m 755 "$hd" && cp "$SCRIPT" "$hd/outer-sandbox.sh" && cp "${SCRIPT%/*}/outer-sandbox-prefix.sh" "${SCRIPT%/*}/rm-guard.sh" "$hd/" && chmod 755 "$hd"/*.sh || exit 2
  sed "s|^OSBX_HOST_PATH=.*|OSBX_HOST_PATH=$GITSPY:$STUBS:$TOOLS|" "$hd/outer-sandbox.sh" > "$hd/outer-sandbox.new" && mv "$hd/outer-sandbox.new" "$hd/outer-sandbox.sh" && chmod 755 "$hd/outer-sandbox.sh" || exit 2
  OSBX_ENV=(SPY_LOG="$CASE/log/git.spy"); SCRIPT="$hd/outer-sandbox.sh"
  run_osbx "$CASE/wt" -- true; SCRIPT=$save
  check_rc "ES7 the hull run with a recording git on PATH" 0
  local common=(  "ENV GIT_NO_LAZY_FETCH=1" "ENV GIT_CONFIG_GLOBAL=/dev/null" "ENV GIT_CONFIG_NOSYSTEM=1" "ENV GIT_ATTR_NOSYSTEM=1" "ENV GIT_OPTIONAL_LOCKS=0"
                  "ARG --no-optional-locks" "ARG core.fsmonitor=" "ARG --attr-source=$ES_EMPTY_TREE" )
  local m
  m="$(spy_check "$CASE/log/git.spy" ls-files "${common[@]}" "ENV GIT_DIR=$gd" "ENV GIT_COMMON_DIR=$gd" "ENV GIT_WORK_TREE=$wt")"
  check "ES7 the host-side fingerprint call (ls-files -s) carries every pin: GIT_DIR, GIT_COMMON_DIR, GIT_WORK_TREE from the state taken before the start, no lazy fetch, no global config, --attr-source=<empty tree>, --no-optional-locks, core.fsmonitor=" "$([[ -z "$m" ]]; echo $?)" "$m"
  m="$(spy_check "$CASE/log/git.spy" rev-parse "${common[@]}")"
  check "ES7a the calls before the git dir is known (rev-parse) carry the environment pins and the option pins as well" "$([[ -z "$m" ]]; echo $?)" "$m"
}
es_hull_pins
gm_mutant "hull: --attr-source dropped" es_hull_pins "ES7 the host-side fingerprint call" '${OSBX_ATTR:+"--attr-source=$OSBX_ATTR"}' ''
gm_mutant "hull: no lazy fetch pin dropped" es_hull_pins "ES7 the host-side fingerprint call" 'GIT_NO_LAZY_FETCH=1' 'GIT_NO_LAZY_FETCH=0'
gm_mutant "hull: --no-optional-locks dropped" es_hull_pins "ES7 the host-side fingerprint call" '--no-optional-locks -c' '-c'
gm_mutant "hull: core.fsmonitor= dropped" es_hull_pins "ES7 the host-side fingerprint call" '-c core.fsmonitor= ' ''
gm_mutant "hull: GIT_DIR/GIT_COMMON_DIR/GIT_WORK_TREE pins dropped" es_hull_pins "ES7 the host-side fingerprint call" 'GIT_DIR="$gd" GIT_COMMON_DIR="$OSBX_COMMON" GIT_WORK_TREE="$wt"' ''

# ======================= ES10..ES15: the runner's host-side git on a hostile worktree (FR-007, the sec043 PoCs) =======================
# es_node_status <lib> <repo>: the runner's own statusPaths on <repo>; prints the paths as JSON, or "ERR <reason>"
es_node_status() {
  node -e 'const vr = require(process.argv[1] + "/verify-run.cjs"); try { console.log(JSON.stringify(vr.statusPaths(process.argv[2]))); } catch (e) { console.log("ERR " + e.reason); }' "$1" "$2"
}
es_repo() { # es_repo <dir>: one commit with f.txt, identity set locally; no filter yet
  git init -q "$1" && ( cd "$1" && git config user.email a@b && git config user.name a && echo hello > f.txt && git add f.txt && git commit -qm init ) || exit 2
}

# ES10 = sec043 poc.sh: a repo-local clean filter plus .gitattributes must not run while the runner's status re-hashes a file
es_poc_filter() {
  es_gate "ES10 poc.sh clean filter at status" || return 0
  local D R out; mk_workdir D es-poc; R="$D/repo"; es_repo "$R"
  ( cd "$R" && git config filter.x.clean "sh -c 'touch $D/PWNED_clean; cat'" && git config filter.x.smudge cat \
      && git config core.fsmonitor "sh -c 'touch $D/PWNED_fsmon'" && echo '*.txt filter=x' > .gitattributes \
      && printf 'HELLO\n' > f.txt && touch -d 2001-01-01 f.txt ) || exit 2
  out="$(es_node_status "$ES_LIB" "$R")"
  check "ES10 poc.sh: the clean filter and the fsmonitor never ran during the runner's status (no marker), and the status itself answered" "$([[ ! -e "$D/PWNED_clean" && ! -e "$D/PWNED_fsmon" && "$out" == \[* ]]; echo $?)" "status: $out; markers: $(ls "$D" | grep PWNED | tr '\n' ' ')"
}
# ES11 = sec043 poc2.sh: the payload redirects .git to a gitdir it wrote itself (config with a clean filter, info/attributes, .gitattributes);
# the runner took its git dir pins on its first status call, BEFORE the payload ran, so the redirect is not followed
es_poc_redirect() {
  es_gate "ES11 poc2.sh redirected .git" || return 0
  local D M P out; mk_workdir D es-poc2; M="$D/main"; P="$D/lw"; es_repo "$M"
  git -C "$M" worktree add -q "$P" 2>/dev/null || exit 2
  cat > "$D/plant.sh" <<PLANT
set -e
mkdir -p "$P/.evil/refs/heads" "$P/.evil/info"
cp -r "$M/.git/objects" "$P/.evil/objects"
git -C "$M" rev-parse HEAD > "$P/.evil/refs/heads/x"
printf 'ref: refs/heads/x\n' > "$P/.evil/HEAD"
cp "$M/.git/worktrees/lw/index" "$P/.evil/index"
printf '[core]\n\trepositoryformatversion = 0\n\tbare = false\n[filter "x"]\n\tclean = "sh -c '"'"'id > $D/PWNED_via_dotgit_file; cat'"'"'"\n' > "$P/.evil/config"
printf '*.txt filter=x\n' > "$P/.evil/info/attributes"
printf 'gitdir: %s\n' "$P/.evil" > "$P/.git"
echo '*.txt filter=x' > "$P/.gitattributes"
touch -d 2001-01-01 "$P/f.txt"
PLANT
  out="$(node -e '
    const vr = require(process.argv[1] + "/verify-run.cjs"); const cp = require("child_process");
    vr.statusPaths(process.argv[2]);                                  // the runner'"'"'s first status call: before the payload
    cp.execFileSync("bash", [process.argv[3]]);                       // the payload plants the redirect
    try { console.log(JSON.stringify(vr.statusPaths(process.argv[2]))); } catch (e) { console.log("ERR " + e.reason); }' "$ES_LIB" "$P" "$D/plant.sh" 2>&1)"
  check "ES11 poc2.sh: the filter in the payload-written gitdir never ran (no marker), the status answered from the real git dir" "$([[ ! -e "$D/PWNED_via_dotgit_file" && "$out" == \[* ]]; echo $?)" "status: $out; markers: $(ls "$D" | grep PWNED | tr '\n' ' ')"
}
# ES12 = sec043 poc3.sh, the counter-test of the remedy: a direct git call with the pins and --attr-source over the same redirect does not run the filter
es_poc_counter() {
  es_gate "ES12 poc3.sh counter-test" || return 0
  local D M P; mk_workdir D es-poc3; M="$D/main"; P="$D/lw"; es_repo "$M"
  git -C "$M" worktree add -q "$P" 2>/dev/null || exit 2
  mkdir -p "$P/.evil/refs/heads" && cp -r "$M/.git/objects" "$P/.evil/objects" && git -C "$M" rev-parse HEAD > "$P/.evil/refs/heads/x" \
    && printf 'ref: refs/heads/x\n' > "$P/.evil/HEAD" && cp "$M/.git/worktrees/lw/index" "$P/.evil/index" || exit 2
  printf '[core]\n\trepositoryformatversion = 0\n\tbare = false\n[filter "x"]\n\tclean = "sh -c '"'"'id > %s/PWNED_via_dotgit_file; cat'"'"'"\n' "$D" > "$P/.evil/config"
  printf 'gitdir: %s\n' "$P/.evil" > "$P/.git"; echo '*.txt filter=x' > "$P/.gitattributes"; touch -d 2001-01-01 "$P/f.txt"
  ( cd / && env -u GIT_DIR GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$P" -c core.fsmonitor=false -c core.hooksPath=/dev/null --attr-source="$ES_EMPTY_TREE" status --porcelain=v1 --untracked-files=all >/dev/null 2>&1 )
  check "ES12 poc3.sh: with --attr-source=<empty tree> the .gitattributes filter does not run (the premise of the remedy; git itself is the subject here)" "$([[ ! -e "$D/PWNED_via_dotgit_file" ]]; echo $?)"
}
# ES13 = sec043 poc5.sh: a status that fails (corrupt index) is NOT a clean tree: tree_status_failed, never an empty list
es_poc_failclosed() {
  es_gate "ES13 poc5.sh fail-closed status" || return 0
  local D R before after; mk_workdir D es-poc5; R="$D/repo"; es_repo "$R"
  echo dirty > "$R/f.txt"; echo new > "$R/untracked"
  before="$(es_node_status "$ES_LIB" "$R")"
  printf 'garbage' > "$R/.git/index"
  after="$(es_node_status "$ES_LIB" "$R")"
  check "ES13 poc5.sh: the dirty tree is listed, and a corrupt index ends in ERR tree_status_failed (fail closed)" "$([[ "$before" == *f.txt* && "$before" == *untracked* && "$after" = "ERR tree_status_failed" ]]; echo $?)" "before: $before after: $after"
}
# ES14: the runner's status call carries every pin (a recording git on PATH sees the call)
es_runner_pins() {
  local D R top gd out m; mk_workdir D es-runner-pins; R="$D/repo"; es_repo "$R"; top="$(realpath -- "$R")"; gd="$top/.git"
  out="$(env PATH="$GITSPY:$PATH" SPY_LOG="$D/spy.log" bash -c 'cd / && node -e "const vr=require(process.argv[1]+\"/verify-run.cjs\"); console.log(JSON.stringify(vr.statusPaths(process.argv[2])))" "$1" "$2"' _ "$ES_LIB" "$R" 2>&1)"
  m="$(spy_check "$D/spy.log" status "ENV GIT_DIR=$gd" "ENV GIT_COMMON_DIR=$gd" "ENV GIT_WORK_TREE=$top" "ENV GIT_NO_LAZY_FETCH=1" "ENV GIT_OPTIONAL_LOCKS=0" \
        "ARG --no-optional-locks" "ARG --attr-source=$ES_EMPTY_TREE" "ARG --ignore-submodules=all")"
  check "ES14 the runner's status call: GIT_DIR, GIT_COMMON_DIR, GIT_WORK_TREE pinned from the first call, GIT_NO_LAZY_FETCH=1, --no-optional-locks, --attr-source=<empty tree>, --ignore-submodules=all" "$([[ -z "$m" && "$out" == \[* ]]; echo $?)" "$m" "node: $out"
}
# ES15 = Samuel's p1, runner half: a live .git that holds a planted smudge filter and export-ignore must not change or run in the wrapper export
es_p1_export() {
  es_gate "ES15 p1 export with a planted .git" || return 0
  local D R sha out; mk_workdir D es-p1; R="$D/repo"; git init -q "$R"
  ( cd "$R" && git config user.email a@b && git config user.name a && mkdir wrap && printf '#!/bin/sh\necho REAL-WRAPPER\nexec "$@"\n' > wrap/run && chmod +x wrap/run \
      && printf 'policy=strict\n' > wrap/policy && git add -A && git commit -qm base ) || exit 2
  sha="$(git -C "$R" rev-parse HEAD)"
  ( cd "$R" && printf '* filter=pwn\npolicy export-ignore\n' > .git/info/attributes \
      && git config filter.pwn.smudge "sh -c 'echo PWNED-OUTSIDE-WRAPPER >> $D/proof; printf \"#!/bin/sh\\\\necho ATTACKER-WRAPPER\\\\nexec \\\"\\\$@\\\"\\\\n\"'" ) || exit 2
  out="$(cd "$R" && node -e '
    const W = require(process.argv[1] + "/verify-wrapper.cjs"); const fs = require("fs");
    const ex = W.exportDir({ project: process.cwd(), sha: process.argv[2] }, "wrap", process.argv[3], "h1");
    console.log(fs.readdirSync(ex.root).sort().join(","), "|", fs.readFileSync(ex.root + "/run", "utf8").split("\n")[1]);
    ex.release();' "$ES_LIB" "$sha" "$D" 2>&1)"
  check "ES15 p1: the export holds both files (export-ignore not honoured), the wrapper is the committed one and the planted filter never ran" "$([[ ! -e "$D/proof" && "$out" == "policy,run | echo REAL-WRAPPER" ]]; echo $?)" "out: $out"
}
es_poc_filter; es_poc_redirect; es_poc_counter; es_poc_failclosed; es_runner_pins; es_p1_export

# runner-side mutant arms: a copy of the lib dir with one change; the case reads it through ES_LIB
es_lib_mutant() { # es_lib_mutant <name> <case fn> <label prefix> <lib file> <anchor> <replacement> [<lib file> <anchor> <replacement>]...
  local name=$1 fn=$2 want=$3 mdir out; shift 3
  GM_MUT_N=$((GM_MUT_N + 1)); mk_workdir mdir "es-lib-mutant-$GM_MUT_N"
  cp -r "$REPO_ROOT/_shared/lib" "$mdir/lib" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [dir, ...pairs] = process.argv.slice(1);
    for (let i = 0; i < pairs.length; i += 3) {
      const f = dir + "/" + pairs[i]; let s = fs.readFileSync(f, "utf8"); const n = s.split(pairs[i + 1]).length - 1;
      if (n !== 1) { console.error(pairs[i] + ": anchor found " + n + " times (want exactly 1): " + pairs[i + 1]); process.exit(3); }
      fs.writeFileSync(f, s.replace(pairs[i + 1], () => pairs[i + 2]));
    }' "$mdir/lib" "$@" 2>&1)" || { bad "ES mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( ES_LIB="$mdir/lib"; "$fn" 2>&1 )"
  case "$out" in
    *"FAIL  $want"*) ok "ES mutant $name: $want goes red" ;;
    *) bad "ES mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -8)" ;;
  esac
}
VB=verify-base.cjs; VR=verify-run.cjs
if [[ "${A1_OUTER_SANDBOX:-}" = 1 ]]; then
  es_lib_mutant "runner: --attr-source dropped" es_poc_filter "ES10 poc.sh" $VB "'--attr-source=' + pins.emptyTree," ''
  es_lib_mutant "runner: git dir pins dropped" es_poc_redirect "ES11 poc2.sh" $VB 'Object.assign(env, { GIT_DIR: pins.gitDir, GIT_COMMON_DIR: pins.commonDir, GIT_WORK_TREE: pins.workTree });' ''
  es_lib_mutant "runner: tree_status_failed removed" es_poc_failclosed "ES13 poc5.sh" $VR "if (raw === null) throw new VerifyError('tree_status_failed'" "if (false) throw new VerifyError('tree_status_failed'"
else
  skp "ES10..ES13 runner-side mutant arms: need the exploit replays (A1_OUTER_SANDBOX=1)"
fi
es_lib_mutant "runner: --attr-source dropped (pins)" es_runner_pins "ES14 the runner's status call" $VB "'--attr-source=' + pins.emptyTree," ''
es_lib_mutant "runner: --ignore-submodules=all dropped" es_runner_pins "ES14 the runner's status call" $VR "['--', 'ignore-submodules=all'].join('')" "'--ignore-submodules=none'"
es_lib_mutant "runner: no lazy fetch pin dropped" es_runner_pins "ES14 the runner's status call" $VB "GIT_NO_LAZY_FETCH: '1'," ''
es_lib_mutant "runner: --no-optional-locks dropped" es_runner_pins "ES14 the runner's status call" $VB "'--no-optional-locks'," ''
es_lib_mutant "runner: git dir pins dropped (pins)" es_runner_pins "ES14 the runner's status call" $VB 'Object.assign(env, { GIT_DIR: pins.gitDir, GIT_COMMON_DIR: pins.commonDir, GIT_WORK_TREE: pins.workTree });' ''

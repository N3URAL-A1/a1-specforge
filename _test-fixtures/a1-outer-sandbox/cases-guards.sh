#!/usr/bin/env bash
# Cases for the guards of _shared/bin/outer-sandbox.sh: gh handling, install-command refusal, --help, tool
# probes, caps, environment allowlist (FR-019, FR-020, FR-022, FR-023, FR-024). Sourced by run-tests.sh.
#
# Red-making changes (each re-inserted into the script and proven red, see the wave report):
#   - bind the gh dir without A1_OUTER_GH=1                 -> N1, N3
#   - drop the warning line                                 -> N2
#   - drop the install-command refusal (network on)         -> I1..I6   (the network rules proper: cases-network.sh)
#   - skip the bwrap probe / systemd-run probe              -> P3 / P4
#   - exit 1 instead of 99 for a missing tool               -> P1, P2
#   - pass GH_TOKEN into --setenv                           -> E2
#   - accept any A1_TEST_MEM                                -> K3
#   - export A1_OUTER_SANDBOX in the caller's environment   -> E1

mark_ran() { [[ -e "$CASE/marks/ran" ]]; }
nothing_started() { ! mark_ran && [[ ! -e "$CASE/log/bwrap.main.argv" && ! -e "$CASE/log/systemd.main.argv" && "$(base_runs)" -eq 0 ]]; }

# ---------- FR-019: gh token handling (owner decision: gh is OPT-IN with A1_OUTER_GH=1) ----------
gh_case() { # gh_case <name> [env...]: case dir with a fake gh config dir
  case_start "$1"; shift
  mkdir -p "$CASE/ghdir" && echo "oauth_token: secret-token-value" > "$CASE/ghdir/hosts.yml"
  OSBX_ENV=("A1_OUTER_GH_DIR=$CASE/ghdir" "GH_TOKEN=secret-gh" "GITHUB_TOKEN=secret-github" "$@")
}
gh_case n-default
run_osbx "$CASE/wt" -- env
A="$CASE/log/bwrap.main.argv"
check_rc "N0 run without A1_OUTER_GH" 0
check "N1 default: no argv word mentions the gh dir, .config/gh, hosts.yml" "$(! grep -Eq "ghdir|\.config/gh|hosts\.yml" "$A"; echo $?)" "argv: $(tr '\n' ' ' < "$A" 2>/dev/null)"
check "N1b default: no GH_TOKEN, GITHUB_TOKEN or token value in the bwrap argv or inside" "$(! grep -Eq 'GH_TOKEN|GITHUB_TOKEN|secret-' "$A" "$CASE/out"; echo $?)"
check "N1c default: no warning on stderr" "$(! grep -qi 'token' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"

gh_case n-gh "A1_OUTER_GH=1" "A1_OUTER_NETWORK=1"   # gh needs the network (spec 043 FR-003); with it off the run is refused: cases-network.sh NG1
run_osbx "$CASE/wt" -- env
A="$CASE/log/bwrap.main.argv"
run_dir="$(awk '$0=="--setenv"{getline n; getline v; if(n=="HOME")print v}' "$A")"
check_rc "N2 run with A1_OUTER_GH=1" 0
check "N2a opt-in: the gh dir is bound read-only at HOME/.config/gh" "$(argv_seq "$A" --ro-bind "$CASE/ghdir" "$run_dir/.config/gh"; echo $?)" "HOME=$run_dir"
check "N2b opt-in: exactly one warning line that code in the sandbox can read the token" "$([[ "$(grep -c 'can read the gh token' "$CASE/err")" -eq 1 ]]; echo $?)" "err: $(cat "$CASE/err")"
check "N2c opt-in: still no GH_TOKEN/GITHUB_TOKEN in argv or inside (caller had both set)" "$(! grep -Eq 'GH_TOKEN|GITHUB_TOKEN|secret-gh|secret-github' "$A" "$CASE/out"; echo $?)"

for v in 0 yes true ""; do
  gh_case n-flag-other "A1_OUTER_GH=$v"
  run_osbx "$CASE/wt" -- true
  check "N3 A1_OUTER_GH='$v' is not exactly 1: no gh bind, no warning" "$(! grep -Eq "ghdir|\.config/gh" "$CASE/log/bwrap.main.argv" && ! grep -qi 'token' "$CASE/err"; echo $?)"
done

case_start n-nodir
OSBX_ENV=("A1_OUTER_GH=1" "A1_OUTER_NETWORK=1" "A1_OUTER_GH_DIR=$CASE/does-not-exist")
run_osbx "$CASE/wt" -- true
check "N4 A1_OUTER_GH=1 and the network on but no gh dir on the host: nothing bound, no gh warning, run succeeds" "$([[ "$RC" -eq 0 ]] && ! grep -q 'gh' "$CASE/log/bwrap.main.argv" && ! grep -qi 'gh token' "$CASE/err"; echo $?)"

# ---------- FR-020 / spec 043 FR-013: install commands are refused while the network is on ----------
inst_refused() { # inst_refused <label> <command...>
  local label=$1; shift
  case_start "inst"
  OSBX_ENV=("A1_OUTER_NETWORK=1")
  run_osbx "$CASE/wt" -- "$@"
  check_rc "$label: refused with exit 97" 97
  check "$label b: refused before anything was created (no base dir, no run dir, stubs idle)" "$([[ ! -e "$CASE/base" ]] && nothing_started; echo $?)"
  check "$label c: the message says the network is on and to fetch dependencies outside the sandbox first" "$(grep -qi 'network is on' "$CASE/err" && grep -qi 'outside the sandbox' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
inst_refused "I1 npm ci" npm ci
inst_refused "I2 npm install" npm install left-pad
inst_refused "I3 pnpm install" pnpm install
inst_refused "I4 yarn install" yarn install
inst_refused "I5 absolute path /usr/bin/npm ci" /usr/bin/npm ci
inst_refused "I6 bash -c 'npm ci'" bash -c 'npm ci && echo done'
# review fix (Samuel minor): more spellings of the same thing
inst_refused "I6a npm i" npm i left-pad
inst_refused "I6b npm add" npm add left-pad
inst_refused "I6c npm install-test" npm install-test
inst_refused "I6d bare yarn" yarn
inst_refused "I6e yarn add" yarn add left-pad
inst_refused "I6f pnpm i" pnpm i
inst_refused "I6g pnpm add" pnpm add left-pad
inst_refused "I6h bun install" bun install
inst_refused "I6i bun add" bun add left-pad
inst_refused "I6j env prefix" env FOO=1 npm ci
inst_refused "I6k env with an option and an assignment" env -i FOO=1 /usr/bin/npm install
inst_refused "I6l bash -lc" bash -lc 'npm ci'
inst_refused "I6m sh -lc" sh -lc 'pnpm i'
inst_refused "I6n sh -c with env inside" sh -c 'env X=1 npm ci'
inst_refused "I6o pip install" pip install requests
inst_refused "I6p pip3 install" pip3 install requests
inst_refused "I6q python -m pip install" python -m pip install requests
inst_refused "I6r python3 -m pip install" python3 -m pip install requests
inst_refused "I6s uv pip install" uv pip install requests
inst_refused "I6t uv sync" uv sync
inst_refused "I6u uv add" uv add requests
inst_refused "I6v bash -lc with env and uv" bash -lc 'env A=1 uv sync'

case_start inst-ok
run_osbx "$CASE/wt" -- npm ci
check "I7 default (network off): npm ci is not refused (reaches the sandbox with --unshare-net; npm itself is absent: 127)" "$([[ -e "$CASE/log/bwrap.main.argv" && "$RC" -ne 97 ]] && grep -qx -- '--unshare-net' "$CASE/log/bwrap.main.argv"; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
check "I7b the gh dir is not bound and there is no warning (gh is opt-in)" "$(! grep -qi 'token' "$CASE/err"; echo $?)"
case_start inst-net-other
OSBX_ENV=("A1_OUTER_NETWORK=0")
run_osbx "$CASE/wt" -- npm ci
check "I7c A1_OUTER_NETWORK=0 is not '1': the network stays off and npm ci is not refused" "$([[ -e "$CASE/log/bwrap.main.argv" && "$RC" -ne 97 ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
for okcmd in "npm test" "npm run build" "yarn test" "pnpm test" "pip list" "python -m pytest" "uv run pytest" "bash -c true" "env FOO=1 true"; do
  case_start inst-notinstall
  # shellcheck disable=SC2086
  run_osbx "$CASE/wt" -- $okcmd
  check "I8a '$okcmd' is not an install command (reaches the sandbox)" "$([[ -e "$CASE/log/bwrap.main.argv" && "$RC" -ne 97 ]]; echo $?)" "rc=$RC err: $(head -c 200 "$CASE/err")"
done
case_start inst-other
run_osbx "$CASE/wt" -- npm test
check "I8 'npm test' is not an install command (reaches the sandbox)" "$([[ -e "$CASE/log/bwrap.main.argv" && "$RC" -ne 97 ]]; echo $?)" "rc=$RC"
run_osbx "$CASE/wt" -- echo npm ci
check_rc "I9 'echo npm ci' is not an install command" 0

# ---------- FR-020: --help ----------
case_start help
run_osbx --help
H="$CASE/out"
check_rc "H1 --help exits 0" 0
check "H2a --help is honest: only the first words are inspected, other ways are the caller's job" "$(tr '\n' ' ' < "$H" | tr -s ' ' | grep -qi 'first words' && grep -qi "caller's responsibility" "$H"; echo $?)"
check "H2 it states that install commands such as npm ci are refused while the network is on" "$(grep -qi 'while the network is ON' "$H" && grep -q 'npm ci' "$H"; echo $?)" "out: $(head -c 400 "$H")"
miss=""; for v in A1_OUTER_BASE A1_OUTER_GH A1_OUTER_NETWORK A1_OUTER_OFFLINE A1_OUTER_GH_DIR A1_TEST_MEM A1_TEST_SECS; do grep -q "$v" "$H" || miss="$miss $v"; done
check "H3 it lists every env var the script reads" "$([[ -z "$miss" ]]; echo $?)" "missing:$miss"
miss=""; for c in 96 97 99; do grep -q "\b$c\b" "$H" || miss="$miss $c"; done
check "H4 it documents the exit codes 96, 97, 99" "$([[ -z "$miss" ]]; echo $?)" "missing:$miss"
check "H5 it names the Known Issue of the gh opt-in and says that without A1_OUTER_GH=1 gh is not bound" "$(grep -qi 'known issue' "$H" && grep -q 'A1_OUTER_GH=1' "$H" && grep -qi 'read the' "$H" && ! grep -q 'NO_GH' "$H"; echo $?)"
check "H6 --help creates nothing (no base dir)" "$([[ ! -e "$CASE/base" ]]; echo $?)"
run_osbx -h
check_rc "H7 -h is the same" 0

# ---------- network: A1_OUTER_OFFLINE (deprecated since spec 043 Wave 3; the network rules proper are in cases-network.sh) ----------
# Default is OFFLINE now (--unshare-net). A1_OUTER_OFFLINE=1 is accepted and changes nothing. Red-making change: never pass --unshare-net -> O1, O2, O3.
case_start net-default
run_osbx "$CASE/wt" -- true
check "O1 default: --unshare-net is in the bwrap argv (the run is offline)" "$(grep -qx -- '--unshare-net' "$CASE/log/bwrap.main.argv"; echo $?)"
case_start net-offline
OSBX_ENV=("A1_OUTER_OFFLINE=1")
run_osbx "$CASE/wt" -- true
check "O2 A1_OUTER_OFFLINE=1 (deprecated): --unshare-net is in the bwrap argv" "$(grep -qx -- '--unshare-net' "$CASE/log/bwrap.main.argv"; echo $?)"
for v in 0 yes true ""; do
  case_start net-other
  OSBX_ENV=("A1_OUTER_OFFLINE=$v")
  run_osbx "$CASE/wt" -- true
  check "O3 A1_OUTER_OFFLINE='$v': still --unshare-net (the default)" "$(grep -qx -- '--unshare-net' "$CASE/log/bwrap.main.argv"; echo $?)"
done
case_start net-help
run_osbx --help
H="$CASE/out"
check "O4 --help lists A1_OUTER_OFFLINE as deprecated and says offline is the default" "$(grep -q 'A1_OUTER_OFFLINE' "$H" && grep -qi 'deprecated' "$H" && tr '\n' ' ' < "$H" | tr -s ' ' | grep -qi 'no network by default'; echo $?)"
check "O5 --help names the abstract-socket / localhost exposure of the network-on mode as Known Issue with the host-side advice" "$(tr '\n' ' ' < "$H" | tr -s ' ' | grep -qi 'abstract' && grep -qi 'localhost' "$H" && grep -q 'nolisten local' "$H" && grep -q -- '-auth' "$H"; echo $?)"

# ---------- FR-022: tool probes ----------
probe_case() { # probe_case <name> <path-mode> [env...]; path-mode: nobwrap | nosystemd | both
  case_start "$1"; local mode=$2; shift 2
  mkdir -p "$CASE/p"
  [[ "$mode" == nobwrap ]] && ln -s "$STUBS/systemd-run" "$CASE/p/systemd-run"
  [[ "$mode" == nosystemd ]] && ln -s "$STUBS/bwrap" "$CASE/p/bwrap"
  [[ "$mode" == both ]] && { ln -s "$STUBS/systemd-run" "$CASE/p/systemd-run"; ln -s "$STUBS/bwrap" "$CASE/p/bwrap"; }
  OSBX_PATH="$CASE/p:$TOOLS"
  OSBX_ENV=("$@")
}
probe_case p-nobwrap nobwrap
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "P1 bwrap missing from PATH: exit 99" 99
check "P1b nothing ran: no marker file, no run dir, no base dir" "$(nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)"
check "P1c the message names bwrap" "$(grep -q 'bwrap' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
probe_case p-nosystemd nosystemd
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "P2 systemd-run missing from PATH: exit 99" 99
check "P2b nothing ran, no run dir, no base dir" "$(nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)"
probe_case p-bwrapfail both STUB_BWRAP_PROBE_FAIL=1
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "P3 bwrap present but its probe fails: exit 99" 99
check "P3b nothing ran, no run dir, no base dir" "$(nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)"
probe_case p-sysdfail both STUB_SYSD_PROBE_FAIL=1
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "P4 systemd-run --user --scope fails its probe: exit 99" 99
check "P4b nothing ran, no run dir, no base dir" "$(nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)"
probe_case p-ok both
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "P5 both tools fine: runs" 0
check "P5b the command ran, the probes were called with --user --scope" "$(mark_ran && grep -qx -- '--user' "$CASE/log/systemd.probe.argv" && grep -qx -- '--scope' "$CASE/log/systemd.probe.argv" && [[ -s "$CASE/log/bwrap.probe.argv" ]]; echo $?)"
probe_case p-order nobwrap "A1_OUTER_NETWORK=1"   # an install command is refused only while the network is on
run_osbx "$CASE/wt" -- npm ci
check_rc "P6 install refusal (97) comes before the probes (99)" 97
run_osbx
check_rc "P7 missing arguments (97) come before the probes (99)" 97

# ---------- FR-023: caps ----------
case_start caps-default
run_osbx "$CASE/wt" -- true
S="$CASE/log/systemd.main.argv"
check "K1 defaults: MemoryMax=4G MemorySwapMax=0 RuntimeMaxSec=1800" "$(grep -qx 'MemoryMax=4G' "$S" && grep -qx 'MemorySwapMax=0' "$S" && grep -qx 'RuntimeMaxSec=1800' "$S"; echo $?)" "argv: $(tr '\n' ' ' < "$S" 2>/dev/null)"
case_start caps-override
OSBX_ENV=("A1_TEST_MEM=2G" "A1_TEST_SECS=600")
run_osbx "$CASE/wt" -- true
S="$CASE/log/systemd.main.argv"
check "K2 overrides A1_TEST_MEM=2G A1_TEST_SECS=600 reach systemd-run, swap stays 0" "$(grep -qx 'MemoryMax=2G' "$S" && grep -qx 'RuntimeMaxSec=600' "$S" && grep -qx 'MemorySwapMax=0' "$S"; echo $?)" "argv: $(tr '\n' ' ' < "$S" 2>/dev/null)"
case_start caps-empty
OSBX_ENV=("A1_TEST_MEM=" "A1_TEST_SECS=")
run_osbx "$CASE/wt" -- true
check "K2b empty values mean the defaults" "$(grep -qx 'MemoryMax=4G' "$CASE/log/systemd.main.argv" && grep -qx 'RuntimeMaxSec=1800' "$CASE/log/systemd.main.argv"; echo $?)"
for m in 512M 100K 8G 1T 3; do
  case_start caps-mem-ok; OSBX_ENV=("A1_TEST_MEM=$m"); run_osbx "$CASE/wt" -- true
  check "K2c A1_TEST_MEM=$m is accepted and passed through" "$([[ "$RC" -eq 0 ]] && grep -qx "MemoryMax=$m" "$CASE/log/systemd.main.argv"; echo $?)"
done
for bad in abc 0 -1 00 0G infinity max 4GB G '4G;x' '4 G' 1.5G 9999999999999; do
  case_start caps-mem-bad; OSBX_ENV=("A1_TEST_MEM=$bad"); run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
  check "K3 invalid A1_TEST_MEM='$bad': exit 97, nothing created or started" "$([[ "$RC" -eq 97 ]] && nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
done
for bad in abc 0 -5 1e3 '10 20' 60s 00 99999999999; do
  case_start caps-secs-bad; OSBX_ENV=("A1_TEST_SECS=$bad"); run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
  check "K4 invalid A1_TEST_SECS='$bad': exit 97, nothing created or started" "$([[ "$RC" -eq 97 ]] && nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)" "rc=$RC err: $(cat "$CASE/err")"
done

# ---------- FR-024 + FR-015: environment allowlist, A1_OUTER_SANDBOX only inside ----------
case_start env
OSBX_ENV=("SECRET_X=1" "AWS_SECRET_ACCESS_KEY=abc" "GH_TOKEN=secret-gh" "A1_OUTER_SANDBOX=preset-by-caller")
run_osbx "$CASE/wt" -- env
keys="$(sed 's/=.*//' "$CASE/out" | sort | tr '\n' ' ')"
check_rc "E0 run printing its environment" 0
check "E1 inside: exactly the allowlisted variables" "$([[ "$keys" == "A1_GATE_LOG_LOCK_DIR A1_OUTER_SANDBOX A1_VAULT_ROOT HOME LANG PATH TMPDIR " ]]; echo $?)" "keys: $keys"
check "E1b inside: A1_OUTER_SANDBOX=1 (the caller's own value does not win)" "$(grep -qx 'A1_OUTER_SANDBOX=1' "$CASE/out"; echo $?)"
check "E1c inside: A1_VAULT_ROOT is the worktree's .a1/learnings" "$(grep -qx "A1_VAULT_ROOT=$CASE/wt/.a1/learnings" "$CASE/out"; echo $?)"
check "E2 no secret from the caller's environment inside or in the bwrap argv" "$(! grep -Eq 'SECRET_X|AWS_SECRET|GH_TOKEN|secret-gh' "$CASE/out" "$CASE/log/bwrap.main.argv"; echo $?)"
check "E3 outside: the host-side processes (systemd-run, bwrap) never see A1_OUTER_SANDBOX" "$(! grep -q 'A1_OUTER_SANDBOX' "$CASE/log/bwrap.hostenv"; echo $?)" "host env: $(grep A1_OUTER "$CASE/log/bwrap.hostenv")"
case_start env-caller
after="$(env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" bash -c 'bash "$1" "$2" -- true >/dev/null 2>&1; echo "rc=$?"; printenv A1_OUTER_SANDBOX || echo "unset"' _ "$SCRIPT" "$CASE/wt")"
check "E4 the caller's environment after the script returns has no A1_OUTER_SANDBOX" "$([[ "$after" == "rc=0
unset" ]]; echo $?)" "after: $after"

# ---------- payload signal dispositions (review fix, Reinhard MAJOR) ----------
# The script starts systemd-run with `&`; a bash `&` job ignores SIGINT and SIGQUIT and the whole tree
# inherits that (SigIgn 0000000000000006). The payload gets both reset to default.
# Red-making change: drop the signal reset `env --default-signal --` (list-less since spec 048; it was `=INT,QUIT`) from the payload argv -> Z1, Z1a.
case_start sigign
run_osbx "$CASE/wt" -- bash -c 'grep -i "^SigIgn" /proc/$$/status; grep -i "^SigIgn" /proc/self/status'
mask="$(awk '/^SigIgn/{print $2; exit}' "$CASE/out")"
check_rc "Z0 payload reads its signal masks" 0
# (a bash payload ignores SIGQUIT in itself by design, bash(1); its children get the default back, so SIGQUIT is judged on the child)
check "Z1 SIGINT (bit 1) is not ignored in the payload shell (SigIgn=$mask)" "$([[ -n "$mask" ]] && (( (16#$mask & 2) == 0 )); echo $?)" "out: $(cat "$CASE/out")"
mask2="$(awk '/^SigIgn/{m=$2} END{print m}' "$CASE/out")"
check "Z1a SIGINT and SIGQUIT (bits 1 and 2) are both default in a child process of the payload (SigIgn=$mask2)" "$([[ -n "$mask2" ]] && (( (16#$mask2 & 6) == 0 )); echo $?)"
check "Z1b the payload's own argv is intact (cwd, args, status pass through)" "$(run_osbx "$CASE/wt" -- bash -c 'exit $(( $1 + 1 ))' _ 4; [[ "$RC" -eq 5 ]]; echo $?)"

# ---------- Linux only (review fix minor 6) ----------
# Red-making change: drop the uname check -> Y1, Y1a, Y1b.
case_start linux-only
OSBX_ENV=("STUB_UNAME=Darwin")
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "Y1 on a non-Linux host (uname -s Darwin): exit 99" 99
check "Y1a the message says 'Linux only (bwrap, systemd-run, GNU coreutils)'" "$(grep -qF 'Linux only (bwrap, systemd-run, GNU coreutils)' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
check "Y1b nothing ran, no base dir, no run dir, stubs idle" "$(nothing_started && [[ ! -e "$CASE/base" ]]; echo $?)"
run_osbx --help
check_rc "Y2 --help still works on any host" 0
case_start linux-ok
run_osbx "$CASE/wt" -- true
check_rc "Y3 on Linux the check passes" 0

# ---------- what the sandbox hides: /var/tmp and a HOME outside /home (review fix minor 5) ----------
# Everything below /var/tmp (other users' scratch dirs, other run dirs, session data) stays invisible: tmpfs over
# /var/tmp, and the run dir's home/tmp, the worktree and its .git are bound AFTER it so they win. A passwd HOME
# outside /home (and not below the dirs that are hidden anyway, not a system dir) is hidden by a tmpfs as well.
# Red-making changes: no --tmpfs /var/tmp -> V1; /var/tmp tmpfs after the binds -> V1a; no home hiding -> V2, V2a.
case_start vartmp
run_osbx "$CASE/wt" -- true
A="$CASE/log/bwrap.main.argv"
vt="$(argv_pos "$A" --tmpfs /var/tmp)"; bh="$(argv_pos "$A" --bind "$(awk '$0=="--setenv"{getline n; getline v; if(n=="HOME")print v}' "$A")" "$(awk '$0=="--setenv"{getline n; getline v; if(n=="HOME")print v}' "$A")")"
bw_="$(argv_pos "$A" --bind "$CASE/wt" "$CASE/wt")"; bc="$(argv_pos "$A" --ro-bind "$CASE/wt/.git" "$CASE/wt/.git")"
check "V1 --tmpfs /var/tmp is in the argv" "$([[ -n "$vt" ]]; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
check "V1a it comes before every bind of the run dir's home/tmp, the worktree and the common .git (those win)" "$([[ -n "$vt" && -n "$bh" && -n "$bw_" && -n "$bc" && "$vt" -lt "$bh" && "$vt" -lt "$bw_" && "$vt" -lt "$bc" ]]; echo $?)" "vt=$vt home=$bh wt=$bw_ common=$bc"
check "V1b the base dir's other run dirs stay hidden too (tmpfs over the base dir is kept)" "$(argv_seq "$A" --tmpfs "$CASE/base"; echo $?)"
tm="$(awk '$0=="--tmpfs"{getline s; print s}' "$A" | grep -vxF -e /var/snap -e /var/lib/lxd -e /var/lib/docker -e /var/lib/libvirt | tr '\n' ' ')"   # the daemon dirs (SS2) come on top where present
check "V2a a HOME below /home adds no further tmpfs (only /tmp /var/tmp /run /home and the base dir)" "$([[ "$tm" == "/tmp /var/tmp /run /home $CASE/base " ]]; echo $?)" "tmpfs: $tm"
case_start home-out
OSBX_ENV=("STUB_PASSWD_HOME=/usr/share")
run_osbx "$CASE/wt" -- true
A="$CASE/log/bwrap.main.argv"
th="$(argv_pos "$A" --tmpfs /usr/share)"; fb="$(awk '$0=="--bind"{print NR; exit}' "$A")"
check "V2 a passwd HOME outside /home (stub: /usr/share) is hidden by a tmpfs, before the first bind" "$([[ -n "$th" && -n "$fb" && "$th" -lt "$fb" ]]; echo $?)" "argv: $(tr '\n' ' ' < "$A")"
for h in /usr /etc / /tmp /var/tmp /run /does/not/exist; do
  case_start home-skip
  OSBX_ENV=("STUB_PASSWD_HOME=$h")
  run_osbx "$CASE/wt" -- true
  tm="$(awk '$0=="--tmpfs"{getline s; print s}' "$CASE/log/bwrap.main.argv" | grep -vxF -e /var/snap -e /var/lib/lxd -e /var/lib/docker -e /var/lib/libvirt | tr '\n' ' ')"
  check "V2b a passwd HOME of '$h' (system dir, already hidden or missing) is not given a second tmpfs" "$([[ "$tm" == "/tmp /var/tmp /run /home $CASE/base " ]]; echo $?)" "rc=$RC tmpfs: $tm err: $(head -c 200 "$CASE/err")"
done

# ---------- --help states the round-2 facts ----------
case_start help2
run_osbx --help
H="$CASE/out"; HF="$(tr '\n' ' ' < "$H" | tr -s ' ')"
check "H8 --help says git add/commit do not work inside (whole gitdir read-only) and names exit 95 for gitlinks and nested .git entries" "$(grep -qi 'git add' "$H" && grep -qi 'read-only' "$H" && grep -qi 'gitlink' "$H" && grep -qi 'nested' "$H"; echo $?)"
check "H9 --help: a worktree flagged 95 must get no host git status" "$(grep -qi 'NO host git status' "$H"; echo $?)"
check "H10 --help names the first-words limits: npx, dlx, exec, env -S, sh -o" "$(grep -q 'npx' "$H" && grep -q 'dlx' "$H" && grep -q 'exec' "$H" && grep -qF 'env -S' "$H" && grep -qF 'sh -o' "$H"; echo $?)"

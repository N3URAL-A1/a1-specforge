#!/usr/bin/env bash
# Helpers for the cases that run the REAL hull script with a REAL bwrap (spec 043 Wave 2). Sourced by run-tests.sh after
# case_start/run_osbx exist. Nothing here is a case.
#
# Three modes, measured once (rh_detect), never declared:
#   full   bwrap and `systemd-run --user --scope` both work (a maintainer host): the real scope with its caps.
#   bwrap  bwrap works, the scope does not (the draft sandbox, a container): a pass-through stand-in for systemd-run is put first
#          on PATH, so every mount, namespace and environment effect is real; only the caps (MemoryMax, RuntimeMaxSec) are not.
#   none   no usable bwrap: the real-hull cases print a named SKIP.
# The payloads of the real-hull cases start with the sandbox-only guard (A1_OUTER_SANDBOX=1 comes from the hull's own --setenv), so
# outside a hull they exit 2 before a single change is made.

RH_MODE=none
RH_PATH=""
RH_HOSTP=""     # bwrap mode only: the directory list the hull gets as A1_OUTER_HOST_PATH (the stand-in systemd-run lives there); empty otherwise
RH_SHARED=""    # bwrap mode only: a copy of _shared whose hull has the same list built in (the runner drops the env seam from its own hull spawns)
RH_ENV=()

# rh_detect: sets RH_MODE and RH_PATH. The pass-through scope lives below the suite scratch root.
rh_detect() {
  RH_MODE=none; RH_PATH="$PATH"
  command -v bwrap >/dev/null 2>&1 && bwrap --ro-bind / / -- true >/dev/null 2>&1 || return 0
  if command -v systemd-run >/dev/null 2>&1 && systemd-run --user --scope --quiet -- true >/dev/null 2>&1; then RH_MODE=full; return 0; fi
  local d="$ROOT/rh-scope"
  mkdir -p "$d" || exit 2
  cat > "$d/systemd-run" <<'STUB'
#!/usr/bin/env bash
# stand-in for `systemd-run --user --scope`: skips the options up to `--` and runs the rest (no caps; used where no user scope exists)
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done
[ "${1:-}" = -- ] && shift
exec "$@"
STUB
  chmod +x "$d/systemd-run"
  RH_MODE=bwrap; RH_PATH="$d:$PATH"
  # spec 044 family A: the hull runs host tools on a fixed PATH (/usr/bin:/bin) where the stand-in is not found. The seam A1_OUTER_HOST_PATH hands it over for direct hull
  # calls (RH_HOSTP); the runner drops the seam from its spawns, so runner cases use a copy of _shared whose OSBX_HOST_PATH line names the stand-in too (the repo file stays untouched).
  RH_HOSTP="$d:/usr/bin:/bin"; RH_SHARED="$ROOT/rh-shared"
  mkdir -p "$RH_SHARED" && cp -R "$REPO_ROOT/_shared/." "$RH_SHARED/" || exit 2
  sed "s|^OSBX_HOST_PATH=.*|OSBX_HOST_PATH=$RH_HOSTP|" "$RH_SHARED/bin/outer-sandbox.sh" > "$RH_SHARED/bin/outer-sandbox.new" && mv "$RH_SHARED/bin/outer-sandbox.new" "$RH_SHARED/bin/outer-sandbox.sh" && chmod 755 "$RH_SHARED/bin/outer-sandbox.sh" || exit 2
  grep -q "^OSBX_HOST_PATH=$RH_HOSTP\$" "$RH_SHARED/bin/outer-sandbox.sh" || { echo "real-hull.sh: the copy's OSBX_HOST_PATH line was not rewritten" >&2; exit 2; }
}
rh_detect

# rh_case <name>: a plain repo with one commit in $CASE/wt, a fake HOME and a log dir (like case_start, real tools).
rh_case() {
  case_start "$1"
  git -C "$CASE/wt" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init || exit 2
  RH_ENV=()
}

# rh_run <hull args...>: the real script, real bwrap, a cleared environment (no network: the hull default); stdout/stderr in $CASE/out, $CASE/err; status in RC.
rh_run() {
  env -i PATH="$RH_PATH" ${RH_HOSTP:+A1_OUTER_HOST_PATH="$RH_HOSTP"} XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8 \
    A1_OUTER_BASE="$CASE/base" ${RH_ENV[@]+"${RH_ENV[@]}"} bash "$SCRIPT" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}

# rh_skip <label>: the named SKIP of a real-hull case.
rh_skip() { skp "$1: no usable bwrap here (RH_MODE=none); the stub cases cover the argv"; }

# rh_names <file> <prefix>: the payload result lines "<prefix> <name>" of a file, names only, one per line.
rh_names() { grep "^$2 " "$1" 2>/dev/null | sed "s/^$2 //"; }

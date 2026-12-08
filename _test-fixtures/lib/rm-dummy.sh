# rm-dummy.sh: the root dummy for tests that hand "/" (or //, /., /..) to a guard on purpose.
# Owner hard rule (2026-12-08, review of PR #189): a test never runs a REAL recursive delete of a root-like path, not even when
# the guard under test is broken. `a1_fx_install_rm_dummy <dir>` puts a dummy `rm` and `unguarded-delete` in <dir>, prepends <dir>
# to PATH and exports RM_LOG (the file that records every root-like target the dummy was asked to delete and skipped),
# REAL_RM_BIN and A1_FX_RM_PRELOAD (a node preload that does the same for fs.rmSync/rmdirSync/unlinkSync/rm). Every other target
# goes to the real rm. Source it after tmp.sh. `a1_fx_root_attempts` prints the number of logged attempts.
a1_fx_install_rm_dummy() {
  local dir="$1" real
  [ -n "$dir" ] && [ -d "$dir" ] || a1_fx_die "a1_fx_install_rm_dummy: needs an existing dir"
  real="$(command -v rm)" || a1_fx_die "no rm on PATH"
  RM_LOG="$dir/root-attempts.log"; : > "$RM_LOG"
  # the real rm and the log path are baked into the dummy: children started with `env -i` still find them
  { printf '#!/bin/sh\nREAL_RM_BIN=%s\nRM_LOG=%s\n' "'$real'" "'$RM_LOG'"; cat <<'DUMMY'
# dummy rm: a root-like target is logged and skipped, everything else goes to the real rm
case "$0" in *unguarded-delete) set -- -r -f -- "$@" ;; esac
n=$#; dd=0
# resolved(): the physical path of an argument (cd -P / pwd -P for the directory part): "/..", "//", "/./", a symlink to "/" all end up as "/"
resolved() {
  local a="$1" d b
  if [ -d "$a" ]; then ( cd -P "$a" 2>/dev/null && pwd -P ); return; fi
  d="$(dirname -- "$a")"; b="$(basename -- "$a")"
  d="$( cd -P "$d" 2>/dev/null && pwd -P )" || { printf '%s' "$a"; return; }
  case "$d" in /) printf '/%s' "$b" ;; *) printf '%s/%s' "$d" "$b" ;; esac
}
while [ "$n" -gt 0 ]; do
  a="$1"; shift; n=$((n - 1)); skip=0
  if [ "$dd" = 0 ] && [ "$a" = "--" ]; then dd=1
  elif [ "$dd" = 0 ] && case "$a" in -*) true ;; *) false ;; esac; then :
  else
    case "$a" in
      /*|.|..|*/..|*/.) r="$(resolved "$a")"; case "$r" in /|//|"") printf '%s\n' "$a" >> "$RM_LOG"; skip=1 ;; esac ;;
    esac
  fi
  [ "$skip" = 1 ] || set -- "$@" "$a"
done
exec "$REAL_RM_BIN" "$@"
DUMMY
  } > "$dir/rm"
  chmod +x "$dir/rm"; cp "$dir/rm" "$dir/unguarded-delete"
  { printf "process.env.RM_LOG = process.env.RM_LOG || '%s';\n" "$RM_LOG"; cat "$A1_FX_LIB_DIR/fs-root-dummy.cjs"; } > "$dir/fs-root-dummy.cjs"
  A1_FX_RM_PRELOAD="$dir/fs-root-dummy.cjs"
  PATH="$dir:$PATH"; REAL_RM_BIN="$real"; export PATH RM_LOG REAL_RM_BIN A1_FX_RM_PRELOAD
}
a1_fx_root_attempts() { grep -c . "$RM_LOG" 2>/dev/null || true; }

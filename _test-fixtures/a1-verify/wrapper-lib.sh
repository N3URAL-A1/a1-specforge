# Shared helpers of cases-wrapper*.sh (spec 037). Sourced, never run. Needs the run-tests.sh helpers: newproj, stub, cfg, seal, g, WORK, P.
# Recording stub: bin/wrap (exported through {wrapper_dir}) logs `<side>|<basename of $0> <its whole argv>` into $A1_FX_WLOG and then runs the command after `--`.
# side = base | head (the git-archive snapshot the call runs in) | live (no snapshot).
# `ok`-style command stubs that must prove they ran append a line to $A1_FX_CLOG (wlstub): executions == wrapper log lines means none ran bare.

wsetup() { # wsetup <label> <config json> [<stub names...>]: project with the recording wrapper and plain ok stubs, sealed on main
  newproj "$1"
  printf '#!/usr/bin/env bash\ncase "$(pwd -P)" in *-base-*) s=base;; *-head-*) s=head;; *) s=live;; esac\nprintf "%%s|%%s\\n" "$s" "${0##*/} $*" >> "${A1_FX_WLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap"
  printf '#!/usr/bin/env bash\ncase "$(pwd -P)" in *-base-*) s=base;; *-head-*) s=head;; *) s=live;; esac\nprintf "%%s|%%s\\n" "$s" "${0##*/} $*" >> "${A1_FX_WLOG:?}"\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/bin/wrap2"
  chmod +x "$P/bin/wrap" "$P/bin/wrap2"
  stub ok 'exit 0'; stub ok2 'exit 0'
  eval "${WSETUP_HOOK:-:}"
  [[ -n "$2" ]] && cfg "$2"
  seal
  export A1_FX_WLOG="$WORK/wlog-$1"; : > "$A1_FX_WLOG"
}
# wlstub <name> <exit code>: a command that appends `<name>` to $A1_FX_CLOG whenever it really runs
wlstub() { stub "$1" "echo $1 >> \"\${A1_FX_CLOG:?}\"; exit $2"; }
clog() { LC_ALL=C sort "$A1_FX_CLOG" | tr '\n' ';'; }
wcommit_head() { printf 'module.exports = 2;\n' > "$P/src/app.js"; g "$P" commit -q -am head; }
wlog() { LC_ALL=C sort "$A1_FX_WLOG" | tr '\n' ';'; }
WAP='{"dir":"bin","argv":["{wrapper_dir}/wrap"]}'

# wdisp <fingerprint> [by] [reviewer]: a committed config_change disposition for exactly that fingerprint, upheld by a reviewer
wdisp() {
  (cd "$P" && node "$TOOLS" disposition add --kind config_change --fingerprint "$1" --reason "fixture: reviewed" --by "${2:-fx}" >/dev/null 2>&1
   node "$TOOLS" disposition review "$1" --verdict upheld --reason "fixture: ok" --by "${3:-reviewer}" >/dev/null 2>&1)
  g "$P" add -A; g "$P" commit -q -m "disposition"
}
# whead <config json>: commit a new .a1/verify.json on the head branch
whead() { printf '%s\n' "$1" > "$P/.a1/verify.json"; g "$P" add -A; g "$P" commit -q -m "head config"; }

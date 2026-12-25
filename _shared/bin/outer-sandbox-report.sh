# outer-sandbox-report.sh: the shell part of the report helper of the hull (spec 065 FR-015, FR-027). SOURCE it AFTER outer-sandbox.sh: it defines
# data and functions only and has no side effects. It needs OSBX_FIXED_PATH, osbx_unsafe_mode and osbx_helper_no of outer-sandbox.sh.
#
#   osbx_report_check SHARED   0 when every file of OSBX_REPORT_MODULES below SHARED (the _shared folder) passes the helper rules: a regular file,
#                              no link (also not its folder), not writable by other users or by a foreign group, owned by the caller or root,
#                              and the same for its folder; the SHARED folder itself follows the folder rule. Else 97, naming the first bad file.
#                              A missing argument is a refusal (97), never an abort of the calling shell.
#   osbx_report_run SHARED ARGS...   osbx_report_check, and only when it passes: $OSBX_NODE SHARED/bin/outer-bug-report.cjs ARGS...
#
# SHARED is an argument, never read from the environment: the loader of outer-sandbox.sh takes no helper from there either. The list is the
# closure of outer-bug-report.cjs; a case of verify-hull-twin.cjs compares it with the modules that are really loaded.
OSBX_REPORT_MODULES=(
  bin/outer-bug-report.cjs lib/bug-report-file.cjs lib/bug-report-git.cjs lib/path-trust.cjs
  lib/io-frontmatter.cjs lib/io-nested-frontmatter.cjs lib/io-scalar.cjs lib/fs-safe.cjs lib/rm-guard.cjs
)

osbx_report_dir() {   # osbx_report_dir DIR: the folder rule of osbx_load_helper on one folder: no link, not writable by others, owned by the caller or root
  local PATH=$OSBX_FIXED_PATH d=${1-} u
  [ -n "$d" ] || { osbx_helper_no "(no folder)" "was not given"; return; }
  [ ! -L "$d" ] || { osbx_helper_no "$d" "is a symlink"; return; }
  { ! osbx_unsafe_mode "$d"; } || { osbx_helper_no "$d" "is writable by other users or by a foreign group"; return; }
  u=$(stat -L -c %u -- "$d" 2>/dev/null)
  [ "$u" = "$(id -u)" ] || [ "$u" = 0 ] || { osbx_helper_no "$d" "belongs to another user"; return; }
}

osbx_report_one() {   # osbx_report_one FILE: the five checks of osbx_load_helper, on one file and its folder
  local PATH=$OSBX_FIXED_PATH h=${1-} d u
  [ -n "$h" ] || { osbx_helper_no "(no file)" "was not given"; return; }
  d=${h%/*}
  [ -f "$h" ] && [ ! -L "$h" ] || { osbx_helper_no "$h" "is missing, not a regular file or a symlink"; return; }
  [ ! -L "$d" ] || { osbx_helper_no "$h" "lies in a directory that is a symlink"; return; }
  if osbx_unsafe_mode "$h"; then osbx_helper_no "$h" "is writable by other users or by a foreign group"; return; fi
  { ! osbx_unsafe_mode "$d"; } || { osbx_helper_no "$h" "lies in a directory that is writable by other users or by a foreign group"; return; }
  u=$(stat -L -c %u -- "$h" 2>/dev/null)
  [ "$u" = "$(id -u)" ] || [ "$u" = 0 ] || { osbx_helper_no "$h" "belongs to another user"; return; }
  u=$(stat -L -c %u -- "$d" 2>/dev/null)
  [ "$u" = "$(id -u)" ] || [ "$u" = 0 ] || { osbx_helper_no "$h" "lies in a directory that belongs to another user"; return; }
}

osbx_report_check() {
  local root=${1-} f
  [ -n "$root" ] || { osbx_helper_no "(no folder)" "the shared folder was not given"; return; }
  osbx_report_dir "$root" || return
  for f in "${OSBX_REPORT_MODULES[@]}"; do osbx_report_one "$root/$f" || return; done
}

osbx_report_run() {
  local root=${1-}
  if [ $# -gt 0 ]; then shift; fi
  osbx_report_check "$root" || return
  [ -n "${OSBX_NODE-}" ] || { echo "outer-sandbox: OSBX_NODE is not set; refusing to run" >&2; return 97; }
  "$OSBX_NODE" "$root/bin/outer-bug-report.cjs" "$@"
}

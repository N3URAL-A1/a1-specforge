# outer-sandbox-report.sh: the shell part of the report helper of the hull (spec 065 FR-015, FR-027). SOURCE it AFTER outer-sandbox.sh: it defines
# data and functions only and has no side effects. It needs OSBX_FIXED_PATH, osbx_unsafe_mode and osbx_helper_no of outer-sandbox.sh.
#
#   osbx_report_check SHARED   0 when every file of OSBX_REPORT_MODULES below SHARED (the _shared folder) passes the helper rules: a regular file,
#                              no link (also not its folder), not writable by other users or by a foreign group, owned by the caller or root,
#                              and the same for its folder. Else 97, naming the first bad file.
#   osbx_report_run SHARED ARGS...   osbx_report_check, and only when it passes: $OSBX_NODE SHARED/bin/outer-bug-report.cjs ARGS...
#
# SHARED is an argument, never read from the environment: the loader of outer-sandbox.sh takes no helper from there either. The list is the
# closure of outer-bug-report.cjs; a case of verify-hull-twin.cjs compares it with the modules that are really loaded.
OSBX_REPORT_MODULES=(
  bin/outer-bug-report.cjs lib/bug-report-file.cjs lib/bug-report-git.cjs lib/path-trust.cjs
  lib/io-frontmatter.cjs lib/io-nested-frontmatter.cjs lib/io-scalar.cjs lib/fs-safe.cjs lib/rm-guard.cjs
)

osbx_report_one() {   # osbx_report_one FILE: the five checks of osbx_load_helper, on one file and its folder
  local PATH=$OSBX_FIXED_PATH h=${1:?} d u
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
  local root=${1:?osbx_report_check needs the shared folder} f
  for f in "${OSBX_REPORT_MODULES[@]}"; do osbx_report_one "$root/$f" || return; done
}

osbx_report_run() {
  local root=${1:?osbx_report_run needs the shared folder}; shift
  osbx_report_check "$root" || return
  "${OSBX_NODE:?osbx_report_run needs OSBX_NODE}" "$root/bin/outer-bug-report.cjs" "$@"
}

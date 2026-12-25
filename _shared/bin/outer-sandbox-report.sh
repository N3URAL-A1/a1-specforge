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

# osbx_report_help_text: the part of --help that names --bug-report (spec 065 FR-026..FR-029); printed by osbx_help of outer-sandbox-prefix.sh once this file is loaded.
osbx_report_help_text() {
  cat <<'HELP'

Fix report (spec 065): outer-sandbox.sh <worktree> --bug-report <id> [--bug-slug <slug>] ... -- <command...>
--bug-report <id> (at most once) names the fix report project/<slug>/fixes/<id>.md below A1_VAULT_ROOT of the caller. A host helper reads and checks it BEFORE
the command starts (the vault root outside every work tree, no link on the way, the owner and write rules, at most 256 KB, type bug-report) and reduces it to an
extract: id, slug, type, bug_slug, status, red_ids (a frontmatter block list of at most 200 ids, each at most 300 printable ASCII characters) and the SHA-256 of the
report. Never a byte of the body, no vault path and no other report reaches the command. The extract is the one read-only file /run/a1-bug-report.json and
A1_OUTER_BUG_REPORT=/run/a1-bug-report.json is set inside; both exist only with the option. The SHA-256 is repeated on stderr as: outer-sandbox: bug_report_sha256 <hex>.
--bug-slug <slug> (only with --bug-report) names the project; without it the slug is the project of docs/product/ROADMAP.md at the merge-base, never the head, the
worktree or its folder name. Only this command line names the id and the slug: not the PR, a config or a variable.
Refused with exit 97 before anything starts, no run without the report follows: bug_report_id (an id that is empty, has a slash, ends in .postmortem, a second
--bug-report, --bug-slug alone), bug_report_slug (no slug), bug_report_refused with the cause hull_in_worktree (the hull or its module folder _shared/lib lies inside the
checked worktree), helper_missing (an exported hull without the helper and its modules) or the cause named by the helper (report missing, a link, a second hard link,
a wrong type, no red_ids, an inline or empty list, a status of duplicate, wont-fix or cant-reproduce, a bug_slug or status that is not one word). --rw-path must not
overlap the folder _shared/lib of the hull, with or without the option. With the option the hull also refuses: config_repo (--bug-report together with --config-repo) and
base_overlap (the base dir A1_OUTER_BASE lies on, above or below the worktree, a --rw-path or a --ro-path). The refusal is printed as: outer-sandbox: bug_report_refused: cause <word>: <text>.
A vault outside the hidden trees (/home, HOME, /tmp, /var/tmp, /run) is not hidden by the hull: the whole file system is bound read-only, so the command can read such a vault.
HELP
}

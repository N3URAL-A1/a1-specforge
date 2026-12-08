#!/usr/bin/env bash
# lint-tests.sh: static gate for the fixture suites (spec 039-specforge-test-guard, FR-009 to FR-013).
# Fails when a test file creates or deletes scratch dirs without going through lib/tmp.sh / lib/safe-tmp.cjs.
#
#   bash _test-fixtures/lib/lint-tests.sh [--paths PATH...] [--no-baseline | --baseline FILE]
#                                         [--shrink-baseline | --write-baseline] [--verbose]
#
# Rules (rule id, what it flags):
#   mktemp-d         `mktemp` with -d, -td, --directory ... (use mk_workdir)
#   rm-rf-var        recursive `rm` (any flag order, -rf -fr -r -f -R --recursive) whose target holds a variable, is `{}`
#                    (find -exec) or missing (xargs): use a1_fx_rm_tree
#   rm-rf-literal    recursive `rm` of a literal target (test payload text): allowed only with an inline marker
#                    `# a1-fx-lint: allow <reason>` on the same line (the lint counts and lists the markers)
#   rmsync           rmSync / fs.rm( / fsp.rm( / promises.rm( (use safe-tmp.cjs rmTree)
#   entry-no-guard   a run*.sh under _test-fixtures/ without a line that sources lib/tmp.sh
# Scope: _test-fixtures/** (.sh .bash .cjs .js .mjs) plus the nine named bin scripts. Never scanned: the frozen old
# guard and the self-test case data (by name). The two guard implementations lib/tmp.sh and lib/safe-tmp.cjs are exempt
# from the first four rules (they are the one place that deletes; reviewed). Comment lines and trailing comments are
# ignored. A `rm` after git or a *git wrapper in the same command (git rm -r) is not a file deletion. The matcher below is the only matcher: it also produces the class count printed on the LINT-RAN line.
#
# Baseline: lint-baseline.txt holds one `file:rule:line text` entry per accepted finding (matched by text, so line moves do
# not matter). A finding without an entry fails; an entry that matches nothing fails (the list can only shrink).
# --shrink-baseline drops stale entries and refuses to add any; --write-baseline writes the first list (empty file only).
# --paths limits the scan and the stale check to the given files/dirs and still prints the count.
# Exit: 0 clean, 1 findings or stale entries, 2 usage error. Bash 3.2 and BSD awk compatible. Must run from a snapshot
# without .git (find, not git ls-files).
set -u
LC_ALL=C
export LC_ALL

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
BASELINE="$HERE/lint-baseline.txt"
USE_BASELINE=1
MODE=check
VERBOSE=0
PATHS=()
BIN_FILES="affected-trace.sh ci-install-gitleaks.sh check-assert-deletions.sh install.sh install-specforge-alias.sh verify-install-sync.sh run-suites.sh run-suites-proc.sh run-suites-report.sh"

usage() { echo "usage: lint-tests.sh [--paths PATH...] [--no-baseline | --baseline FILE] [--shrink-baseline | --write-baseline] [--verbose]" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --paths) shift; while [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; do PATHS+=("$1"); shift; done; [ ${#PATHS[@]} -gt 0 ] || usage ;;
    --no-baseline) USE_BASELINE=0; shift ;;
    --baseline) [ $# -ge 2 ] || usage; BASELINE="$2"; shift 2 ;;
    --shrink-baseline) MODE=shrink; shift ;;
    --write-baseline) MODE=write; shift ;;
    --verbose) VERBOSE=1; shift ;;
    *) usage ;;
  esac
done
[ "$USE_BASELINE" -eq 0 ] && [ "$MODE" != check ] && { echo "lint-tests: --no-baseline cannot be combined with $MODE" >&2; exit 2; }

is_excluded() {
  case "$1" in
    */_test-fixtures/lib/old-tmp.sh.frozen|*/a1-tmp-hygiene/lint-selftest-cases.txt) return 0 ;;
  esac
  return 1
}

FILES=()
add_dir() {
  find "$1" \( -name node_modules -o -name .git \) -prune -o -type f \
    \( -name '*.sh' -o -name '*.bash' -o -name '*.cjs' -o -name '*.js' -o -name '*.mjs' \) -print
}
collect() {
  local p b
  if [ ${#PATHS[@]} -eq 0 ]; then
    add_dir "$REPO/_test-fixtures"
    for b in $BIN_FILES; do [ -f "$REPO/bin/$b" ] && echo "$REPO/bin/$b"; done
  else
    for p in "${PATHS[@]}"; do
      if [ -d "$p" ]; then add_dir "$p"
      elif [ -f "$p" ]; then echo "$p"
      else echo "lint-tests: no such path: $p" >&2; exit 2
      fi
    done
  fi
}
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in /*) ;; *) f="$PWD/$f" ;; esac
  is_excluded "$f" || FILES+=("$f")
done < <(collect | sort -u)

NFILES=${#FILES[@]}
[ "$NFILES" -eq 0 ] && FILES=(/dev/null)
FULL=1; [ ${#PATHS[@]} -gt 0 ] && FULL=0
BASEFILE=""; [ "$USE_BASELINE" -eq 1 ] && BASEFILE="$BASELINE"
if [ "$MODE" = write ]; then
  if [ -f "$BASELINE" ] && [ "$(grep -cvE '^[[:space:]]*(#|$)' "$BASELINE")" -gt 0 ]; then
    echo "lint-tests: --write-baseline refuses: $BASELINE already has entries (empty it by hand first)" >&2; exit 2
  fi
fi
OUT=""; [ "$MODE" != check ] && OUT="$BASELINE.new.$$"

# One awk process for the whole tree. FILENAME is absolute; rel is the repo-relative form (or the absolute path outside).
awk -v repo="$REPO" -v basefile="$BASEFILE" -v full="$FULL" -v mode="$MODE" -v outfile="$OUT" \
    -v verbose="$VERBOSE" -v nfiles="$NFILES" '
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
function stripq(t,   c) {
  while (length(t) > 0) { c = substr(t, 1, 1); if (index(QCH, c) > 0) t = substr(t, 2); else break }
  while (length(t) > 0) { c = substr(t, length(t), 1); if (index(QCH, c) > 0) t = substr(t, 1, length(t) - 1); else break }
  return t
}
# cut a trailing comment: "#" (sh) or "//" (js) outside quotes, at the start of a word
function strip_comment(s, js,   i, n, c, q, prev) {
  n = length(s); q = ""; prev = " "
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (q == SQ) { if (c == SQ) q = ""; prev = c; continue }
    if (c == "\\") { i++; prev = "x"; continue }
    if (q == DQ) { if (c == DQ) q = ""; prev = c; continue }
    if (c == SQ || c == DQ) { q = c; prev = c; continue }
    if (!js && c == "#" && (prev == " " || prev == "\t" || i == 1)) return substr(s, 1, i - 1)
    if (js && c == "/" && substr(s, i + 1, 1) == "/" && (prev == " " || prev == "\t" || i == 1)) return substr(s, 1, i - 1)
    prev = c
  }
  return s
}
# split into words; ; | & ( ) and backtick become a separator token ";"
function tokenize(s,   i, n, c, cur) {
  nt = 0; cur = ""; n = length(s)
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (c == " " || c == "\t") { if (cur != "") { tk[++nt] = cur; cur = "" } }
    else if (c == ";" || c == "|" || c == "&" || c == "(" || c == ")" || c == "`") {
      if (cur != "") { tk[++nt] = cur; cur = "" }
      tk[++nt] = ";"
    } else cur = cur c
  }
  if (cur != "") tk[++nt] = cur
}
function basename_of(t,   n, parts) { if (index(t, "/") > 0) { n = split(t, parts, "/"); return parts[n] } return t }
# true when an earlier word of the same command is git or a *git wrapper (git -C d rm -r, mg_git d rm -r): not a file rm
function after_git(i,   k, w) {
  for (k = i - 1; k >= 1 && tk[k] != ";"; k--) { w = basename_of(stripq(tk[k])); if (w ~ /git$/) return 1 }
  return 0
}
function is_rec_flag(f,   rest) {
  if (f == "--recursive") return 1
  if (substr(f, 1, 1) != "-" || substr(f, 2, 1) == "-") return 0
  rest = substr(f, 2)
  if (rest !~ /^[A-Za-z]+$/) return 0
  return (index(rest, "r") > 0 || index(rest, "R") > 0)
}
function emit(rule, ln, text,   key) {
  cls++
  key = rel SUBSEP rule SUBSEP text
  if (mode == "write") { wlist[++nw] = rel ":" rule ":" text; return }
  if ((key in bl) && used[key] < bl[key]) { used[key]++; exc++; if (verbose) print "EXCEPTED " rel ":" ln " " rule " " text; return }
  nw_new++
  print "FINDING " rel ":" ln " " rule " " text
}
function finish_file() {
  if (cur_file == "") return
  if (is_entry && !guard_seen) emit("entry-no-guard", 1, "(no line sources lib/tmp.sh)")
}
function start_file(   n, parts, base) {
  finish_file()
  cur_file = FILENAME
  rel = FILENAME
  if (index(rel, repo "/") == 1) rel = substr(rel, length(repo) + 2)
  scanned[rel] = 1
  js = (rel ~ /\.(cjs|js|mjs)$/)
  exempt = (rel ~ /(^|\/)_test-fixtures\/lib\/(tmp\.sh|safe-tmp\.cjs)$/)
  n = split(rel, parts, "/"); base = parts[n]
  is_entry = (base ~ /^run.*\.sh$/ && index("/" rel, "/_test-fixtures/") > 0)
  guard_seen = 0
}
function load_baseline(   line, p1, p2, rule, path, text, key) {
  if (basefile == "") return
  while ((getline line < basefile) > 0) {
    nbl++; bll[nbl] = line; blk[nbl] = ""
    sub(/\r$/, "", line)
    if (line ~ /^[ \t]*(#|$)/) continue
    p1 = index(line, ":"); if (p1 == 0) continue
    path = substr(line, 1, p1 - 1); line = substr(line, p1 + 1)
    p2 = index(line, ":"); if (p2 == 0) continue
    rule = substr(line, 1, p2 - 1); text = substr(line, p2 + 1)
    key = path SUBSEP rule SUBSEP text
    bl[key]++; blk[nbl] = key; nentries++
  }
  close(basefile)
}
BEGIN {
  SQ = sprintf("%c", 39); DQ = "\""; QCH = "\\" SQ DQ
  RE_RMS1 = "(^|[^A-Za-z0-9_])" "rm" "Sync" "([^A-Za-z0-9_]|$)"
  RE_RMS2 = "(^|[^A-Za-z0-9_])(fs|fsp|promises)[.]" "rm" "[ \t]*[(]"
  cls = 0; exc = 0; nw_new = 0; nallow = 0; nw = 0; nbl = 0; nentries = 0; cur_file = ""
  load_baseline()
}
FNR == 1 { start_file() }
{
  raw = $0
  sub(/\r$/, "", raw)
  txt = trim(raw)
  if (txt == "") next
  if (txt ~ /^#/) next
  if (js && (txt ~ /^\/\// || txt ~ /^\*/ || txt ~ /^\/\*/)) next
  if (index(raw, "rm") == 0 && index(raw, "mktemp") == 0 && index(raw, "tmp.sh") == 0) next
  allow_reason = ""
  p = index(raw, "a1-fx-lint: allow ")
  if (p > 0) allow_reason = trim(substr(raw, p + length("a1-fx-lint: allow ")))
  code = strip_comment(raw, js)
  if (is_entry && code ~ /(^|[^A-Za-z0-9_])(source|\.)[ \t]+.*tmp\.sh/) guard_seen = 1
  if (exempt) next
  tokenize(code)
  for (i = 1; i <= nt; i++) {
    name = basename_of(stripq(tk[i]))
    if (name == "rm" && !after_git(i)) {
      j = i + 1; rec = 0
      while (j <= nt && tk[j] != ";") {
        f = stripq(tk[j])
        if (f == "--") { j++; break }
        if (substr(f, 1, 1) != "-") break
        if (is_rec_flag(f)) rec = 1
        j++
      }
      if (rec) {
        dyn = 0; ntg = 0
        while (j <= nt && tk[j] != ";") {
          t = tk[j]
          if (t != "+" && t != "\\") { ntg++; if (index(t, "$") > 0 || index(t, "{}") > 0) dyn = 1 }
          j++
        }
        if (ntg == 0) dyn = 1
        if (dyn) emit("rm-rf-var", FNR, txt)
        else if (allow_reason != "") { nallow++; print "LINT-ALLOW " rel ":" FNR " " allow_reason }
        else emit("rm-rf-literal", FNR, txt)
      }
    } else if (name == "mktemp") {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) {
        f = stripq(tk[j])
        if (f == "--directory" || (substr(f, 1, 1) == "-" && substr(f, 2, 1) != "-" && f ~ /^-[A-Za-z]+$/ && index(f, "d") > 0)) { emit("mktemp-d", FNR, txt); break }
      }
    }
  }
  if (code ~ RE_RMS1 || code ~ RE_RMS2) emit("rmsync", FNR, txt)
}
END {
  finish_file()
  stale = 0
  for (k in bl) {
    split(k, kp, SUBSEP)
    if (!full && !(kp[1] in scanned)) continue
    left = bl[k] - used[k]
    if (left > 0) { stale += left; print "STALE " kp[1] " " kp[2] " " kp[3] }
  }
  for (k in used) rem[k] = used[k]
  if (mode == "shrink" && nw_new == 0) {
    for (n = 1; n <= nbl; n++) {
      k = blk[n]
      if (k == "") { print bll[n] > outfile; continue }
      split(k, kp, SUBSEP)
      if (!full && !(kp[1] in scanned)) { print bll[n] > outfile; continue }
      if (rem[k] > 0) { rem[k]--; print bll[n] > outfile }
    }
    close(outfile)
    print "LINT-SHRINK removed=" stale
    stale = 0
  }
  if (mode == "write") {
    print "# lint-baseline.txt: accepted findings of lint-tests.sh, one `file:rule:line text` entry each (spec 039)." > outfile
    print "# The list may only shrink: lint-tests.sh --shrink-baseline. Empty at feature close." > outfile
    for (n = 1; n <= nw; n++) print wlist[n] > outfile
    close(outfile)
    print "LINT-WRITE entries=" nw
  }
  print "LINT-RAN files=" nfiles " rules=5 class_count=" cls
  print "LINT-DETAIL excepted=" exc " new=" nw_new " stale=" stale " allow_markers=" nallow " baseline_entries=" nentries
  exit ((nw_new > 0 || stale > 0) ? 1 : 0)
}' ${FILES[@]+"${FILES[@]}"}
RC=$?

if [ "$MODE" != check ]; then
  if [ -f "$OUT" ]; then mv "$OUT" "$BASELINE"; fi
  [ "$MODE" = write ] && RC=0
fi
exit "$RC"

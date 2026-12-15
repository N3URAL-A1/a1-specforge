#!/usr/bin/env bash
# lint-prod-rm.sh: static gate for SHIPPED code (spec 046-production-rmtree-guard, FR-010 to FR-012, FR-018).
# Fails when production code deletes files without going through the guard (_shared/lib/rm-guard.cjs, _shared/bin/rm-guard.sh).
# Sibling of lint-tests.sh (which guards the fixture suites); same structure: logical lines, quote carry, one awk process.
#
#   bash _test-fixtures/lib/lint-prod-rm.sh [--paths PATH...] [--no-baseline | --baseline FILE]
#                                           [--shrink-baseline | --write-baseline] [--root DIR] [--verbose]
#
# Scope: every *.cjs *.js *.mjs *.sh under the repo root, except _test-fixtures, .a1, docs (at the root), node_modules and .git
# (anywhere). Allowlisted by exact path: _shared/lib/rm-guard.cjs and _shared/bin/rm-guard.sh (whether they exist or not).
# With --paths the given files and directories are scanned as they are (no scope filter, the allowlist still applies).
# Known limit (accepted, spec 046 review round 1): the lint reads text, so a deliberately obfuscated call (a name built from pieces, an eval) passes it; it catches the honest mistake, not an adversary in the repo.
#
# Rules (rule id: what it flags). A finding is one `file:line rule text` line; one line can hold several findings.
#   fs-remove-token        the names of the node removal primitives (rm + Sync, rmdir + Sync, unlink + Sync, rimraf) anywhere in code:
#                          calls, aliases (`unlink: fs.<name>`), injected keys, strings (fail closed). Any file type (node -e payloads).
#   fs-remove-call         async / callback / promise forms: .rm( .rmdir( .unlink( (fs, fs.promises, fsp, any receiver), fs.rm as a
#                          reference, and a bare rm( rmdir( unlink( call in a file that imported one of them by destructuring
#   fs-remove-destructure  a destructure of a removal name from fs, fs/promises or rimraf (`const { unlink: u } = require('fs')`,
#                          also over several lines and `import { rm } from ...`)
#   child-rm               a child-process call (spawn, exec, execFile, fork and their Sync forms, or a *git*-named runner) whose
#                          argv or shell string holds rm, rmdir or unlink as a command word
#   child-find-delete      the same for `find ... -delete`
#   git-clean              `git clean`: a quoted 'clean' element in a git argv, a `git clean` string in a child call, or the shell command
#   git-worktree-remove    `git worktree remove`: the quoted array form, a string in a child call, or the shell command
#   sh-rm                  shell rm, rmdir, unlink as a word (also inside strings: fail closed), and a $VAR command word with -rf flags
#   sh-find-delete         shell `find ... -delete`
# Matching works on logical lines. js: // and /* */ comments are cut (a quote-aware scan: a glob such as 'src/**/*.js' is no comment);
# a child-process call counts for all lines up to its closing parenthesis (multi-line argv). sh: a trailing backslash joins the next
# line; a trailing # comment is cut at an unquoted word start; a quote that stays open is carried to the next line. Help text in a
# template literal is no finding unless a child call surrounds it. The matcher below is the only matcher: its count is the baseline.
#
# Baseline (PD-4): lint-prod-rm-baseline.txt, one `<count><TAB><path>` line per file, under `# group: <name>` headers. A file may fall below
# its count (STALE-BASELINE: red until --shrink-baseline lowers it), never rise above it; a file that is not listed allows 0.
# BASELINE_MAX caps the sum and is a fixed number here (lower it with review; 0 at close). --shrink-baseline lowers or drops lines
# (only for the scanned files) and never adds one; it refuses while a finding is above its count. --write-baseline writes the first list
# (empty baseline only). NEVER put --baseline, --write-baseline, --shrink-baseline or --no-baseline into a CI or verify call: the gate call is plain.
# Output: findings, then `PROD-RM-LINT files=<n> findings=<n> excepted=<n> new=<n> stale=<n> baseline_sum=<n> baseline_max=<n>`.
# Exit: 0 clean, 1 findings above the baseline or stale entries, 2 usage error. Bash 3.2 and BSD awk compatible. Must run from a snapshot
# without .git (find, not git ls-files).
set -u
LC_ALL=C
export LC_ALL

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
BASELINE="$HERE/lint-prod-rm-baseline.txt"
# The cap on the baseline sum: the lint's own count on the real tree at the end of Wave 3 (spec 046 D-1). It only goes down; it is 0 since Wave 10.
BASELINE_MAX=0
BM_OVERRIDE=0
ROOT_GIVEN=0
USE_BASELINE=1
MODE=check
VERBOSE=0
PATHS=()

usage() { echo "usage: lint-prod-rm.sh [--paths PATH...] [--no-baseline | --baseline FILE] [--shrink-baseline | --write-baseline] [--baseline-max N --root DIR] [--root DIR] [--verbose]" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --paths) shift; while [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; do PATHS+=("$1"); shift; done; [ ${#PATHS[@]} -gt 0 ] || usage ;;
    --no-baseline) USE_BASELINE=0; shift ;;
    --baseline) [ $# -ge 2 ] || usage; BASELINE="$2"; shift 2 ;;
    --shrink-baseline) MODE=shrink; shift ;;
    --write-baseline) MODE=write; shift ;;
    --root) [ $# -ge 2 ] || usage; REPO="$(cd "$2" && pwd -P)" || usage; ROOT_GIVEN=1; shift 2 ;;
    --baseline-max) [ $# -ge 2 ] || usage; BASELINE_MAX="$2"; BM_OVERRIDE=1; shift 2 ;;
    --verbose) VERBOSE=1; shift ;;
    *) usage ;;
  esac
done
case "$BASELINE_MAX" in ''|*[!0-9]*) usage ;; esac
[ "$BM_OVERRIDE" -eq 1 ] && [ "$ROOT_GIVEN" -ne 1 ] && { echo "lint-prod-rm: --baseline-max is only accepted together with --root (self-test); the gate call is plain" >&2; exit 2; }
[ "$USE_BASELINE" -eq 0 ] && [ "$MODE" != check ] && { echo "lint-prod-rm: --no-baseline cannot be combined with $MODE" >&2; exit 2; }

# baseline: format check and sum
BL_SUM=0
if [ "$USE_BASELINE" -eq 1 ] && [ -f "$BASELINE" ]; then
  bad_line="$(grep -vE '^[[:space:]]*(#|$)' "$BASELINE" | grep -vnE '^[0-9]+	[^	]+$' | head -1)"
  if [ -n "$bad_line" ]; then echo "LINT-BASELINE-FORMAT $BASELINE: every entry is <count><TAB><path> ($bad_line)" >&2; exit 1; fi
  BL_SUM="$(grep -vE '^[[:space:]]*(#|$)' "$BASELINE" | awk -F'\t' '{ s += $1 } END { print s + 0 }')"
  if [ "$MODE" = write ] && [ "$(grep -cvE '^[[:space:]]*(#|$)' "$BASELINE")" -gt 0 ]; then
    echo "lint-prod-rm: --write-baseline refuses: $BASELINE already has entries (empty it by hand first)" >&2; exit 2
  fi
  if [ "$MODE" != write ] && [ "$BL_SUM" -gt "$BASELINE_MAX" ]; then
    echo "LINT-BASELINE-COUNT $BASELINE sums to $BL_SUM; the fixed maximum in lint-prod-rm.sh (BASELINE_MAX) is $BASELINE_MAX: the baseline can only shrink (change the maximum only with review)" >&2
    exit 1
  fi
fi

EXT_ARGS=( \( -name '*.sh' -o -name '*.cjs' -o -name '*.js' -o -name '*.mjs' \) )
collect() {
  local p
  if [ ${#PATHS[@]} -eq 0 ]; then
    find "$REPO" \( -path "$REPO/_test-fixtures" -o -path "$REPO/.a1" -o -path "$REPO/docs" -o -name node_modules -o -name .git \) -prune -o -type f "${EXT_ARGS[@]}" -print
  else
    for p in "${PATHS[@]}"; do
      if [ -d "$p" ]; then find "$p" \( -name node_modules -o -name .git \) -prune -o -type f "${EXT_ARGS[@]}" -print
      elif [ -f "$p" ]; then echo "$p"
      else echo "lint-prod-rm: no such path: $p" >&2; exit 2
      fi
    done
  fi
}
FILES=()
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in /*) ;; *) f="$PWD/$f" ;; esac
  FILES+=("$f")
done < <(collect | sort -u)
NFILES=${#FILES[@]}
[ "$NFILES" -eq 0 ] && FILES=(/dev/null)
FULL=1; [ ${#PATHS[@]} -gt 0 ] && FULL=0
BASEFILE=""; [ "$USE_BASELINE" -eq 1 ] && [ -f "$BASELINE" ] && BASEFILE="$BASELINE"
OUT=""; [ "$MODE" != check ] && OUT="$BASELINE.new.$$"

# One awk process for the whole tree. FILENAME is absolute; rel is the repo-relative form (or the absolute path outside).
awk -v repo="$REPO" -v basefile="$BASEFILE" -v full="$FULL" -v mode="$MODE" -v outfile="$OUT" \
    -v verbose="$VERBOSE" -v nfiles="$NFILES" -v bsum="$BL_SUM" -v bmax="$BASELINE_MAX" '
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
function basename_of(t,   n, parts) { if (index(t, "/") > 0) { n = split(t, parts, "/"); return parts[n] } return t }
# remove quote, escape, comma, bracket and backtick characters everywhere, so a split command word is rejoined
function norm(t,   r, n, i, c) {
  r = ""; n = length(t)
  for (i = 1; i <= n; i++) { c = substr(t, i, 1); if (index(NCH, c) == 0) r = r c }
  return r
}
# number of non-overlapping matches of regex re in s
function cnt(s, re,   n, t) {
  n = 0; t = s
  while (match(t, re)) { n++; t = substr(t, RSTART + (RLENGTH > 0 ? RLENGTH : 1)) }
  return n
}
# the group of a path (register of the plan: the migration wave that owns it)
function group_of(p,   b) {
  b = basename_of(p)
  if (b ~ /[.]sh$/) return "shell"
  if (b ~ /^xprov-.*[.]cjs$/) return "xprov"
  if (b ~ /^intent-.*[.]cjs$/ || b == "worktree.cjs") return "intent"
  if (b ~ /^(locks|disposition-store|gate-log|owner-store|pr-merge-guards)[.]cjs$/ || b ~ /^verify-.*[.]cjs$/) return "state"
  return "vault-tooling"
}
function emit(rule, ln, text) {
  nf[rel]++
  fl[rel, nf[rel]] = ln " " rule " " text
}
# ---- js: one pass that cuts // and /* */ comments (quote aware) and builds code (strings kept) and blank (string contents blanked)
function scan_js(s,   i, n, c, c2) {
  code = ""; blank = ""; n = length(s)
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1); c2 = substr(s, i + 1, 1)
    if (in_blk) {
      if (c == "*" && c2 == "/") { in_blk = 0; i++; code = code " "; blank = blank " " }
      continue
    }
    if (q != "") {
      code = code c
      if (c == "\\") { code = code c2; blank = blank "  "; i++; continue }
      if (c == q) { q = ""; blank = blank c } else blank = blank " "
      continue
    }
    if (c == "/" && c2 == "/") break
    if (c == "/" && c2 == "*") { in_blk = 1; i++; code = code " "; blank = blank " "; continue }
    if (c == SQ || c == DQ || c == BT) q = c
    code = code c; blank = blank c
  }
  if (q == SQ || q == DQ) q = ""
}
# ---- sh: cut a trailing comment (# at an unquoted word start) and keep the quote state q across lines
function cut_comment(s,   i, n, c, prev) {
  n = length(s); prev = " "
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (q == SQ) { if (c == SQ) q = ""; prev = c; continue }
    if (c == "\\") { i++; prev = "x"; continue }
    if (q != "") { if (c == q) q = ""; prev = c; continue }
    if (c == SQ || c == DQ || c == BT) { q = c; prev = c; continue }
    if (c == "#" && (prev == " " || prev == "\t" || i == 1)) return substr(s, 1, i - 1)
    prev = c
  }
  if (q == BT) q = ""
  return s
}
# words; ; | & ( ) are separators (token ";"); tq[k]=1 when word k starts inside or with a single/double quote
function tokenize(s, q0,   i, n, c, cur, qs) {
  nt = 0; cur = ""; qs = (q0 == BT ? "" : q0); n = length(s)
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (c == " " || c == "\t") { if (cur != "") { tk[++nt] = cur; cur = "" } ; continue }
    if (c == ";" || c == "|" || c == "&" || c == "(" || c == ")" || (c == BT && qs != SQ)) {
      if (cur != "") { tk[++nt] = cur; cur = "" }
      tk[++nt] = ";"; tq[nt] = 0
      continue
    }
    if (cur == "") tq[nt + 1] = ((qs == SQ || qs == DQ) || c == SQ || c == DQ) ? 1 : 0
    if (c == "\\") { cur = cur c substr(s, i + 1, 1); i++; continue }
    if (qs == "") { if (c == SQ || c == DQ) qs = c }
    else if (c == qs) qs = ""
    cur = cur c
  }
  if (cur != "") tk[++nt] = cur
}
function is_recforce_flag(f,   rest) {
  if (f == "--recursive") return 1
  if (substr(f, 1, 1) != "-" || substr(f, 2, 1) == "-") return 0
  rest = substr(f, 2)
  if (rest !~ /^[A-Za-z]+$/) return 0
  return ((index(rest, "r") > 0 || index(rest, "R") > 0) && index(rest, "f") > 0)
}
# index of the command word of the command that holds token i (assignments X=1 skipped)
function cmd_start(i,   k, st) {
  k = i - 1
  while (k >= 1 && tk[k] != ";") k--
  st = k + 1
  while (st < i && norm(tk[st]) ~ /^[A-Za-z_][A-Za-z0-9_]*=/) st++
  return st
}
function after_git(i,   st, cw) {
  st = cmd_start(i)
  if (st >= i) return 0
  cw = basename_of(norm(tk[st]))
  return (cw == "git" || cw ~ /_git$/)
}
function cmd_position(i,   k) {
  k = i - 1
  while (k >= 1 && tk[k] != ";") { if (norm(tk[k]) !~ /^[A-Za-z_][A-Za-z0-9_]*=/) return 0; k-- }
  return 1
}
# a word in a quoted string that is not run (no -c, eval, trap, shell word before it) is text, not a command
function in_data(i,   k, w) {
  if (!tq[i]) return 0
  for (k = 1; k < i; k++) { w = norm(tk[k]); if (w == "-c" || w == "eval" || w == "trap" || w == "bash" || w == "sh" || w == "zsh" || w == "ssh") return 0 }
  return 1
}
# git options that take a separate argument
function git_opt_arg(w) { return (w == "-C" || w == "-c" || w == "--git-dir" || w == "--work-tree" || w == "--namespace") }
# the shell rules for one logical line of code
function analyze_sh(code, q0, ln, txt,   i, j, nm, w, k, n2, sub1, sub2, x) {
  tokenize(code, q0)
  for (i = 1; i <= nt; i++) {
    nm = basename_of(norm(tk[i]))
    if ((nm == "rm" || nm == "rmdir" || nm == "unlink") && !after_git(i)) emit("sh-rm", ln, txt)
    else if (nm == "find") {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) if (norm(tk[j]) == "-delete") { emit("sh-find-delete", ln, txt); break }
    } else if (substr(nm, 1, 1) == "$" && cmd_position(i)) {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) if (is_recforce_flag(norm(tk[j]))) { emit("sh-rm", ln, txt); break }
    }
    if ((nm == "git" || nm ~ /_git$/ || nm ~ /^git_/) && !in_data(i) && cmd_position(i)) {
      sub1 = ""; sub2 = ""
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) {
        w = norm(tk[j])
        if (nm == "git") {
          if (git_opt_arg(w)) { j++; continue }
          if (substr(w, 1, 1) == "-") continue
        }
        if (sub1 == "") sub1 = w
        else if (sub2 == "") sub2 = w
        if (nm == "git" && sub2 != "") break
        if (nm != "git") { if (w == "clean") { sub1 = "clean"; break } if (sub1 == "worktree" && w == "remove") { sub2 = "remove"; break } if (w == "worktree") sub1 = "worktree" }
      }
      if (sub1 == "clean") emit("git-clean", ln, txt)
      else if (sub1 == "worktree" && sub2 == "remove") emit("git-worktree-remove", ln, txt)
    }
  }
}
# the js and any-language rules for one line of code; child = a child-process call surrounds the line
function analyze_any(code, ln, txt, child, tstart,   n, ds, ctx) {
  ds = 0
  if (dopen) {
    dtext = dtext " " code
    if (index(code, "}") > 0) { dopen = 0; if (dtext ~ RE_DSTR && dtext ~ RE_DCTX) { emit("fs-remove-destructure", dstart, dtxt); rm_imported = 1 } }
  } else if (code ~ RE_DOPEN) { dopen = 1; dtext = code; dstart = ln; dtxt = txt }
  if (code ~ RE_DSTR && code ~ RE_DCTX) { emit("fs-remove-destructure", ln, txt); ds = 1; if (js) rm_imported = 1 }
  if (!ds) {
    n = cnt(code, RE_TOK); while (n-- > 0) emit("fs-remove-token", ln, txt)
    n = cnt(code, RE_CALL) + cnt(code, RE_CALLREF); while (n-- > 0) emit("fs-remove-call", ln, txt)
    if (js && rm_imported) { n = cnt(code, RE_BARE); while (n-- > 0) emit("fs-remove-call", ln, txt) }
  }
  if (child) {
    if (code ~ RE_CRM || code ~ RE_CRM2 || (tstart && code ~ RE_CRMT)) emit("child-rm", ln, txt)
    if (code ~ RE_CFD) emit("child-find-delete", ln, txt)
    if (code ~ RE_GCLEAN_STR) emit("git-clean", ln, txt)
    if (code ~ RE_WTR_STR) emit("git-worktree-remove", ln, txt)
  }
  ctx = (child || code ~ RE_GITWORD || code ~ RE_FLAGELEM)
  if (ctx && code ~ RE_GCLEAN_ELEM) emit("git-clean", ln, txt)
  if (code ~ RE_WTR_ELEM) emit("git-worktree-remove", ln, txt)
  else if (prev_wt && code ~ RE_REMOVE_FIRST) emit("git-worktree-remove", ln, txt)
  prev_wt = (code ~ RE_WT_END)
}
# one js physical line
function handle_js(raw, ln,   txt, callhere, delta, child, tstart) {
  txt = trim(raw)
  tstart = (q == BT)
  scan_js(raw)
  if (trim(code) == "") { prev_wt = 0; return }
  callhere = (blank ~ RE_CHILDCALL)
  child = 0
  if (!cactive && callhere) { cactive = 1; cdepth = 0; ncl = 0 }
  if (cactive) {
    child = 1
    delta = cnt(blank, "[(\\[]") - cnt(blank, "[)\\]]")
    cdepth += delta; ncl++
    if (cdepth <= 0 || ncl > 40) cactive = 0
  }
  analyze_any(code, ln, txt, child, tstart)
}
# one logical sh line
function handle_sh(raw, ln,   txt, code, q0, need) {
  txt = trim(raw)
  if (txt == "") return
  if (q == "" && txt ~ /^#/) return
  q0 = q; code = raw
  need = (q != "" || index(raw, SQ) > 0 || index(raw, DQ) > 0 || index(raw, BT) > 0 || index(raw, "#") > 0)
  if (need) code = cut_comment(raw)
  if (trim(code) == "") return
  analyze_any(code, ln, txt, 0, 0)
  analyze_sh(code, q0, ln, txt)
}
function flush_pending() { if (cont) { cont = 0; handle_sh(acc, acc_ln) } }
function start_file() {
  flush_pending()
  cur_file = FILENAME
  rel = FILENAME
  if (index(rel, repo "/") == 1) rel = substr(rel, length(repo) + 2)
  scanned[rel] = 1; order[++nord] = rel
  js = (rel ~ /[.](cjs|js|mjs)$/)
  skip = (rel == "_shared/lib/rm-guard.cjs" || rel == "_shared/bin/rm-guard.sh")
  q = ""; in_blk = 0; cont = 0; acc = ""; rm_imported = 0; cactive = 0; cdepth = 0; ncl = 0; dopen = 0; prev_wt = 0
}
function load_baseline(   line, f, n, p) {
  if (basefile == "") return
  while ((getline line < basefile) > 0) {
    nbl++; bll[nbl] = line
    sub(/\r$/, "", line)
    if (line ~ /^[ \t]*(#|$)/) continue
    n = split(line, f, "\t")
    if (n < 2) continue
    bl[f[2]] = f[1] + 0
  }
  close(basefile)
}
BEGIN {
  SQ = sprintf("%c", 39); DQ = "\""; BT = "`"; NCH = "\\" SQ DQ BT ",[]"
  QC = "[" SQ DQ BT "]"
  # the primitive names are split so that this file holds no raw deletion token (lint-tests.sh scans _test-fixtures)
  RE_TOK = "(rm" "Sync|rmdir" "Sync|unlink" "Sync|rim" "raf)"
  RE_CALL = "[.](rm|rmdir|unlink)[ \t]*[(]"
  RE_CALLREF = "(^|[^A-Za-z0-9_$])(fs|fsp|promises|fsPromises)[.](rm|rmdir|unlink)([^A-Za-z0-9_(]|$)"
  RE_BARE = "(^|[^A-Za-z0-9_$.])(rm|rmdir|unlink)[ \t]*[(]"
  RE_DSTR = "[{][^}]*[{, \t](rm|rmdir|unlink|rm" "Sync|rmdir" "Sync|unlink" "Sync|rim" "raf)[ \t,:}][^}]*[}]"
  RE_DCTX = "(require|from|fs|promises|rim" "raf)"
  RE_DOPEN = "(const|let|var|import)[ \t]*[{][ \t]*$"
  RE_CHILDCALL = "(^|[^A-Za-z0-9_$])(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)[ \t]*[(]|[A-Za-z0-9_$]*[Gg]it[A-Za-z0-9_$]*[ \t]*[(]"
  RE_CRM = QC "[ \t]*(sudo[ \t]+|command[ \t]+)?(/[A-Za-z0-9_./-]*/)?(rm|rmdir|unlink)([ \t]|" QC "|$)"
  RE_CRM2 = "[;&|][ \t]*(sudo[ \t]+)?(rm|rmdir|unlink)([ \t]|$)"
  RE_CRMT = "^[ \t]*(sudo[ \t]+)?(rm|rmdir|unlink)([ \t]|$)"
  RE_CFD = "(^|[^A-Za-z0-9_-])-del" "ete([^A-Za-z0-9_-]|$)"
  RE_GCLEAN_STR = "git[ \t]+(-C[ \t]+[^ \t]+[ \t]+)?clean([ \t]|" QC "|$)"
  RE_GCLEAN_ELEM = "(^|[\\[, \t(])" QC "clean" QC "([,\\] \t)]|$)"
  RE_GITWORD = "[Gg]it"
  RE_FLAGELEM = QC "-[fdxX][A-Za-z]*" QC
  RE_WTR_STR = "worktree[ \t]+remove"
  RE_WTR_ELEM = QC "worktree" QC "[ \t]*,[ \t]*" QC "remove" QC
  RE_WT_END = QC "worktree" QC "[ \t]*,?[ \t]*$"
  RE_REMOVE_FIRST = "^[ \t]*" QC "remove" QC
  nord = 0; nbl = 0; cur_file = ""; q = ""; cont = 0; in_blk = 0
  load_baseline()
}
FNR == 1 { start_file() }
{
  if (skip) next
  line = $0
  sub(/\r$/, "", line)
  if (js) { handle_js(line, FNR); next }
  if (cont) { line = acc " " trim(line); lnum = acc_ln } else lnum = FNR
  if (substr(line, length(line), 1) == "\\" && !(!cont && q == "" && trim(line) ~ /^#/)) {
    acc = substr(line, 1, length(line) - 1); acc_ln = lnum; cont = 1; next
  }
  cont = 0
  handle_sh(line, lnum)
}
END {
  flush_pending()
  total = 0; excepted = 0; newc = 0; stale = 0
  for (r = 1; r <= nord; r++) {
    p = order[r]
    F = nf[p] + 0; B = (p in bl) ? bl[p] : 0
    total += F
    if (F > B) {
      newc += F - B; excepted += B
      if (mode != "write") for (k = 1; k <= F; k++) print p ":" fl[p, k]
    } else {
      excepted += F
      if (verbose) for (k = 1; k <= F; k++) print "EXCEPTED " p ":" fl[p, k]
      if (F < B) { stale += B - F; print "STALE-BASELINE " p " listed=" B " found=" F }
    }
  }
  if (full) for (p in bl) if (!(p in scanned) && bl[p] > 0) { stale += bl[p]; print "STALE-BASELINE " p " listed=" bl[p] " found=0 (file not scanned)" }
  if (mode == "shrink" && newc == 0) {
    removed = 0
    for (n = 1; n <= nbl; n++) {
      line = bll[n]; t = line; sub(/\r$/, "", t)
      if (t ~ /^[ \t]*(#|$)/) { print line > outfile; continue }
      split(t, f, "\t"); p = f[2]
      if (!full && !(p in scanned)) { print line > outfile; continue }
      F = nf[p] + 0
      if (F < f[1] + 0) removed += (f[1] + 0) - F
      if (F > 0) print (F < f[1] + 0 ? F : f[1] + 0) "\t" p > outfile
    }
    close(outfile)
    print "LINT-SHRINK removed=" removed
    stale = 0
  }
  if (mode == "write") {
    print "# lint-prod-rm-baseline.txt: accepted raw deletions in shipped code, `<count><TAB><path>` per file (spec 046)." > outfile
    print "# The counts may only fall (lint-prod-rm.sh --shrink-baseline after each migration wave). Empty at feature close." > outfile
    ng = split("state xprov intent vault-tooling shell", gl, " ")
    nw = 0
    for (g = 1; g <= ng; g++) {
      m = 0
      for (r = 1; r <= nord; r++) if (nf[order[r]] > 0 && group_of(order[r]) == gl[g]) tmpl[++m] = order[r]
      if (m == 0) continue
      for (a = 2; a <= m; a++) { v = tmpl[a]; b = a - 1; while (b >= 1 && tmpl[b] > v) { tmpl[b + 1] = tmpl[b]; b-- } tmpl[b + 1] = v }
      print "" > outfile
      print "# group: " gl[g] > outfile
      for (a = 1; a <= m; a++) { print nf[tmpl[a]] "\t" tmpl[a] > outfile; nw += nf[tmpl[a]] }
    }
    close(outfile)
    print "LINT-WRITE sum=" nw
    newc = 0; stale = 0
  }
  print "PROD-RM-LINT files=" nfiles " findings=" total " excepted=" excepted " new=" newc " stale=" stale " baseline_sum=" bsum " baseline_max=" bmax
  exit ((newc > 0 || stale > 0) ? 1 : 0)
}' ${FILES[@]+"${FILES[@]}"}
RC=$?

if [ "$MODE" != check ]; then
  if [ -f "$OUT" ]; then mv "$OUT" "$BASELINE"; fi
  [ "$MODE" = write ] && RC=0
fi
exit "$RC"

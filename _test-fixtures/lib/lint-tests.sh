#!/usr/bin/env bash
# lint-tests.sh: static gate for the fixture suites (spec 039-specforge-test-guard, FR-009 to FR-013).
# Fails when a test file creates or deletes scratch dirs without going through lib/tmp.sh / lib/safe-tmp.cjs.
#
#   bash _test-fixtures/lib/lint-tests.sh [--paths PATH...] [--no-baseline | --baseline FILE]
#                                         [--shrink-baseline | --write-baseline] [--root DIR] [--verbose]
#
# Rules (rule id, what it flags):
#   rm-rf-var        recursive `rm` (any flag order and position, -rf -fr -r -f -R --recursive) whose target holds a
#                    variable, is `{}` (find -exec) or missing (xargs): use a1_fx_rm_tree. Also an unreadable command
#                    word (`$R -rf x`, `r""m -rf x`) followed by a recursive-force flag (fail closed).
#   rm-rf-literal    recursive `rm` of a literal target (test payload text): allowed only with an inline marker
#                    `# a1-fx-lint: allow <reason>` in the COMMENT part of the same line, only in .sh files, and
#                    never for a target with `~`, a glob, `..`, or (outside a quoted payload) a leading `/`. A rm
#                    in a quoted string is payload data; after `-c`, eval or trap it counts as a command.
#   real-path-target a deletion (rm -r.., a1_fx_rm_tree, rmTree) whose target starts with the real home, $HOME, ~, a repo,
#                    worktree or vault variable (owner rule 2026-12-08: no real path is ever a deletion target, not even
#                    with a broken guard); allowed only in a file that works with the getent shim (mentions FAKE_PW_HOME);
#                    $HOME alone is also fine in a file that assigns HOME= itself (a fake home of its own)
#   find-delete      `find ... -delete`
#   rmtree           rmtree( (python shutil.rmtree and friends)
#   rmsync           rmSync / fs.rm( / fsp.rm( / promises.rm( / any `.rm(` call, a bare rm( call and a destructured
#                    rm from fs in .js/.cjs/.mjs, rmdirSync and .rmdir( (use safe-tmp.cjs rmTree)
#   mktemp-d         `mktemp` with -d, -td, --directory ... (use mk_workdir)
#   entry-no-guard   a run*.sh under _test-fixtures/ without a command-start line `. .../lib/tmp.sh` or `source ...`
# Matching works on logical lines (a trailing backslash joins the next line). A quote that stays open at the end of a
# line is carried to the next line, and while a quote is open no comment is cut (fail closed). A trailing comment is cut
# at an unquoted `#` (sh) or `//` (js); backtick counts as a quote.
# Scope: _test-fixtures/** (.sh .bash .cjs .js .mjs) plus the nine named bin scripts. Never scanned: the frozen old
# guard and the self-test case data (by name). The two guard implementations, anchored at the repo root
# (_test-fixtures/lib/tmp.sh and _test-fixtures/lib/safe-tmp.cjs), are exempt from the deletion rules. A `rm` after
# git or a *_git wrapper as the COMMAND word is not a file deletion. The matcher below is the only matcher: it also
# produces the class count printed on the LINT-RAN line. Threat model: mistakes, not an attacker who edits the lint.
#
# Baseline: lint-baseline.txt holds one `file:rule:line text` entry per accepted finding (matched by text, so line moves do
# not matter). A finding without an entry fails; an entry that matches nothing fails (the list can only shrink).
# --shrink-baseline drops stale entries and refuses to add any; --write-baseline writes the first list (empty file only).
# --paths limits the scan and the stale check to the given files/dirs and still prints the count. --root DIR makes DIR the
# repo root (self-test). NEVER put --baseline, --write-baseline or --shrink-baseline into a CI or verify call: the gate
# call is plain `bash _test-fixtures/lib/lint-tests.sh`.
# Exit: 0 clean, 1 findings or stale entries, 2 usage error. Bash 3.2 and BSD awk compatible. Must run from a snapshot
# without .git (find, not git ls-files).
set -u
LC_ALL=C
export LC_ALL

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
REPO_OWN="$REPO"   # the checkout this script lives in: the default allowlist names helpers there
BASELINE="$HERE/lint-baseline.txt"
# Allowlist (spec 039 owner decision 2026-12-08): tooling under bin/ whose OWN guard is proven by
# lib/allowlist-guard-test.sh (refuses /, HOME, the real home, an empty path). File format, TAB separated, one entry per line:
#   path <TAB> rule <TAB> text <TAB> own guard <TAB> reason <TAB> helpers <TAB> hash   (path and text as in lint-baseline.txt)
# path must lie under bin/. helpers = comma separated file:function of the guard that makes the entry safe (file relative to the
# repo root); hash = sha256 (shasum/sha256sum, else cksum) of the TEXT of those functions, concatenated in order (awk range from
# `name() {` to the closing `}` at the start of a line, or the same line for a one-liner). A change to any helper text makes the
# entry invalid and the lint red until the guard evidence has been re-reviewed: print the new hash with
#   lint-tests.sh --helper-hash file:fn[,file:fn...]
# The number of entries is FIXED here: the allowlist cannot grow (or shrink) without a change to this line, which needs review.
# --allowlist is accepted only together with --root (the self-test); the gate call is plain, like for --baseline.
ALLOWLIST="$HERE/lint-allowlist.txt"
ALLOWLIST_COUNT=8
# The baseline can only shrink: more than BASELINE_MAX entries is red, and the maximum is a fixed number here (lower it, with review,
# when --shrink-baseline has removed entries; raising it needs review too). Spec 045 Wave 4 migrated the last suites (a1-xprov): the baseline is empty and every finding is red.
BASELINE_MAX=0
AL_OVERRIDE=0
BM_OVERRIDE=0
ROOT_GIVEN=0
HELPER_HASH=""
USE_BASELINE=1
MODE=check
VERBOSE=0
PATHS=()
BIN_FILES="affected-trace.sh ci-install-gitleaks.sh check-assert-deletions.sh install.sh install-specforge-alias.sh verify-install-sync.sh run-suites.sh run-suites-proc.sh run-suites-report.sh"

usage() { echo "usage: lint-tests.sh [--paths PATH...] [--no-baseline | --baseline FILE] [--shrink-baseline | --write-baseline] [--allowlist FILE --root DIR] [--baseline-max N --root DIR] [--root DIR] [--helper-hash file:fn[,file:fn...]] [--verbose]" >&2; exit 2; }

# fn_text <file> <name>: the text of a shell function as it stands in the file
fn_text() { awk -v name="$2" 'p == 0 && $0 ~ ("^" name "\\(\\) \\{") { p = 1; first = 1 } p { print } p && (/^}/ || (first && /}[ \t]*$/)) { exit } { first = 0 }' "$1"; }
# hash_stdin: sha256 of stdin (shasum or sha256sum), else cksum
hash_stdin() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 | cut -d' ' -f1
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1
  else cksum | awk '{ print $1 "-" $2 }'; fi
}
# helpers_hash <repo-root> <file:fn,file:fn...>: hash of the concatenated function texts; fails when one is missing
helpers_hash() {
  local root="$1" spec="$2" one text all=""
  local IFS=','
  for one in $spec; do
    [ -f "$root/${one%%:*}" ] || return 1
    text="$(fn_text "$root/${one%%:*}" "${one#*:}")"
    [ -n "$text" ] || return 1
    all="$all$text"$'\n'
  done
  printf '%s' "$all" | hash_stdin
}

while [ $# -gt 0 ]; do
  case "$1" in
    --paths) shift; while [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; do PATHS+=("$1"); shift; done; [ ${#PATHS[@]} -gt 0 ] || usage ;;
    --no-baseline) USE_BASELINE=0; shift ;;
    --baseline) [ $# -ge 2 ] || usage; BASELINE="$2"; shift 2 ;;
    --shrink-baseline) MODE=shrink; shift ;;
    --write-baseline) MODE=write; shift ;;
    --root) [ $# -ge 2 ] || usage; REPO="$(cd "$2" && pwd -P)" || usage; ROOT_GIVEN=1; shift 2 ;;
    --allowlist) [ $# -ge 2 ] || usage; ALLOWLIST="$2"; AL_OVERRIDE=1; shift 2 ;;
    --helper-hash) [ $# -ge 2 ] || usage; HELPER_HASH="$2"; shift 2 ;;
    --baseline-max) [ $# -ge 2 ] || usage; BASELINE_MAX="$2"; BM_OVERRIDE=1; shift 2 ;;
    --verbose) VERBOSE=1; shift ;;
    *) usage ;;
  esac
done
if [ -n "$HELPER_HASH" ]; then helpers_hash "$REPO" "$HELPER_HASH" || { echo "lint-tests: a helper function was not found: $HELPER_HASH" >&2; exit 2; }; echo; exit 0; fi
[ "$BM_OVERRIDE" -eq 1 ] && [ "$ROOT_GIVEN" -ne 1 ] && { echo "lint-tests: --baseline-max is only accepted together with --root (self-test); the gate call is plain" >&2; exit 2; }
[ "$AL_OVERRIDE" -eq 1 ] && [ "$ROOT_GIVEN" -ne 1 ] && { echo "lint-tests: --allowlist is only accepted together with --root (self-test); the gate call is plain" >&2; exit 2; }
if [ "$USE_BASELINE" -eq 1 ] && [ "$MODE" != write ] && [ -f "$BASELINE" ]; then
  BL_N="$(grep -cvE '^[[:space:]]*(#|$)' "$BASELINE")"
  if [ "$BL_N" -gt "$BASELINE_MAX" ]; then
    echo "LINT-BASELINE-COUNT $BASELINE has $BL_N entries; the fixed maximum in lint-tests.sh (BASELINE_MAX) is $BASELINE_MAX: the baseline can only shrink (change the maximum only with review)" >&2
    exit 1
  fi
fi
[ "$USE_BASELINE" -eq 0 ] && [ "$MODE" != check ] && { echo "lint-tests: --no-baseline cannot be combined with $MODE" >&2; exit 2; }

AL_N=0
if [ -f "$ALLOWLIST" ]; then
  while IFS= read -r al_line || [ -n "$al_line" ]; do
    case "$al_line" in ''|'#'*) continue ;; esac
    AL_N=$((AL_N + 1))
    al_fields="$(printf '%s' "$al_line" | awk -F'\t' '{ n = 0; for (i = 1; i <= NF; i++) if ($i != "") n++; print NF " " n }')"
    if [ "$al_fields" != "7 7" ]; then echo "LINT-ALLOWLIST-FORMAT entry $AL_N needs 7 non-empty TAB fields (path, rule, text, own guard, reason, helpers, hash)" >&2; exit 1; fi
    al_path="$(printf '%s' "$al_line" | cut -f1)"; al_helpers="$(printf '%s' "$al_line" | cut -f6)"; al_hash="$(printf '%s' "$al_line" | cut -f7)"
    case "$al_path" in bin/*) ;; *) echo "LINT-ALLOWLIST-FORMAT entry $AL_N: the path must lie under bin/ ($al_path)" >&2; exit 1 ;; esac
    if [ "$AL_OVERRIDE" -eq 1 ]; then al_root="$REPO"; else al_root="$REPO_OWN"; fi
    al_now="$(helpers_hash "$al_root" "$al_helpers")" || { echo "LINT-ALLOWLIST-HASH entry $AL_N: a helper named in the entry is missing ($al_helpers)" >&2; exit 1; }
    if [ "$al_now" != "$al_hash" ]; then
      echo "LINT-ALLOWLIST-HASH entry $AL_N: the text of the guard helper changed ($al_helpers): recorded $al_hash, now $al_now; re-review the guard evidence, then update the entry" >&2
      exit 1
    fi
  done < "$ALLOWLIST"
fi
if [ "$AL_N" -ne "$ALLOWLIST_COUNT" ]; then
  echo "LINT-ALLOWLIST-COUNT $ALLOWLIST has $AL_N entries; the fixed counter in lint-tests.sh says $ALLOWLIST_COUNT (change only with review)" >&2
  exit 1
fi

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
awk -v repo="$REPO" -v alfile="$ALLOWLIST" -v basefile="$BASEFILE" -v full="$FULL" -v mode="$MODE" -v outfile="$OUT" \
    -v verbose="$VERBOSE" -v nfiles="$NFILES" '
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
# remove quote, escape, comma, bracket and backtick characters everywhere, so a split command word is rejoined
function norm(t,   r, n, i, c) {
  r = ""; n = length(t)
  for (i = 1; i <= n; i++) { c = substr(t, i, 1); if (index(NCH, c) == 0) r = r c }
  return r
}
# cut a trailing comment ("#" in sh, "//" in js, outside quotes, at a word start) and keep the quote state q across lines
function cut_comment(s, js,   i, n, c, prev) {
  cmt = ""
  n = length(s); prev = " "
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (q == SQ && !js) { if (c == SQ) q = ""; prev = c; continue }
    if (c == "\\") { i++; prev = "x"; continue }
    if (q != "") { if (c == q) q = ""; prev = c; continue }
    if (c == SQ || c == DQ || c == BT) { q = c; prev = c; continue }
    if (!js && c == "#" && (prev == " " || prev == "\t" || i == 1)) { cmt = substr(s, i + 1); return substr(s, 1, i - 1) }
    if (js && c == "/" && substr(s, i + 1, 1) == "/" && (prev == " " || prev == "\t" || i == 1)) { cmt = substr(s, i + 2); return substr(s, 1, i - 1) }
    prev = c
  }
  if (js) { if (q == SQ || q == DQ) q = "" } else { if (q == BT) q = "" }
  return s
}
# words; ; | & ( ) are separators (token ";"); tq[k]=1 when word k starts inside or with a single/double quote
function tokenize(s, q0,   i, n, c, cur, qs, first) {
  nt = 0; cur = ""; qs = (q0 == BT ? "" : q0); n = length(s); first = 0
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (c == " " || c == "\t") { if (cur != "") { tk[++nt] = cur; cur = "" } ; continue }
    if (c == ";" || c == "|" || c == "&" || c == "(" || c == ")" || (c == BT && qs != SQ)) {
      if (cur != "") { tk[++nt] = cur; cur = "" }
      tk[++nt] = ";"; tq[nt] = 0; tqs[nt] = ""
      continue
    }
    if (cur == "") { tq[nt + 1] = ((qs == SQ || qs == DQ) || c == SQ || c == DQ) ? 1 : 0; tqs[nt + 1] = (qs != "" ? qs : ((c == SQ || c == DQ) ? c : "")) }
    if (c == "\\") { cur = cur c substr(s, i + 1, 1); i++; continue }
    if (qs == "") { if (c == SQ || c == DQ) qs = c }
    else if (c == qs) qs = ""
    cur = cur c
  }
  if (cur != "") tk[++nt] = cur
}
# the line with the CONTENT of every string literal (single, double or backtick quote; q0 carried in) replaced by spaces; the quotes stay
function blank_strings(s, q0,   i, n, c, qq, r, depth) {
  r = ""; qq = q0; n = length(s); depth = 0
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (depth > 0) {   # inside a template interpolation ${ ... }: code, copied as it is
      r = r c
      if (c == "{") depth++
      else if (c == "}") { depth--; if (depth == 0) qq = BT }
      continue
    }
    if (c == "\\") { r = r (qq != "" ? "  " : c substr(s, i + 1, 1)); i++; continue }
    if (qq != "") {
      if (qq == BT && c == "$" && substr(s, i + 1, 1) == "{") { r = r "${"; i++; depth = 1; qq = ""; continue }
      if (c == qq) { qq = ""; r = r c } else r = r " "
      continue
    }
    if (c == SQ || c == DQ || c == BT) { qq = c; r = r c; continue }
    r = r c
  }
  return r
}
# a call in js code (name( or ]( or )( ), keywords excluded: the marker is for data (assignment, array or object literal), not for calls
function js_has_call(s,   t) {
  t = s
  gsub(/(^|[^A-Za-z0-9_$.])(if|for|while|switch|catch|function|return|typeof|await)[ \t]*[(]/, " (", t)
  return (t ~ /[]A-Za-z0-9_$)][ \t]*[(]/)
}
function basename_of(t,   n, parts) { if (index(t, "/") > 0) { n = split(t, parts, "/"); return parts[n] } return t }
function is_rec_flag(f,   rest) {
  if (f == "--recursive") return 1
  if (substr(f, 1, 1) != "-" || substr(f, 2, 1) == "-") return 0
  rest = substr(f, 2)
  if (rest !~ /^[A-Za-z]+$/) return 0
  return (index(rest, "r") > 0 || index(rest, "R") > 0)
}
function is_recforce_flag(f,   rest) {
  if (f == "--recursive") return 1
  if (substr(f, 1, 1) != "-" || substr(f, 2, 1) == "-") return 0
  rest = substr(f, 2)
  if (rest !~ /^[A-Za-z]+$/) return 0
  return ((index(rest, "r") > 0 || index(rest, "R") > 0) && index(rest, "f") > 0)
}
# the command word of the command that holds token i is git or a *_git wrapper (git -C d rm -r, mg_git d rm -r)
function after_git(i,   k, st, cw) {
  k = i - 1
  while (k >= 1 && tk[k] != ";") k--
  st = k + 1
  while (st < i && norm(tk[st]) ~ /^[A-Za-z_][A-Za-z0-9_]*=/) st++
  if (st >= i) return 0
  cw = basename_of(norm(tk[st]))
  return (cw == "git" || cw ~ /_git$/)
}
# only assignments (X=1) stand between the last separator and token i
function cmd_position(i,   k) {
  k = i - 1
  while (k >= 1 && tk[k] != ";") { if (norm(tk[k]) !~ /^[A-Za-z_][A-Za-z0-9_]*=/) return 0; k-- }
  return 1
}
# rm text inside a quoted string that is not run (no -c, eval, trap, shell word before it) is payload data
function in_data(i,   k, w) {
  if (!tq[i]) return 0
  for (k = 1; k < i; k++) { w = norm(tk[k]); if (w == "-c" || w == "eval" || w == "trap" || w == "bash" || w == "sh" || w == "zsh" || w == "ssh") return 0 }
  return 1
}
# the file assigns HOME= / A1_VAULT_ROOT= itself (a fake of its own) and/or mentions the getent shim
function scan_assign(fn,   pl, cl) {
  while ((getline pl < fn) > 0) {
    cl = pl; sub(/^[ \t]+/, "", cl)
    if (cl ~ /^#/ || cl ~ /^\/\//) continue     # a comment is no evidence
    sub(/[ \t]#.*$/, "", cl)
    if (index(cl, "FAKE_PW_HOME") > 0 && fn == FILENAME) shim_file = 1
    # the assignment stands alone at the start of the line (not a command prefix such as HOME=x git status)
    if (pl ~ /^[ \t]*(export[ \t]+)?HOME=("[^"]*"|'"'"'[^'"'"']*'"'"'|[^ \t;&|"'"'"']*)[ \t]*(;|#|$)/) home_set = 1
    if (pl ~ /^[ \t]*(export[ \t]+)?A1_VAULT_ROOT=("[^"]*"|'"'"'[^'"'"']*'"'"'|[^ \t;&|"'"'"']*)[ \t]*(;|#|$)/) vault_set = 1
  }
  close(fn)
}
# a target word that is a real path: ~, $HOME, ${HOME}, the real-home / repo / worktree / vault variables (also with a suffix)
function real_path_word(w,   t) {
  t = norm(w)
  if (t ~ /^~/) return 1
  gsub(/[{}]/, "", t)
  if (home_set && t ~ /^\$HOME(\/|$)/) return 0
  if (vault_set && t ~ /^\$A1_VAULT_ROOT(\/|$)/) return 0
  return (t ~ /^\$(HOME|REAL_HOME[A-Za-z0-9_]*|REPO|REPO_ROOT|WORKTREE|WORKTREE_PATH|A1_VAULT_ROOT|VAULT|VAULT_ROOT)(\/|$)/)
}
function emit(rule, ln, text,   key) {
  if (probe) { probe_n++; return }
  key = rel SUBSEP rule SUBSEP text
  if ((key in al) && alu[key] < al[key]) { alu[key]++; alused++; if (verbose) print "ALLOWED " rel ":" ln " " rule " " text; return }
  cls++
  if (mode == "write") { wlist[++nw] = rel ":" rule ":" text; return }
  if ((key in bl) && used[key] < bl[key]) { used[key]++; exc++; if (verbose) print "EXCEPTED " rel ":" ln " " rule " " text; return }
  nw_new++
  print "FINDING " rel ":" ln " " rule " " text
}
function flush_pending() {
  if (cont) { cont = 0; handle(acc, acc_ln) }
}
function finish_file() {
  if (cur_file == "") return
  flush_pending()
  if (is_entry && !guard_seen) emit("entry-no-guard", 1, "(no line sources lib/tmp.sh)")
}
function start_file(   n, parts, base, d1, d2) {
  finish_file()
  cur_file = FILENAME
  rel = FILENAME
  if (index(rel, repo "/") == 1) rel = substr(rel, length(repo) + 2)
  scanned[rel] = 1
  js = (rel ~ /\.(cjs|js|mjs)$/)
  exempt = (rel == "_test-fixtures/lib/tmp.sh" || rel == "_test-fixtures/lib/safe-tmp.cjs")
  n = split(rel, parts, "/"); base = parts[n]
  is_entry = (base ~ /^run.*\.sh$/ && index(rel, "_test-fixtures/") == 1)
  shim_file = 0
  home_set = 0; vault_set = 0
  scan_assign(FILENAME)
  d1 = FILENAME; sub(/\/[^\/]*$/, "", d1)          # the entry suite of a parts/ or cases/ file sets the fake HOME / vault for it
  d2 = d1; sub(/\/[^\/]*$/, "", d2)
  if (d2 != d1 && d2 != "") scan_assign(d2 "/run-tests.sh")
  scan_assign(d1 "/run-tests.sh")
  guard_seen = 0; q = ""; datablk = ""; data_pending = ""; cont = 0; acc = ""; rm_imported = 0
}
function load_allowlist(   line, n, f) {
  if (alfile == "") return
  while ((getline line < alfile) > 0) {
    sub(/\r$/, "", line)
    if (line ~ /^[ \t]*(#|$)/) continue
    n = split(line, f, "\t")
    if (n < 3) continue
    al[f[1] SUBSEP f[2] SUBSEP f[3]]++; nal++
  }
  close(alfile)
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
# one logical line
function handle(raw, ln,   txt, code, q0, need, allow_reason, p, tr, nc, keep, bl_code) {
  txt = trim(raw)
  if (txt == "") return
  if (q == "") {
    if (txt ~ /^#/) {
      # standalone data-block marker: applies to the quoted string the NEXT statement opens (mktemp-d text only)
      p = index(txt, "a1-fx-lint: allow-data ")
      if (p > 0 && !js && trim(substr(txt, p + 23)) != "") data_pending = trim(substr(txt, p + 23))
      return
    }
    if (js && txt ~ /^\/\//) {
      # data-block marker for js: applies to the NEXT statement; allows a finding only when it vanishes with the string contents blanked
      p = index(txt, "a1-fx-lint: allow-data ")
      if (p > 0 && trim(substr(txt, p + 23)) != "") data_pending = trim(substr(txt, p + 23))
      return
    }
    if (js && (txt ~ /^\*/ || txt ~ /^\/\*/)) return
  }
  if (q == "") { datablk = data_pending; data_pending = "" }
  q0 = q; cmt = ""; code = raw
  need = (q != "" || index(raw, SQ) > 0 || index(raw, DQ) > 0 || index(raw, BT) > 0 || index(raw, js ? "//" : "#") > 0)
  if (need) code = cut_comment(raw, js)
  allow_reason = ""
  p = index(cmt, "a1-fx-lint: allow ")
  if (p > 0) allow_reason = trim(substr(cmt, p + length("a1-fx-lint: allow ")))
  tr = code; sub(/^[ \t]+/, "", tr)
  if (is_entry && tr ~ RE_SRC) guard_seen = 1
  if (exempt) return
  nc = norm(code)
  if (index(nc, "rm") == 0 && index(nc, "mktemp") == 0 && index(nc, "tmp.sh") == 0 && index(nc, "find") == 0 && index(nc, "-r") == 0 && index(nc, "-R") == 0 && index(nc, "--recursive") == 0) return
  if (js && datablk != "") {
    probe = 1; probe_n = 0; analyze(code, q0, ln, txt, allow_reason)
    if (probe_n > 0) {
      keep = rm_imported; probe_n = 0; bl_code = blank_strings(code, q0); analyze(bl_code, q0, ln, txt, allow_reason); rm_imported = keep
      probe = 0
      # a string handed to a process or an evaluator is code in disguise: never data
      if (probe_n == 0 && bl_code !~ /(exec|spawn|fork|eval|system|popen|Function)/ && !js_has_call(bl_code)) { nallow++; print "LINT-ALLOW " rel ":" ln " " datablk; return }
    }
    probe = 0
  }
  analyze(code, q0, ln, txt, allow_reason)
}
# the detection for one logical line (code without its trailing comment); in probe mode it only counts findings (probe_n)
function analyze(code, q0, ln, txt, allow_reason,   i, j, nm, f, dyn, ntg, rec, dd, lit_bad, lead, ok, hit, lead_bad, rp_hit) {
  tokenize(code, q0)
  for (i = 1; i <= nt; i++) {
    nm = basename_of(norm(tk[i]))
    if (nm == "rm" && !after_git(i)) {
      dd = 0; rec = 0; ntg = 0; dyn = 0; lit_bad = 0; lead = 0; lead_bad = 0; rp_hit = 0
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) {
        f = norm(tk[j])
        if (!dd && f == "--") { dd = 1; continue }
        if (!dd && length(f) > 1 && substr(f, 1, 1) == "-") { if (is_rec_flag(f)) rec = 1; continue }
        if (tk[j] == "+" || tk[j] == "\\" || tk[j] == "\\;") continue
        ntg++
        if (real_path_word(tk[j])) rp_hit = 1
        if (index(tk[j], "$") > 0 || index(tk[j], "{}") > 0) dyn = 1
        if (f ~ /^~/ || index(f, "*") > 0 || index(f, "?") > 0 || index(f, "..") > 0) lit_bad = 1
        if (substr(f, 1, 1) == "/") { lead = 1; if (f !~ /^\/tmp\/[A-Za-z0-9._-]+$/ || f ~ /^\/tmp\/\.+$/) lead_bad = 1 }
      }
      if (rec && rp_hit && !shim_file) emit("real-path-target", ln, txt)   # all flags are known here: a flag after the target counts too
      if (rec) {
        if (ntg == 0) dyn = 1
        if (dyn) emit("rm-rf-var", ln, txt)
        else {
          ok = (allow_reason != "" && !js && !lit_bad)
          if (ok && lead && lead_bad && !in_data(i)) ok = 0
          if (ok) { nallow++; print "LINT-ALLOW " rel ":" ln " " allow_reason }
          else emit("rm-rf-literal", ln, txt)
        }
      }
    } else if ((nm == "a1_fx_rm_tree" || nm ~ /_rm_below$/) && !shim_file) {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) if (real_path_word(tk[j])) { emit("real-path-target", ln, txt); break }
    } else if (nm == "mktemp") {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) {
        f = norm(tk[j])
        if (f == "--directory" || (substr(f, 1, 1) == "-" && substr(f, 2, 1) != "-" && f ~ /^-[A-Za-z]+$/ && index(f, "d") > 0)) {
          if (datablk != "" && !js && tq[i] && tqs[i] == SQ && in_data(i)) { nallow++; print "LINT-ALLOW " rel ":" ln " " datablk } else emit("mktemp-d", ln, txt)
          break
        }
      }
    } else if (nm == "find") {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) if (norm(tk[j]) == "-delete") { emit("find-delete", ln, txt); break }
    } else if (substr(nm, 1, 1) == "$" && cmd_position(i)) {
      for (j = i + 1; j <= nt && tk[j] != ";"; j++) if (is_recforce_flag(norm(tk[j]))) { emit("rm-rf-var", ln, txt); break }
    }
  }
  hit = (code ~ RE_RMS1 || code ~ RE_RMS2 || code ~ RE_RMDOT || code ~ RE_RMDIR)
  if (js && code ~ RE_DESTR && index(code, "fs") > 0 && (index(code, "require") > 0 || index(code, "from") > 0)) { rm_imported = 1; hit = 1 }
  if (!hit && js && rm_imported && code ~ RE_RMBARE) hit = 1
  if (hit) emit("rmsync", ln, txt)
  if (code ~ RE_RMTREE) emit("rm" "tree", ln, txt)
  if (js && !shim_file && code ~ /rmTree[ \t]*\([ \t]*(os[.]homedir[(][)]|process[.]env[.]HOME|process[.]env[.]A1_VAULT_ROOT|REPO_ROOT|WORKTREE)/) emit("real-path-target", ln, txt)
}
BEGIN {
  SQ = sprintf("%c", 39); DQ = "\""; BT = "`"; NCH = "\\" SQ DQ BT ",[]"
  RE_RMS1 = "(^|[^A-Za-z0-9_])" "rm" "Sync" "([^A-Za-z0-9_]|$)"
  RE_RMS2 = "(^|[^A-Za-z0-9_])(fs|fsp|promises)[.]" "rm" "[ \t]*[(]"
  RE_RMDOT = "[.]" "rm" "[ \t]*[(]"
  RE_RMBARE = "(^|[^A-Za-z0-9_.])" "rm" "[ \t]*[(]"
  RE_RMDIR = "(" "rmdir" "Sync|[.]" "rmdir" "[ \t]*[(])"
  RE_DESTR = "[{]([^}]*[^A-Za-z0-9_])?" "rm" "(Sync)?([^A-Za-z0-9_][^}]*)?[}]"
  RE_RMTREE = "(^|[^A-Za-z0-9_])" "rm" "tree" "([^A-Za-z0-9_]|$)"
  RE_SRC = "^(source|[.])[ \t]+[\"" SQ "]?(.*[^A-Za-z0-9_])?(lib/|lib[\"" SQ "][ \t]*&&[ \t]*pwd[)][\"" SQ "]?/)tmp[.]sh"
  cls = 0; exc = 0; nw_new = 0; nallow = 0; nw = 0; nbl = 0; nentries = 0; nal = 0; alused = 0; cur_file = ""; q = ""; cont = 0; probe = 0; probe_n = 0
  load_allowlist()
  load_baseline()
}
FNR == 1 { start_file() }
{
  line = $0
  sub(/\r$/, "", line)
  if (cont) { line = acc " " trim(line); lnum = acc_ln } else lnum = FNR
  if (!js && substr(line, length(line), 1) == "\\" && !(!cont && q == "" && trim(line) ~ /^#/)) {
    acc = substr(line, 1, length(line) - 1); acc_ln = lnum; cont = 1; next
  }
  cont = 0
  handle(line, lnum)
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
  stale_al = 0
  for (k in al) {
    split(k, kp, SUBSEP)
    if (!full && !(kp[1] in scanned)) continue
    if (alu[k] < al[k]) { stale_al++; print "STALE-ALLOWLIST " kp[1] " " kp[2] " " kp[3] }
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
  print "LINT-RAN files=" nfiles " rules=8 class_count=" cls
  print "LINT-DETAIL excepted=" exc " new=" nw_new " stale=" stale " allow_markers=" nallow " baseline_entries=" nentries " allowlist_entries=" nal " allowlist_used=" alused
  exit ((nw_new > 0 || stale > 0 || stale_al > 0) ? 1 : 0)
}' ${FILES[@]+"${FILES[@]}"}
RC=$?

if [ "$MODE" != check ]; then
  if [ -f "$OUT" ]; then mv "$OUT" "$BASELINE"; fi
  [ "$MODE" = write ] && RC=0
fi
exit "$RC"

# Part 64 (spec 064-new-project-github-remote, review round 1) — refusals and printed commands of github-remote.cjs
# that the code reviews added. Sourced by run-tests.sh after part 63, whose helpers, fake gh and tokens it uses.
#
# MUTANT RESULTS (2026-12-24, each on a private copy inside the outer sandbox, part 50 helpers + parts 63 and 64;
# unchanged copy green). Rule removed or weakened -> case groups that turned red:
#   key family lfs.url / lfs.pushurl / lfs.<url>.* / remote.<name>.lfsurl ...... G1 L1
#   key family filter.*.clean / smudge / process ............................... G1 F1 / G1 / G1
#   .lfsconfig not read / unreadable .lfsconfig ignored ........................ L1 / L1
#   GIT_NO_LAZY_FETCH removed .................................................. F1b V1b
#   committer rule: configured identity / commit object / name / email ......... I1
#   account and host recheck removed / host comparison / --host validation ..... C1g H1 H1b / H1b H1d H1e / C3
#   GH_DEBUG not set empty / trace variables kept .............................. V1c / V1b V1c
#   case folding / *.env suffix / credential file names ........................ N1
#   large JSON scanned as raw text only ........................................ J1 J1b
#   global config cause not named / get-url test for origin .................... O1b / O1c R1
#   amend hint on a dirty tree / on a scan A hit of a reused commit ............ S6g / S6f
#   root not quoted / push hint / upstream note without the path ............... Q1 / A3b A3h / A8b
#   scan B: submodule mode / size / name rule .................................. S11 / S12 / S13
#   placeholder unquoted / git init and echo on two lines ...................... T7 / B1b
#
# MUTANT RESULTS, reused-commit identity (2026-12-24, same way). Red before the script change: I2 I2b..I2f I3b I3c.
#   comparison in the preconditions removed .................................... I2 I2f
#   comparison of the final commit removed ..................................... I3b I3c
#   name / email not compared .................................................. I2f(name) / I1 I2f(mail, author, committer)
#   author / committer line not compared ....................................... I2f(author) / I1 I2f(committer)
#   root not quoted in the reset command ....................................... I2c I2d I2e
# Part 63 case S8b reuses a commit of another identity and now stops with committer_differs; it was not changed here.

# --- Review round 1: L = git-lfs, F = programs of the project git config, I = committer, H = host and account ---
# --- L1: a custom LFS server in the project's git config or in a root .lfsconfig ---
g1cfg63 "lfs.url" lfsurl 'lfs.url' 'https://MARK63.example.invalid/lfs'
g1cfg63 "lfs.pushurl" lfspush 'lfs.pushurl' 'https://MARK63.example.invalid/lfs'
g1cfg63 "lfs.<url>.*" lfsaccess 'lfs.https://MARK63.example.invalid/lfs.access' 'basic'
g1cfg63 "remote.<name>.lfsurl" lfsremote 'remote.up.lfsurl' 'https://MARK63.example.invalid/lfs'
# lfsfile63 <label> <dir> <key> — the same key in a root .lfsconfig.
lfsfile63() {
  project63 "l1-$2"; git config --file "$PR/.lfsconfig" "$3" 'https://MARK63.example.invalid/lfs'
  both63 "63.L1 .lfsconfig $1" local_config_redirect 0
  expect "63.L1 .lfsconfig $1: the file is named, the value is not" "true|0" \
    "$(f63 'detail.includes(".lfsconfig")')|$(printf '%s' "$OUT$ERR" | grep -c MARK63)"
}
lfsfile63 "lfs.url" url lfs.url
lfsfile63 "lfs.pushurl" pushurl lfs.pushurl
lfsfile63 "lfs.<url>.*" access 'lfs.https://MARK63.example.invalid/lfs.access'
lfsfile63 "remote.<name>.lfsurl" remote remote.origin.lfsurl
project63 l1-broken; printf '[lfs\n' > "$PR/.lfsconfig"; both63 "63.L1 .lfsconfig that git cannot read" local_config_redirect 0
project63 l1-ok; git config --file "$PR/.lfsconfig" lfs.fetchexclude 'assets'; gx "$PR" config --local lfs.repositoryformatversion 0
passes63 "63.L1 no custom LFS server: .lfsconfig without one and the local format version"
project63 l1-hook; hook63 "$PR/.git/hooks/pre-commit" 'git config --file .lfsconfig lfs.url https://x.example.invalid/lfs'
create63
expect "63.L1 a hook writes .lfsconfig: refused before the creation" "1|local_config_redirect|0|0" "$(res63)|$(ncreate63)|$(npush63)"

# --- F1: programs the project's git config would start in check ---
for k in clean smudge process; do g1cfg63 "filter.<name>.$k" "filter-$k" "filter.x.$k" 'MARK63'; done
project63 f1-run; printf '* filter=x\n' > "$PR/.gitattributes"; commit63
hook63 "$CD63/filter.sh" ": > '$CD63/filter-ran'" 'cat'
gx "$PR" config --local filter.x.clean "$CD63/filter.sh"
node -e 'require("fs").utimesSync(process.argv[1], 1e9, 1e9)' "$PR/CLAUDE.md"
check63
expect "63.F1 a local clean filter is refused and never ran" "1|local_config_redirect|0" \
  "$(res63)|$([[ -e "$CD63/filter-ran" ]] && echo 1 || echo 0)"
project63 f1-lazy; commit63
hook63 "$CD63/upload.sh" ": > '$CD63/upload-ran'" 'exit 1'
gx "$PR" config --local core.repositoryformatversion 1; gx "$PR" config --local extensions.partialClone up
gx "$PR" config --local remote.up.url "$CD63/elsewhere.git"; gx "$PR" config --local remote.up.promisor true
gx "$PR" config --local remote.up.uploadpack "$CD63/upload.sh"; gx "$CD63" init -q --bare "$CD63/elsewhere.git"
ROOTTREE63="$(gv63 rev-parse 'HEAD^{tree}')"; rm -f "$PR/.git/objects/${ROOTTREE63:0:2}/${ROOTTREE63:2}"
check63
expect "63.F1b a missing object is not fetched: refused, the uploadpack program never ran" "1|0" \
  "$RC|$([[ -e "$CD63/upload-ran" ]] && echo 1 || echo 0)"

# --- I1: the committer would be published unseen ---
differs63() { both63 "63.I1 $1" committer_differs 0; expect "63.I1 $1: detail says what differs" "true|0" \
  "$(f63 'detail.includes("committer")')|$(ncommits63)"; }
project63 i1-mail; printf '[committer]\n\temail = private@example.invalid\n' >> "$HM63/.gitconfig"; differs63 "committer.email"
project63 i1-name; printf '[committer]\n\tname = Somebody Else\n' >> "$HM63/.gitconfig"; differs63 "committer.name"
project63 i1-env; FK63=(GIT_COMMITTER_EMAIL=private@example.invalid); differs63 "GIT_COMMITTER_EMAIL"; FK63=()
project63 i1-reused; gx "$PR" add -A
( cd "${PR:?}" && env63 GIT_COMMITTER_EMAIL=private@example.invalid git commit -q -m "chore: initial scaffold" )
create63
expect "63.I1 a reused scaffold commit with another committer: refused, no repo create" "1|committer_differs|0|0" \
  "$(res63)|$(ncreate63)|$(npush63)"

# --- I2: a reused scaffold commit must carry the identity that the question shows ---
# ident63 <name> <email> — replaces the git identity of the case HOME.
ident63() { printf '[user]\n\tname = %s\n\temail = %s\n[init]\n\tdefaultBranch = main\n' "$1" "$2" > "$HM63/.gitconfig"; }
who63() { bare63 log --format='%an <%ae>|%cn <%ce>' main; }
project63 i2; mv "$PR" "$CD63/my pro'j;x"; PR="$CD63/my pro'j;x"
FK63=(FAKE_GH_CREATE=fail); create63; FK63=()
expect "63.I2 scene: commit made, creating the repo failed" "1|create_failed|1" "$(res63)|$(ncommits63)"
OLD63="$(gv63 rev-parse HEAD)"
ident63 'New Person' new@example.invalid; : > "$GHLOG63"
both63 "63.I2 the identity changed after the commit" committer_differs 0
expect "63.I2b the detail names the commit, not the config" "true|false" \
  "$(f63 "detail.includes('$OLD63')")|$(f63 'detail.includes("user.name")')"
RESET63="$(f63 'detail.match(/git -C .* commit --amend --reset-author --no-edit/)?.[0] ?? "no command"')"
expect "63.I2c the printed command, with the quoted project path" \
  "git -C '${PR//\'/\'\\\'\'}' commit --amend --reset-author --no-edit" "$RESET63"
( cd "${CD63:?}" && env63 sh -c "$RESET63" >/dev/null 2>&1 )
passes63 "63.I2d after exactly the printed command"
expect "63.I2e the pushed commit holds only the new identity" \
  "New Person <new@example.invalid>|New Person <new@example.invalid>|0" \
  "$(who63)|$(bare63 cat-file commit main | grep -cE 'Test Person|test@example\.invalid')"
# one difference per case: only the email, only the name, only the author, only the committer
# reused63 <label> <dir> <VAR=value...> — a scaffold commit made with these variables, then check.
reused63() {
  local label="$1" dir="$2"; shift 2
  project63 "$dir"; gx "$PR" add -A
  ( cd "${PR:?}" && env63 "$@" git commit -q -m "chore: initial scaffold" )
  check63
  expect "63.I2f reused commit, $label: check refuses" "1|committer_differs|0" "$(res63)|$(ncreate63)"
}
reused63 "other email in both lines" i2-mail GIT_AUTHOR_EMAIL=old@example.invalid GIT_COMMITTER_EMAIL=old@example.invalid
reused63 "other name in both lines" i2-name 'GIT_AUTHOR_NAME=Old Person' 'GIT_COMMITTER_NAME=Old Person'
reused63 "other author only" i2-author GIT_AUTHOR_EMAIL=old@example.invalid
reused63 "other committer only" i2-committer GIT_COMMITTER_EMAIL=old@example.invalid

# --- I3: a hook rewrites author and committer alike ---
project63 i3; hook63 "$PR/.git/hooks/post-commit" '[ -f .git/again ] && exit 0' ': > .git/again' \
  "GIT_COMMITTER_NAME='Hook Person' GIT_COMMITTER_EMAIL=hook@example.invalid git commit -q --amend --no-edit --author='Hook Person <hook@example.invalid>'"
create63
expect "63.I3 scene: both lines of the commit carry the hook's identity" \
  "Hook Person <hook@example.invalid>|Hook Person <hook@example.invalid>" "$(gv63 log -1 --format='%an <%ae>|%cn <%ce>')"
expect "63.I3b refused, no repo create, no push" "1|committer_differs|0|0" "$(res63)|$(ncreate63)|$(npush63)"
expect "63.I3c the detail names that commit" "true" "$(f63 "detail.includes('$(gv63 rev-parse HEAD)')")"

# --- I4: an unchanged identity passes on a retry ---
project63 i4; FK63=(FAKE_GH_CREATE=fail); create63; FK63=()
OLD63="$(gv63 rev-parse HEAD)"; : > "$GHLOG63"
passes63 "63.I4 retry with the same identity"
expect "63.I4b the same commit is pushed" "$OLD63" "$(bare63 rev-parse main)"

# --- H1: the account and the host are compared again before the creation; the host is confirmed ---
project63 h1-switch; hook63 "$PR/.git/hooks/pre-commit" "echo other-test > '$GHLOG63.user'"
create63
expect "63.H1 a hook switches the active account: account_mismatch, no repo create, no push" "1|account_mismatch|0|0" \
  "$(res63)|$(ncreate63)|$(npush63)"
project63 h1-hostswitch; hook63 "$PR/.git/hooks/pre-commit" "echo ghe.example.invalid > '$GHLOG63.host'"
create63
expect "63.H1b the host changes during the commit: host_mismatch, no repo create" "1|host_mismatch|0" "$(res63)|$(ncreate63)"
project63 h1-ghe; FK63=(GH_HOST=ghe.example.invalid); check63
expect "63.H1c check names the effective host" "0|ghe.example.invalid" "$RC|$(f63 host)"
deny63 "63.H1d another host than the confirmed one" create host_mismatch -
expect "63.H1e before any change: no commit, only the login call after check" "0|2" \
  "$(ncommits63)|$(grep -c '"api","user","--jq"' "$GHLOG63")"

# --- N1: more credential file names, in any case ---
i=0
for n in .ENV .Env.local .envrc prod.env src/PROD.ENV .netrc .pgpass .NETRC; do
  i=$((i + 1)); project63 "n1-$i"; mkdir -p "$(dirname "$PR/$n")"; printf 'machine h\n' > "$PR/$n"
  check63
  expect "63.N1 $n is refused by its name" "1|secret_found|$n" "$(res63)|$(f63 path)"
done

# --- V1: debug and trace variables do not reach the children ---
project63 v1; hook63 "$PR/.git/hooks/pre-commit" \
  "node -e 'require(\"fs\").writeFileSync(process.argv[1], Object.entries(process.env).map((e) => e.join(\"=\")).join(\"\\n\"))' '$CD63/hook.env'"
FK63=(GH_DEBUG=api DEBUG=api GIT_TRACE=0 GIT_TRACE_CURL=1 GIT_TRACE_REDACT=0 GIT_TRACE2_BRIEF=1 GIT_CURL_VERBOSE=1)
create63; FK63=()
expect "63.V1 create exits 0" "0" "$RC"
expect "63.V1b git children: no DEBUG, GIT_TRACE* or GIT_CURL_VERBOSE; no lazy fetch" "0|1" \
  "$(grep -cE '^(DEBUG|GIT_TRACE|GIT_CURL_VERBOSE)' "$CD63/hook.env")|$(grep -c '^GIT_NO_LAZY_FETCH=1$' "$CD63/hook.env")"
expect "63.V1c gh children: GH_DEBUG is empty, DEBUG is gone" '["",null]' "$(LC_ALL=C sort -u "$GHLOG63.env")"

# --- J1: JSON too large for the filter is refused, not scanned as raw text only ---
# bigjson63 <file> <token> — a JSON file above one window; the token is hidden by a JSON escape.
bigjson63() {
  node -e 'const [f, t] = process.argv.slice(1); const esc = "\\u" + t.charCodeAt(0).toString(16).padStart(4, "0") + t.slice(1);
  require("fs").writeFileSync(f, "{\"pad\":\"" + "a".repeat(6 * 1024 * 1024) + "\",\"k\":\"" + esc + "\"}\n")' "$1" "$2"
}
project63 j1; bigjson63 "$PR/data.json" "$TOK63"
both63 "63.J1 large JSON with an escaped token" secret_found 0
expect "63.J1b scan_cap_reached" "data.json|scan_cap_reached" "$(f63 path)|$(f63 pattern)"
project63 j1-text; node -e 'require("fs").writeFileSync(process.argv[1], "[info] line\n".repeat(600000))' "$PR/app.log"
passes63 "63.J1c a large text file that only starts like JSON"

# --- O1: origin that exists only through a config key, and .git/branches ---
project63 o1; printf '[remote "origin"]\n\tprune = true\n' >> "$HM63/.gitconfig"
both63 "63.O1 global remote.origin.prune, no url" origin_exists 0
expect "63.O1b the global config is named as a possible cause" "true" "$(f63 'detail.includes("global git config")')"
project63 o1-branches; mkdir -p "$PR/.git/branches"; printf '%s\n' "$CD63/elsewhere.git" > "$PR/.git/branches/origin"
both63 "63.O1c origin only as .git/branches/origin file" origin_exists 0

# --- S11..S13: the rules of scan B for entries, reached only through a hook ---
project63 s11; hook63 "$PR/.git/hooks/pre-commit" 'git update-index --add --cacheinfo 160000,0123456789012345678901234567890123456789,mod'
create63
expect "63.S11 a hook adds a submodule entry: file_unreadable, no repo create" "1|file_unreadable|mod|0" "$(res63)|$(f63 path)|$(ncreate63)"
project63 s12; hook63 "$PR/.git/hooks/pre-commit" \
  "node -e 'const fs = require(\"fs\"); fs.writeFileSync(\"huge.bin\", \"\"); fs.truncateSync(\"huge.bin\", 104857601)'" 'git add huge.bin'
create63
expect "63.S12 a hook adds a file above 100 MiB: file_unreadable with its size, no repo create" "1|file_unreadable|huge.bin|true|0" \
  "$(res63)|$(f63 path)|$(f63 'detail.includes("104857601")')|$(ncreate63)"
project63 s13; hook63 "$PR/.git/hooks/pre-commit" 'echo A=1 > .env' 'git add -f .env'
create63
expect "63.S13 a hook adds .env: secret_found, no repo create" "1|secret_found|.env|0" "$(res63)|$(f63 path)|$(ncreate63)"

# --- Q1: a project path with space and quote is printed so that a shell reads it back ---
project63 q1; mv "$PR" "$CD63/my pro'j;x"; PR="$CD63/my pro'j;x"; leak63; create63
AMEND63="$(f63 'detail.match(/git -C .* add -A && git -C .* commit --amend -m "chore: initial scaffold"/)?.[0] ?? "no command"')"
rm -f "$PR/.git/hooks/pre-commit" "$PR/leak.txt"
( cd "${CD63:?}" && env63 sh -c "$AMEND63" >/dev/null 2>&1 )
passes63 "63.Q1 the printed command works for a path with space, quote and semicolon"

# --- T7, B1b: texts of the review round ---
expect "63.T7 every placeholder of the create command is quoted" "5|0" "$(node -e '
const t = require("fs").readFileSync(process.argv[1], "utf8");
const l = t.split("\n").find((x) => x.includes("github-remote.cjs create"));
const args = l.split("github-remote.cjs create")[1];
process.stdout.write((args.match(/\x27<[a-z]+>\x27/g) || []).length + "|" + (args.match(/ <[a-z]+>/g) || []).length);
' "$BOOT63")"
expect_has "63.T7b 1b names the git version" 'needs git 2.28' "$(sect63 "$BOOT63" '## 1b.')"
new63 b1b; mkdir -p "$CD63/bin"
for t in node sh cp mkdir find; do ln -s "$BIN63/$t" "$CD63/bin/$t"; done
hook63 "$CD63/bin/git" 'echo "unknown switch b" >&2' 'exit 129'
PATH63="$CD63/bin"; run1b63; RC=$?
expect "63.B1b a failing git init is not reported as initialized" "129|0" "$RC|$(grep -c 'repo initialized' "$CD63/block.out")"

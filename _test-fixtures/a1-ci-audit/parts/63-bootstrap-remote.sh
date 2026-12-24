# Part 63 (spec 064-new-project-github-remote, Wave 1) — skills/a1-new-project/scripts/github-remote.cjs, run for
# real against scratch git repos, a local bare repo as origin and a fake gh that logs its argv as JSON. No network,
# no real gh: PATH is a directory of this part, every run starts with env -i and its own HOME.
# Sourced by run-tests.sh after part 50 (uses its helper gx).
# Wave 2 cases (T1..T6, B1..B3, at the end) check the remote step of workflows/01-bootstrap.md and the hard rule.
# Test secrets and secret-shaped names are built at run time from parts, so no complete token stands in this file.
#
# MUTANT RESULTS (2026-12-23, each on a private copy inside the outer sandbox, part 50 helpers + part 63; unchanged
# copy green; rows name the case groups that turned red):
#   scan B of the files left out ........................ S6 S9
#   parent test left out ................................ S7 R1(shallow)
#   scan of the commit object left out .................. S8
#   signature markers not removed ....................... G2
#   GIT_NO_REPLACE_OBJECTS removed / set too early ...... S9 / S9
#   maxBuffer of cat-file removed ....................... S10
#   path cut = longest directory without a hit / dirname  S3 / S3
#   key family removed, each of the eight ............... G1 (pushInsteadOf also G4)
#   scope worktree not judged ........................... G1
#   scope test removed .................................. G2 A3
#   core.fsmonitor=false removed ........................ G3
#   push.pushOption= removed / push.gpgSign=false ....... G3 A6 / G3 A6
#   config and origin test after the commit removed ..... G4
#   timeout removed ..................................... A2
#   error text not filtered / cut before the filter ..... A7 / A7
#   failed upstream setting ends the run ................ A8
#   read error swallowed / directory warning ignored .... S5 / S3 S5
#   directory test in scan A left out ................... P3
#   size limit / .env rule / byte swap removed .......... S4 / S1 / S4
#   scan_cap_reached treated as clean ................... S4
#   --untracked-files=all removed ....................... R1
#   amend text removed .................................. S6
#   older tests removed, one each: config G1; origin, branch, commit count, subject, clean tree, gh_missing,
#     gh_not_ready R1; identity A1 R1; history R1 S6 S8 A3; repo_exists R3
#     (commit count: green in the first run, red since the R1 row "plus a commit on another branch")
#   scan A left out ..................................... A1 S1 S2 S3 S4 S5 P1 P2 P3
#   pathNameHit(p) instead of pathNameHit([p]) .......... S3
#   line split instead of -z (ls-files) ................. P1
#   lstat becomes stat .................................. P2
#   window overlap 0 .................................... S4
#   repo create before the commit ....................... C1 C2 A2 A3 and others
#   lookup: any non-zero exit is free ................... R4
#   account comparison / get-url test for origin removed  R2 / R1(.git/remotes file)
#   --private fixed ..................................... C2
#   envWithoutGitRedirects becomes process.env .......... A4
#   GIT_OPTIONAL_LOCKS removed .......................... R1(changed file)
#   scaffold commit no longer allowed as history ........ S6 S8 A3
#   push of main instead of <sha> ....................... A6 only, by its argv text; the race itself has no case
#   user.useConfigOnly removed .......................... GREEN: host-dependent, needs a host with a full domain
#                                                         name (measured on a host without one)
#
# MUTANT RESULTS, WAVE 2 (2026-12-24, each on a private copy inside the outer sandbox, the whole part; unchanged copy
# 435 passed, 0 failed). Change in the text or script -> cases that turned red:
#   1i moved before 1h .................................. T1
#   one word removed: visibility / "that fails" / stay local / missing
#                                                         T2 / T2b / T2c / T2d
#   old 1f block back ................................... T1 T3
#   "private or public" removed / "new confirmation" sentence changed
#                                                         T4 / T4
#   refused check sentence removed / "does not stop Phase 1" removed
#                                                         T5 / T5b
#   public clause of the hard rule removed .............. T6b
#   "-b main" removed ................................... B1
#   .git check removed, symbolic-ref used ............... B2
#   a flag renamed in the text / in the script .......... B3b / B3b and the create cases of C, R, S, G, P, A

SCRIPT63="$REPO_ROOT/skills/a1-new-project/scripts/github-remote.cjs"
BOOT63="$REPO_ROOT/skills/a1-new-project/workflows/01-bootstrap.md"
mk_workdir B63 github-remote

SUF63="Zq9xK7mWp2RtY4uHj6LbN8cVfD3sGaE5oIqU"
TOK63="gh""p_$SUF63"
PWDIR63="cfg/pass""word=abcd/efghij"
UNPRIV63=1; [[ "$(id -u)" == 0 ]] && UNPRIV63=0

# --- tools on PATH: links to the real tools plus the fake gh; a second directory without gh ---
BIN63="$B63/bin"; NOGH63="$B63/bin-nogh"
mkdir -p "$BIN63" "$NOGH63"
for t in git node sh cp mkdir find; do
  ln -s "$(command -v "$t")" "$BIN63/$t"; ln -s "$(command -v "$t")" "$NOGH63/$t"
done
cat > "$BIN63/gh" <<'FAKE'
#!/usr/bin/env node
'use strict';
const fs = require('fs');
const { spawnSync } = require('child_process');
const a = process.argv.slice(2);
const e = process.env;
fs.appendFileSync(e.FAKE_GH_LOG, JSON.stringify(a) + '\n');
const end = (code, out, err) => { fs.writeSync(1, out || ''); fs.writeSync(2, err || ''); process.exit(code); };
const is = (...want) => a.length === want.length && want.every((w, i) => w === null || w === a[i]);
const hostFile = e.FAKE_GH_LOG + '.host';
const host = fs.existsSync(hostFile) ? fs.readFileSync(hostFile, 'utf8').trim() : e.GH_HOST || 'github.com';
fs.appendFileSync(e.FAKE_GH_LOG + '.env', JSON.stringify([e.GH_DEBUG, e.DEBUG ?? null]) + '\n');
if (is('api', 'user', '--jq', '.login, .html_url')) {
  const u = fs.existsSync(e.FAKE_GH_LOG + '.user') ? fs.readFileSync(e.FAKE_GH_LOG + '.user', 'utf8').trim() : e.FAKE_GH_USER || 'octo-test';
  if (u === 'fail') end(1, '', 'gh: not logged in\n');
  end(0, u === 'garbage' ? '<html>\nnot a login\n' : u + '\nhttps://' + host + '/' + u + '\n');
}
if (is('api', 'user/orgs', '--paginate', '--jq', '.[].login')) {
  if (e.FAKE_GH_ORGS === 'fail') end(1, '', 'gh: missing scope\n');
  end(0, (e.FAKE_GH_ORGS || 'org-test') + '\n');
}
if (is('api', '--include', '--silent', null) && a[3].startsWith('repos/')) {
  const l = e.FAKE_GH_LOOKUP || '404';
  if (l === '404') end(1, 'HTTP/2.0 404 Not Found\n\n', 'gh: Not Found (HTTP 404)\n');
  if (l === '200') end(0, 'HTTP/2.0 200 OK\n\n');
  if (l === '500') end(1, 'HTTP/2.0 500 Internal Server Error\n\n', 'gh: HTTP 500\n');
  if (l === 'net') end(1, '', 'error connecting to api.example.invalid\n');
  end(1);
}
if (is('repo', 'create', null, null, '--source', null, '--remote', 'origin')) {
  if (e.FAKE_GH_CREATE === 'fail') end(1, '', (e.FAKE_GH_STDERR || 'GraphQL: creation refused') + '\n');
  const r = spawnSync('git', ['remote', 'add', 'origin', e.FAKE_GH_URL], { cwd: a[5], stdio: 'inherit' });
  end(r.status === 0 ? 0 : 1);
}
end(97, '', 'fake gh: unexpected call\n');
FAKE
chmod +x "$BIN63/gh"

# hook63 <file> <body...> — an executable sh hook.
hook63() { local f="$1"; shift; mkdir -p "$(dirname "$f")"; { echo '#!/bin/sh'; printf '%s\n' "$@"; } > "$f"; chmod +x "$f"; }

# new63 <name> — a fresh case: HOME with a git identity, an empty bare origin with a push log, empty gh log.
new63() {
  CD63="$B63/$1"; HM63="$CD63/home"; PR="$CD63/proj"; BARE63="$CD63/origin.git"
  GHLOG63="$CD63/gh.log"; PUSHLOG63="$CD63/push.log"; FK63=(); PATH63="$BIN63"; RUN63="$SCRIPT63"
  mkdir -p "$HM63/.claude/templates" "$CD63/tmp"
  printf '# {{PROJECT}}\n' > "$HM63/.claude/templates/CLAUDE.md.template"
  printf '[user]\n\tname = Test Person\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n' > "$HM63/.gitconfig"
  : > "$GHLOG63"; : > "$PUSHLOG63"
  mkdir -p "$PR"
  gx "$CD63" init -q --bare "$BARE63"
  gx "$BARE63" config receive.advertisePushOptions true
  gx "$BARE63" config core.hooksPath "$BARE63/hooks"   # a global hooksPath of a case must not silence the push log
  hook63 "$BARE63/hooks/post-receive" "echo \"push \${GIT_PUSH_OPTION_COUNT:-0}\" >> '$PUSHLOG63'"
}
# project63 <name> — new63 plus a three-file scaffold in a git repo on main, nothing committed.
project63() {
  new63 "$1"
  gx "$PR" init -q
  mkdir -p "$PR/.github/workflows" "$PR/src"
  printf '# demo\n' > "$PR/CLAUDE.md"; printf 'name: ci\n' > "$PR/.github/workflows/ci.yml"; printf 'hello\n' > "$PR/src/app.txt"
}

env63() {
  env -i HOME="$HM63" XDG_CONFIG_HOME="$HM63/xdg" TMPDIR="$CD63/tmp" PATH="$PATH63" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 \
    FAKE_GH_LOG="$GHLOG63" FAKE_GH_URL="$BARE63" ${FK63[@]+"${FK63[@]}"} "$@"
}
run63() { OUT="$(env63 node "$RUN63" "$@" 2>"$CD63/stderr.txt")"; RC=$?; ERR="$(cat "$CD63/stderr.txt")"; }
check63() { run63 check --root "$PR"; }
# create63 [visibility] [owner] [name] [account]
create63() { run63 create --root "$PR" --account "${4:-octo-test}" --owner "${2:-octo-test}" --name "${3:-demo}" --visibility "${1:-private}" --host github.com; }
# gv63 <git args...> — git in the project with the case HOME, output shown.
gv63() { ( cd "${PR:?}" && env63 git "$@" 2>/dev/null ); }
bare63() { ( cd "${BARE63:?}" && env63 git "$@" 2>/dev/null ); }
f63() { jx "$OUT" "j.$1"; }
res63() { echo "$RC|$(f63 reason)"; }
ncalls63() { grep -c . "$GHLOG63"; }
ncreate63() { grep -c '^\["repo","create"' "$GHLOG63"; }
npush63() { grep -c . "$PUSHLOG63"; }
ncommits63() { gv63 rev-list --all --count; }
# snap63 — branch, HEAD, index bytes, remotes and the files below .git.
snap63() {
  gv63 symbolic-ref HEAD; gv63 rev-parse -q --verify HEAD || echo no-head
  if [[ -f "$PR/.git/index" ]]; then cksum < "$PR/.git/index"; else echo no-index; fi
  gv63 remote -v
  ( cd "${PR:?}" && find .git -type f | LC_ALL=C sort )
}
# state63 — the same without the .git file list (create may add objects, check may not).
state63() { snap63 | grep -v '^\.git/'; }

# deny63 <label> <check|create> <reason> <gh calls or -> — the run is refused, nothing is created or changed.
deny63() {
  local label="$1" sub="$2" reason="$3" calls="$4" before after
  if [[ "$sub" == check ]]; then before="$(snap63)"; check63; after="$(snap63)"
  else before="$(state63)"; create63; after="$(state63)"; fi
  expect "$label [$sub]: exit 1, $reason, no repo create, no push" "1|$reason|0|0" "$(res63)|$(ncreate63)|$(npush63)"
  expect "$label [$sub]: HEAD, index and remotes unchanged" "$before" "$after"
  [[ "$calls" == - ]] || expect "$label [$sub]: $calls gh calls" "$calls" "$(ncalls63)"
}
# both63 <label> <reason> <gh calls or -> — deny63 for check, then for create.
both63() { deny63 "$1" check "$2" "$3"; : > "$GHLOG63"; deny63 "$1" create "$2" "$3"; }
# passes63 <label> — create exits 0 with exactly one repo create and one push.
passes63() { create63; expect "$1: create exits 0, one repo create, one push" "0|1|1" "$RC|$(ncreate63)|$(npush63)"; }
tree63() { bare63 ls-tree -r --name-only main; }

# --- A1: check is read-only and reports what the question shows ---
project63 a1
gx "$PR" add -- CLAUDE.md
BEFORE63="$(snap63)"; check63
expect "63.A1 check ready: exit 0" "0|true" "$RC|$(f63 ok)"
expect "63.A1b account, organisations, identity, file count" '["octo-test","github.com",["org-test"],"Test Person","test@example.invalid",3]' \
  "$(jx "$OUT" '[j.account,j.host,j.organisations,j.commit_name,j.commit_email,j.files]')"
expect "63.A1c check changes nothing (HEAD, index bytes, remotes, files below .git)" "$BEFORE63" "$(snap63)"
expect "63.A1d exactly the login and organisation calls" '["api","user","--jq",".login, .html_url"]
["api","user/orgs","--paginate","--jq",".[].login"]' "$(cat "$GHLOG63")"
FK63=(FAKE_GH_ORGS=fail); check63
expect "63.A1e failed organisation lookup: exit 0, empty list" "0|[]" "$RC|$(f63 organisations)"

# --- C1: the real Phase 1 blocks, then create private ---
# block63 <heading> <out> — the first fenced bash block after the heading, placeholders filled.
block63() {
  node -e '
const t = require("fs").readFileSync(process.argv[1], "utf8");
const h = t.indexOf(process.argv[2]);
const f = h < 0 ? -1 : t.indexOf("\x60\x60\x60bash\n", h);
const e = f < 0 ? -1 : t.indexOf("\n\x60\x60\x60", f + 8);
if (e < 0) process.exit(3);
process.stdout.write(t.slice(f + 8, e).split("<repo>").join(process.argv[3]).split("<project-slug>").join("demo") + "\n");
' "$BOOT63" "$1" "$REPO_ROOT" > "$2"
}
new63 c1
RCS63=""
for h in "## 1b." "## 1c." "## 1h."; do
  block63 "$h" "$CD63/block.sh"; env63 PROOT="$PR" A1_GATE_LOG_SKIP_ROOT="$REPO_ROOT" "$BASH" "$CD63/block.sh" >"$CD63/block.out" 2>&1; RCS63="$RCS63$?"
done
expect "63.C1 blocks 1b, 1c and 1h of the workflow ran" "000" "$RCS63"
create63
SHA63="$(gv63 rev-parse HEAD)"
expect "63.C1b create private: exit 0, repo and commit" "0|octo-test/demo|$SHA63" "$RC|$(f63 repo)|$(f63 commit)"
expect "63.C1c one commit, one repo create, one push" "1|1|1" "$(ncommits63)|$(ncreate63)|$(npush63)"
expect "63.C1d origin main is the local HEAD" "$SHA63" "$(bare63 rev-parse main)"
expect "63.C1e the pushed commit holds CLAUDE.md and the CI file" "2" "$(tree63 | grep -cxE 'CLAUDE\.md|\.github/workflows/ci\.yml')"
expect "63.C1f subject, no parent, upstream" "chore: initial scaffold|0|origin/main" \
  "$(gv63 log -1 --format=%s)|$(gv63 cat-file commit HEAD | grep -c '^parent ')|$(gv63 rev-parse --abbrev-ref 'main@{upstream}')"
expect "63.C1g gh calls in order: login, lookup, create with the confirmed target" '["api","user","--jq",".login, .html_url"]
["api","--include","--silent","repos/octo-test/demo"]
["api","user","--jq",".login, .html_url"]
["repo","create","octo-test/demo","--private","--source","'"$PR"'","--remote","origin"]' "$(cat "$GHLOG63")"

# --- C2: public, another owner ---
project63 c2; create63 public org-test other-name
expect "63.C2 public under another owner: exit 0" "0|org-test/other-name" "$RC|$(f63 repo)"
expect "63.C2b the logged call holds --public and the owner, not --private" "1|0" \
  "$(grep -c '"repo","create","org-test/other-name","--public"' "$GHLOG63")|$(grep -c -- '--private' "$GHLOG63")"

# --- C3: bad arguments ---
project63 c3
mkdir -p "$PR/src/deeper" "$CD63/norepo"
# usage63 <label> <args...>
usage63() {
  local label="$1"; shift
  run63 "$@"
  expect "63.C3 $label: exit 2, stderr text, no stdout, no gh call, no commit" "2|1||0|0" "$RC|$([[ -n "$ERR" ]] && echo 1)|$OUT|$(ncalls63)|$(ncommits63)"
}
A63=(--account octo-test --host github.com); O63=(--owner octo-test); N63=(--name demo); V63=(--visibility private); R63=(--root "$PR")
usage63 "no subcommand"
usage63 "unknown subcommand" publish "${R63[@]}"
usage63 "--root missing" create "${A63[@]}" "${O63[@]}" "${N63[@]}" "${V63[@]}"
usage63 "--account missing" create "${R63[@]}" "${O63[@]}" "${N63[@]}" "${V63[@]}"
usage63 "--owner missing" create "${R63[@]}" "${A63[@]}" "${N63[@]}" "${V63[@]}"
usage63 "--name missing" create "${R63[@]}" "${A63[@]}" "${O63[@]}" "${V63[@]}"
usage63 "--visibility missing" create "${R63[@]}" "${A63[@]}" "${O63[@]}" "${N63[@]}"
usage63 "visibility internal" create "${R63[@]}" "${A63[@]}" "${O63[@]}" "${N63[@]}" --visibility internal
for v in '-x' 'a/b' 'a b' '$(x)' 'a;b' $'a\nb' ''; do
  q="$(printf '%q' "$v")"
  usage63 "owner $q" create "${R63[@]}" "${A63[@]}" --owner "$v" "${N63[@]}" "${V63[@]}"
  usage63 "name $q" create "${R63[@]}" "${A63[@]}" "${O63[@]}" --name "$v" "${V63[@]}"
  usage63 "account $q" create "${R63[@]}" --account "$v" "${O63[@]}" "${N63[@]}" "${V63[@]}"
done
usage63 "--host missing" create "${R63[@]}" --account octo-test "${O63[@]}" "${N63[@]}" "${V63[@]}"
for v in '-x' 'a/b' 'a b' 'https://github.com' ''; do
  usage63 "host $(printf '%q' "$v")" create "${R63[@]}" --account octo-test --host "$v" "${O63[@]}" "${N63[@]}" "${V63[@]}"
done
for v in . .. demo.git; do usage63 "name $v" create "${R63[@]}" "${A63[@]}" "${O63[@]}" --name "$v" "${V63[@]}"; done
usage63 "unknown flag" check "${R63[@]}" --force yes
usage63 "repeated flag" check "${R63[@]}" "${R63[@]}"
usage63 "flag without a value" check --root
usage63 "check with --name" check "${R63[@]}" "${N63[@]}"
usage63 "--root is a subfolder of a repo" check --root "$PR/src/deeper"
usage63 "--root is no git repo" check --root "$CD63/norepo"
usage63 "--root does not exist" check --root "$CD63/nothing"

# --- R1: the local and gh preconditions, check and create ---
project63 r1-gh; PATH63="$NOGH63"; both63 "63.R1 no gh in PATH" gh_missing 0
project63 r1-ready; FK63=(FAKE_GH_USER=fail); both63 "63.R1 gh not logged in" gh_not_ready 1
project63 r1-garbage; FK63=(FAKE_GH_USER=garbage); both63 "63.R1 gh answers no login" gh_not_ready 1
project63 r1-remote; gx "$PR" remote add origin "$CD63/elsewhere.git"; both63 "63.R1 configured origin" origin_exists 0
project63 r1-remfile; mkdir -p "$PR/.git/remotes"; printf 'URL: %s\n' "$CD63/elsewhere.git" > "$PR/.git/remotes/origin"
both63 "63.R1 origin only as .git/remotes/origin file" origin_exists 0
project63 r1-branch; gx "$PR" symbolic-ref HEAD refs/heads/work; both63 "63.R1 branch is work" branch_not_main 0
commit63() { gx "$PR" add -A; gx "$PR" commit -q -m "${1:-chore: initial scaffold}"; }
project63 r1-subject; commit63 "feat: own work"; both63 "63.R1 one commit with a foreign subject" existing_history 0
project63 r1-two; commit63; printf 'b\n' > "$PR/b.txt"; commit63; both63 "63.R1 two commits" existing_history 0
project63 r1-shallow; commit63; printf 'b\n' > "$PR/b.txt"; commit63; gv63 rev-parse HEAD > "$PR/.git/shallow"
expect "63.R1 shallow scene: rev-list sees one commit only" "1" "$(ncommits63)"
both63 "63.R1 a shallow file hides the first commit" existing_history 0
project63 r1-dirty; commit63; printf 'changed\n' > "$PR/src/app.txt"
node -e 'require("fs").utimesSync(process.argv[1], 1e9, 1e9)' "$PR/CLAUDE.md"
both63 "63.R1 scaffold commit with a changed file" existing_history 0
project63 r1-new; commit63; printf 'new\n' > "$PR/new.txt"; printf '[status]\n\tshowUntrackedFiles = no\n' >> "$HM63/.gitconfig"
both63 "63.R1 scaffold commit plus a new file, status.showUntrackedFiles=no" existing_history 0
project63 r1-other; gx "$PR" symbolic-ref HEAD refs/heads/side; commit63; gx "$PR" symbolic-ref HEAD refs/heads/main
both63 "63.R1 a commit on another branch only" existing_history 0
project63 r1-second; commit63; C63="$(gv63 commit-tree 'HEAD^{tree}' -m other)"; gx "$PR" update-ref refs/heads/side "$C63"
expect "63.R1 second-commit scene: HEAD has one clean scaffold commit, the refs hold two" "2|" "$(ncommits63)|$(gv63 status --porcelain)"
both63 "63.R1 a clean scaffold commit plus a commit on another branch" existing_history 0
project63 r1-ident; printf '[init]\n\tdefaultBranch = main\n' > "$HM63/.gitconfig"; both63 "63.R1 no identity" git_identity_missing 0
project63 r1-mail; printf '[user]\n\tname = Test Person\n' > "$HM63/.gitconfig"; both63 "63.R1 no email" git_identity_missing 0

# --- R2, R3, R4: the target checks (create only) ---
project63 r2; FK63=(FAKE_GH_USER=other-test); deny63 "63.R2 another account is active" create account_mismatch 1
FK63=(FAKE_GH_USER=Octo-Test); : > "$GHLOG63"; passes63 "63.R2b the same login in other case"
project63 r3; FK63=(FAKE_GH_LOOKUP=200); deny63 "63.R3 the repo exists" create repo_exists 2
for l in 500 net empty; do
  project63 "r4-$l"; FK63=(FAKE_GH_LOOKUP="$l"); deny63 "63.R4 lookup $l" create lookup_failed 2
done

# --- S1, S2: .env and a token in a file ---
project63 s1; printf 'A=1\n' > "$PR/.env"; both63 "63.S1 .env" secret_found 0
expect "63.S1b path, no commit" ".env|0" "$(f63 path)|$(ncommits63)"
project63 s1-sub; printf 'A=1\n' > "$PR/src/.env.local"; both63 "63.S1c src/.env.local" secret_found 0
expect "63.S1d path, no commit" "src/.env.local|0" "$(f63 path)|$(ncommits63)"
project63 s1-ok; printf '.env\n' > "$PR/.gitignore"; printf 'A=1\n' > "$PR/.env"; printf 'A=\n' > "$PR/.env.example"
passes63 "63.S1e an ignored .env and a clean .env.example"
expect "63.S1f .env is not pushed, .env.example is" "0|1" "$(tree63 | grep -cx '\.env')|$(tree63 | grep -cx '\.env\.example')"
project63 s2; printf 'key %s\n' "$TOK63" > "$PR/notes.txt"; both63 "63.S2 token in notes.txt" secret_found 0
expect "63.S2b path and pattern, no commit" "notes.txt|github_pat_classic|0" "$(f63 path)|$(f63 pattern)|$(ncommits63)"
expect_lacks "63.S2c the value is not printed" "${SUF63:0:6}" "$OUT$ERR"
printf 'key removed\n' > "$PR/notes.txt"; passes63 "63.S2d after the file is changed the same call"

# --- S3: a secret in a path ---
# hidden63 <label> <relpath> <expected visible prefix>
hidden63() {
  project63 "s3-$4"; mkdir -p "$(dirname "$PR/$2")"; printf 'x\n' > "$PR/$2"
  both63 "63.S3 $1" secret_found 0
  expect "63.S3 $1: only the directories before the match and a hash" "true|0" \
    "$(f63 "path.startsWith(\"$3\") && /^\\[hidden:[0-9a-f]{12}\\]$/.test(j.path.slice(${#3}))")|$(ncommits63)"
  expect "63.S3 $1: no part of the value in the output" "0" "$(printf '%s' "$OUT$ERR" | grep -cE "${SUF63:0:6}|abcd|efghij")"
}
hidden63 "token in a file name" "src/$TOK63.txt" "src/" file
hidden63 "token in a directory name" "src/$TOK63/x.txt" "src/" dir
hidden63 "a value that spans two directories" "$PWDIR63/x.txt" "cfg/" span
hidden63 ".env below a directory with a token" "src/$TOK63/.env" "src/" env
if [[ $UNPRIV63 == 1 ]]; then
  project63 s3-unread; mkdir -p "$PR/src/$TOK63"; printf 'x\n' > "$PR/src/$TOK63/x.txt"; chmod 000 "$PR/src/$TOK63/x.txt"
  check63
  expect "63.S3 unreadable file below a directory with a token: refused" "1|0" "$RC|$(printf '%s' "$OUT$ERR" | grep -c "${SUF63:0:6}")"
  chmod 600 "$PR/src/$TOK63/x.txt"
  project63 s3-undir; mkdir -p "$PR/src/$TOK63"; printf 'x\n' > "$PR/src/$TOK63/x.txt"; chmod 000 "$PR/src/$TOK63"
  check63
  expect "63.S3 unreadable directory with a token in its name: refused, value not printed" "1|file_unreadable|0" "$(res63)|$(printf '%s' "$OUT$ERR" | grep -c "${SUF63:0:6}")"
  chmod 700 "$PR/src/$TOK63"
fi

# --- S4: encodings, filter cap, window edge, size limit ---
for e in le be; do
  project63 "s4-$e"
  node -e 'const b = Buffer.from("setting = " + process.argv[2] + "\n", "utf16le"); if (process.argv[3] === "be") b.swap16(); require("fs").writeFileSync(process.argv[1], b)' "$PR/u16.txt" "$TOK63" "$e"
  both63 "63.S4 token as UTF-16 $e" secret_found 0
done
project63 s4-json
node -e 'const p = {}; for (let i = 0; i < 3000; i++) p["node_modules/pkg" + i] = { version: "1.0." + i, resolved: "r" + i, integrity: "i" + i, license: "MIT" };
require("fs").writeFileSync(process.argv[1], JSON.stringify({ packages: p }))' "$PR/package-lock.json"
both63 "63.S4 JSON file with 3000 lock entries" secret_found 0
expect "63.S4b pattern scan_cap_reached and the text says not fully checked" "scan_cap_reached|true" "$(f63 pattern)|$(f63 'detail.includes("not fully checked")')"
project63 s4-edge
node -e 'const w = 5 * 1024 * 1024; const b = Buffer.alloc(w + 2000, "\n"); b.write(process.argv[2], w - 10); require("fs").writeFileSync(process.argv[1], b)' "$PR/big.log" "$TOK63"
both63 "63.S4 token across the 5 MiB window edge" secret_found 0
project63 s4-size
node -e 'const fs = require("fs"); fs.writeFileSync(process.argv[1], ""); fs.truncateSync(process.argv[1], 100 * 1024 * 1024 + 1)' "$PR/huge.bin"
both63 "63.S4 file of 100 MiB plus 1 byte" file_unreadable 0
expect "63.S4c path and size" "huge.bin|true" "$(f63 path)|$(f63 'detail.includes("104857601")')"

# --- S5: unreadable ---
if [[ $UNPRIV63 == 1 ]]; then
  project63 s5-file; printf 'x\n' > "$PR/locked.txt"; chmod 000 "$PR/locked.txt"
  both63 "63.S5 unreadable file" file_unreadable 0
  expect "63.S5b path" "locked.txt|0" "$(f63 path)|$(ncommits63)"
  chmod 600 "$PR/locked.txt"
  project63 s5-dir; mkdir -p "$PR/closed"; printf 'x\n' > "$PR/closed/a.txt"; chmod 000 "$PR/closed"
  both63 "63.S5 unreadable directory" file_unreadable 0
  expect "63.S5c path" "closed/|0" "$(f63 path)|$(ncommits63)"
  chmod 700 "$PR/closed"
else
  echo "SKIP  63.S3/S5 unreadable cases: running as root"
fi

# --- S6..S9: what hooks put into the commit ---
leak63() { hook63 "$PR/.git/hooks/pre-commit" "echo '$TOK63' > leak.txt" "git add leak.txt"; }
project63 s6; leak63
create63
expect "63.S6 hook adds a file with a token: secret_found, path" "1|secret_found|leak.txt" "$(res63)|$(f63 path)"
expect "63.S6b one local commit, no repo create, no push, value not printed" "1|0|0|0" \
  "$(ncommits63)|$(ncreate63)|$(npush63)|$(printf '%s' "$OUT$ERR" | grep -c "${SUF63:0:6}")"
AMEND63="$(f63 'detail.match(/git -C .* add -A && git -C .* commit --amend -m "chore: initial scaffold"/)?.[0] ?? "no command"')"
expect "63.S6c the message prints the way back, with the project path" \
  "git -C '$PR' add -A && git -C '$PR' commit --amend -m \"chore: initial scaffold\"" "$AMEND63"
rm -f "$PR/.git/hooks/pre-commit"
create63
expect "63.S6f the second run stops on the committed file and prints the way back again" "1|secret_found|leak.txt|true" \
  "$(res63)|$(f63 path)|$(f63 'detail.includes("commit --amend")')"
rm -f "$PR/leak.txt"; create63
expect "63.S6g with the file changed and not committed: existing_history with the way back" "1|existing_history|true" \
  "$(res63)|$(f63 'detail.includes("commit --amend")')"
gx "$CD63" init -q "$CD63/unrelated"; printf 'u\n' > "$CD63/unrelated/u.txt"; gx "$CD63/unrelated" add -A; gx "$CD63/unrelated" commit -q -m unrelated
UNREL63="$(cksum < "$CD63/unrelated/.git/index"; git -C "$CD63/unrelated" rev-parse HEAD)"
( cd "${CD63:?}/unrelated" && env63 sh -c "$AMEND63" >/dev/null 2>&1 )
expect "63.S6h the printed command run from another repo leaves that repo alone" "$UNREL63" \
  "$(cksum < "$CD63/unrelated/.git/index"; git -C "$CD63/unrelated" rev-parse HEAD)"
passes63 "63.S6d after the printed command the same call"
expect "63.S6e one commit" "1" "$(ncommits63)"
project63 s7
hook63 "$PR/.git/hooks/post-commit" '[ -f .git/again ] && exit 0' ': > .git/again' "echo '$TOK63' > mid.txt" \
  'git add mid.txt' 'git commit -q -m middle' 'git rm -q mid.txt' 'git commit -q -m last'
create63
expect "63.S7 a hook commits again: commit_failed, no repo create, no push" "1|commit_failed|0|0" "$(res63)|$(ncreate63)|$(npush63)"
project63 s8; hook63 "$PR/.git/hooks/commit-msg" "printf '\\nnote %s\\n' '$TOK63' >> \"\$1\""
create63
expect "63.S8 a hook appends a token to the message: secret_found, no repo create" "1|secret_found|0|0" \
  "$(res63)|$(ncreate63)|$(printf '%s' "$OUT$ERR" | grep -c "${SUF63:0:6}")"
project63 s8-reused; gx "$PR" add -A; ( cd "${PR:?}" && env63 git commit -q -m "chore: initial scaffold" -m "note $TOK63" )
create63
expect "63.S8b a reused scaffold commit with a token in the body: secret_found, no repo create" "1|secret_found|0|0" "$(res63)|$(ncreate63)|$(npush63)"
project63 s9; leak63
TB63="$(printf '%s\n' "$TOK63" | gv63 hash-object -w --stdin)"; CB63="$(printf 'clean\n' | gv63 hash-object -w --stdin)"
gv63 replace "$TB63" "$CB63"
expect "63.S9 scene: the replace ref hides the token" "clean" "$(gv63 cat-file blob "$TB63")"
create63
expect "63.S9b a replace ref does not hide the pushed blob: secret_found" "1|secret_found|0|0" "$(res63)|$(ncreate63)|$(npush63)"
project63 s10; node -e 'require("fs").writeFileSync(process.argv[1], "a\n".repeat(3 * 1024 * 1024))' "$PR/large.txt"
passes63 "63.S10 a clean file of 6 MiB"
expect "63.S10b it is in the pushed tree" "1" "$(tree63 | grep -cx large.txt)"

# --- G1: refused local git config ---
# g1cfg63 <label> <dir> <key> <value>
g1cfg63() {
  project63 "g1-$2"; gx "$PR" config --local "$3" "$4"
  both63 "63.G1 $1" local_config_redirect 0
  expect "63.G1 $1: neither value nor url in the output" "0" "$(printf '%s' "$OUT$ERR" | grep -c MARK63)"
}
g1cfg63 "url.insteadOf" insteadof 'url.https://MARK63.example.invalid/.insteadOf' 'MARK63:'
g1cfg63 "url.pushInsteadOf" pushinsteadof 'url.https://MARK63.example.invalid/.pushInsteadOf' 'MARK63:'
g1cfg63 "http.*" http 'http.proxy' 'http://MARK63.example.invalid'
g1cfg63 "credential.*" credential 'credential.https://github.com.username' 'MARK63'
g1cfg63 "core.sshCommand" ssh 'core.sshCommand' 'MARK63'
g1cfg63 "core.gitProxy" proxy 'core.gitProxy' 'MARK63'
g1cfg63 "core.askPass" askpass 'core.askPass' 'MARK63'
g1cfg63 "includeIf.hasconfig" hasconfig 'includeIf.hasconfig:remote.*.url:MARK63/**.path' 'MARK63'
project63 g1-include; printf '[http]\n\textraHeader = MARK63\n' > "$PR/.git/extra.inc"; gx "$PR" config --local include.path extra.inc
both63 "63.G1 a key from an included file" local_config_redirect 0
project63 g1-worktree; gx "$PR" config --local extensions.worktreeConfig true; gx "$PR" config --worktree core.askPass MARK63
both63 "63.G1 a key in config.worktree" local_config_redirect 0

# --- G2: the user's own global config stays allowed ---
project63 g2
hook63 "$CD63/sign.sh" 'for a; do last=$a; done' \
  "printf '%s\\n' '-----BEGIN SSH SIGNATURE-----' 'U1NIU0lHAAAAAQ==' '-----END SSH SIGNATURE-----' > \"\$last.sig\""
hook63 "$CD63/global-hooks/pre-commit" ": > '$CD63/global-hook-ran'"
printf 'dummy key\n' > "$CD63/key"
gx "$PR" config --local user.signingKey "$CD63/key"
printf '[commit]\n\tgpgSign = true\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tprogram = %s\n[core]\n\thooksPath = %s\n[url "git@example.invalid:"]\n\tinsteadOf = https://example.invalid/\n' \
  "$CD63/sign.sh" "$CD63/global-hooks" >> "$HM63/.gitconfig"
passes63 "63.G2 global signing, hooks path and ssh insteadOf, local signing key"
expect "63.G2b the commit is signed and the global hook ran" "1|1" \
  "$(gv63 cat-file commit HEAD | grep -c '^gpgsig ')|$([[ -f "$CD63/global-hook-ran" ]] && echo 1)"

# --- G3: keys made harmless in every scope ---
for scope in local global; do
  project63 "g3-$scope"; hook63 "$CD63/monitor.sh" ": > '$CD63/monitor-ran'" 'exit 1'
  if [[ $scope == local ]]; then
    gx "$PR" config --local push.pushOption extra; gx "$PR" config --local push.gpgSign true
    gx "$PR" config --local core.fsmonitor "$CD63/monitor.sh"
  else
    printf '[push]\n\tpushOption = extra\n\tgpgSign = true\n[core]\n\tfsmonitor = %s\n' "$CD63/monitor.sh" >> "$HM63/.gitconfig"
  fi
  check63
  expect "63.G3 [$scope] check: exit 0, the fsmonitor program never ran" "0|0" "$RC|$([[ -e "$CD63/monitor-ran" ]] && echo 1 || echo 0)"
  create63
  expect "63.G3 [$scope] create: exit 0, no fsmonitor run, origin saw no push option" "0|0|push 0" \
    "$RC|$([[ -e "$CD63/monitor-ran" ]] && echo 1 || echo 0)|$(cat "$PUSHLOG63")"
done

# --- G4: a hook changes config or origin between the checks and the creation ---
project63 g4; hook63 "$PR/.git/hooks/pre-commit" "git config --local url.'$CD63/other.git'.pushInsteadOf '$BARE63'"
create63
expect "63.G4 a hook sets a local pushInsteadOf: refused, no repo create, no push" "1|local_config_redirect|0|0" "$(res63)|$(ncreate63)|$(npush63)"
project63 g4-origin; hook63 "$PR/.git/hooks/pre-commit" "git remote add origin '$CD63/other.git'"
create63
expect "63.G4b a hook adds origin: origin_exists, no repo create, no push" "1|origin_exists|0|0" "$(res63)|$(ncreate63)|$(npush63)"

# --- P1: odd names ---
project63 p1
node -e 'const fs = require("fs"); for (const n of ["with space.txt", "new\nline.txt", "-dash.txt"]) fs.writeFileSync(process.argv[1] + "/" + n, "x\n")' "$PR"
check63
expect "63.P1 check counts names with space, newline and leading dash" "0|6" "$RC|$(f63 files)"
passes63 "63.P1b odd names"
expect "63.P1c all three are in the pushed tree" "3" \
  "$(bare63 ls-tree -r -z --name-only main | node -e 'const l = require("fs").readFileSync(0, "utf8").split("\0"); process.stdout.write(String(["with space.txt", "new\nline.txt", "-dash.txt"].filter((n) => l.includes(n)).length))')"
project63 p1-token; node -e 'require("fs").writeFileSync(process.argv[1] + "/new\nline.txt", process.argv[2])' "$PR" "$TOK63"
both63 "63.P1d a token in a file with a newline in its name" secret_found 0

# --- P2: symlinks are not followed ---
project63 p2; printf '%s\n' "$TOK63" > "$CD63/outside.txt"; ln -s "$CD63/outside.txt" "$PR/link"
passes63 "63.P2 a symlink to a file outside with a token"
expect "63.P2b the tree holds the link only" "120000" "$(bare63 ls-tree main link | cut -c1-6)"
project63 p2-text; ln -s "$TOK63" "$PR/link"
both63 "63.P2c link text with a token" secret_found 0
expect "63.P2d no commit" "0" "$(ncommits63)"

# --- P3: nested repositories and submodules ---
nested63() { both63 "63.P3 $1" file_unreadable 0; expect "63.P3 $1: path and detail" "$2|true" "$(f63 path)|$(f63 'detail.includes("nested repository or submodule")')"; }
project63 p3; gx "$PR" init -q "$PR/inner"; printf 'x\n' > "$PR/inner/a"; gx "$PR/inner" add -A; gx "$PR/inner" commit -q -m one
nested63 "nested repo with a commit" "inner/"
project63 p3-empty; gx "$PR" init -q "$PR/inner"; printf 'x\n' > "$PR/inner/a"
nested63 "nested repo without a commit" "inner/"
project63 p3-sub; mkdir -p "$PR/mod"; gx "$PR" update-index --add --cacheinfo "160000,0123456789012345678901234567890123456789,mod"
nested63 "submodule entry" "mod"

# --- A2: a rejecting hook, a hook that waits ---
project63 a2; hook63 "$PR/.git/hooks/pre-commit" 'echo "hook says no" >&2' 'exit 1'
create63
expect "63.A2 rejecting pre-commit hook: commit_failed with its text, no repo create" "1|commit_failed|true|0" \
  "$(res63)|$(f63 'detail.includes("hook says no")')|$(ncreate63)"
project63 a2-wait; hook63 "$PR/.git/hooks/pre-commit" ": > '$CD63/hook-started'" "exec node -e 'setTimeout(function () {}, 20000)'"
T63=$SECONDS
OUT="$(env63 node -e 'process.exitCode = require(process.argv[1]).main(process.argv.slice(2), { limits: { commit: 1500 } })' \
  "$SCRIPT63" create --root "$PR" --account octo-test --owner octo-test --name demo --visibility private --host github.com 2>"$CD63/stderr.txt")"; RC=$?
expect "63.A2b a waiting hook ends at the limit: commit_failed, the hook had started, detail names the limit" "1|commit_failed|1|true|0" \
  "$(res63)|$([[ -f "$CD63/hook-started" ]] && echo 1)|$(f63 'detail.includes("1.5 s")')|$(ncreate63)"
expect "63.A2c the end comes in less than 10 s" "1" "$((SECONDS - T63 < 10 ? 1 : 0))"

# --- A3: rejected creation and rejected push ---
reject63() { hook63 "$BARE63/hooks/pre-receive" "echo '${1:-refusing to allow a workflow without the workflow scope}'" 'exit 1'; }
project63 a3; reject63; create63
expect "63.A3 the origin rejects the push: push_failed with its text" "1|push_failed|true" "$(res63)|$(f63 'detail.includes("without the workflow scope")')"
PUSHCMD63="$(f63 'detail.match(/git -C .* push origin [0-9a-f]+:refs\/heads\/main/)?.[0] ?? "no command"')"
expect "63.A3b the message names the repo and the command with path and scanned id" \
  "true|git -C '$PR' push origin $(gv63 rev-parse HEAD):refs/heads/main" "$(f63 'detail.includes("octo-test/demo")')|$PUSHCMD63"
expect "63.A3c nothing is deleted: commit and origin stay, no repo delete call, no hint for https" "1|1|0|false" \
  "$(ncommits63)|$(gv63 remote | grep -cx origin)|$(grep -c '"delete"' "$GHLOG63")|$(f63 'detail.includes("gh auth")')"
rm -f "$BARE63/hooks/pre-receive"; ( cd "${CD63:?}" && env63 sh -c "$PUSHCMD63" >/dev/null 2>&1 )
expect "63.A3h the printed push, run from outside the project, publishes the scanned commit" "$(gv63 rev-parse HEAD)" "$(bare63 rev-parse main)"
project63 a3-https; reject63
FK63=(FAKE_GH_URL=https://example.invalid/octo-test/demo.git)
printf '[url "%s"]\n\tpushInsteadOf = https://example.invalid/octo-test/demo.git\n' "$BARE63" >> "$HM63/.gitconfig"
create63
expect "63.A3d https origin: the hints for setup-git and the workflow scope" "1|push_failed|true|true" \
  "$(res63)|$(f63 'detail.includes("gh auth setup-git")')|$(f63 'detail.includes("gh auth refresh -s workflow")')"
project63 a3-create; FK63=(FAKE_GH_CREATE=fail); create63
expect "63.A3e rejected creation: create_failed with the text, the repo may exist, no push" "1|create_failed|true|true|0" \
  "$(res63)|$(f63 'detail.includes("creation refused")')|$(f63 'detail.includes("may exist")')|$(npush63)"
FK63=(); : > "$GHLOG63"; passes63 "63.A3f the same call once gh accepts"
expect "63.A3g one commit" "1" "$(ncommits63)"

# --- A4: inherited git variables of another repo ---
project63 a4; gx "$CD63" init -q "$CD63/second"; printf 's\n' > "$CD63/second/s.txt"; gx "$CD63/second" add -A
sum63() { ( cd "${CD63:?}/second" && find . -type f | LC_ALL=C sort | while IFS= read -r f; do echo "$f $(cksum < "$f")"; done ); }
BEFORE63="$(sum63)"
FK63=(GIT_DIR="$CD63/second/.git" GIT_WORK_TREE="$CD63/second" GIT_INDEX_FILE="$CD63/second/.git/index")
create63; FK63=()
expect "63.A4 inherited GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE: create exits 0 for --root" "0|1" "$RC|$(ncommits63)"
expect "63.A4b the second repo is byte-equal" "$BEFORE63" "$(sum63)"

# --- A5: plugin layout and symlinked skill directory ---
project63 a5; mkdir -p "$CD63/plug/skills" "$CD63/dev"
cp -R "$REPO_ROOT/skills/a1-new-project" "$CD63/plug/skills/"; cp -R "$REPO_ROOT/_shared" "$CD63/plug/"
ln -s "$CD63/plug/skills/a1-new-project" "$CD63/dev/a1-new-project"
RUN63="$CD63/plug/skills/a1-new-project/scripts/github-remote.cjs"; check63
expect "63.A5 a copy with only skills/a1-new-project and _shared" "0|true" "$RC|$(f63 ok)"
RUN63="$CD63/dev/a1-new-project/scripts/github-remote.cjs"; check63
expect "63.A5b started through a symlinked skill directory" "0|true" "$RC|$(f63 ok)"

# --- A6: the credential helper is bound to the https host ---
args63() { node -e 'process.stdout.write(require(process.argv[1]).pushArgs(process.argv[2], "abc123").join(" "))' "$SCRIPT63" "$1" 2>&1; }
BASE63="-c push.pushOption= -c push.gpgSign=false -c push.followTags=false"
TAIL63="push origin abc123:refs/heads/main"
for u in https://github.com/octo-test/demo.git https://someone@github.com/octo-test/demo.git; do
  expect "63.A6 $u: helper for this host only" \
    "$BASE63 -c credential.https://github.com.helper= -c credential.https://github.com.helper=!gh auth git-credential $TAIL63" "$(args63 "$u")"
done
for u in git@github.com:octo-test/demo.git ssh://git@github.com/octo-test/demo.git /some/path.git; do
  expect "63.A6b $u: no helper" "$BASE63 $TAIL63" "$(args63 "$u")"
done

# --- A7: printed text is filtered before it is cut ---
LONG63="$(node -e 'process.stdout.write("x".repeat(1980))')$TOK63"
clean63() {
  expect "63.A7 $1: reason and pattern name" "1|$2|github_pat_classic" "$(res63)|$(f63 pattern)"
  expect "63.A7 $1: no start of the token in the output" "0" "$(printf '%s' "$OUT$ERR" | grep -cE "gh""p_|${SUF63:0:4}")"
}
project63 a7-hook; hook63 "$PR/.git/hooks/pre-commit" "echo '$LONG63' >&2" 'exit 1'; create63; clean63 "rejecting pre-commit hook" commit_failed
project63 a7-gh; FK63=(FAKE_GH_CREATE=fail FAKE_GH_STDERR="$LONG63"); create63; clean63 "failing repo create" create_failed
project63 a7-push; reject63 "$LONG63"; create63; clean63 "rejecting pre-receive" push_failed

# --- A8: only the upstream setting fails ---
project63 a8; mkdir -p "$CD63/bin"
for t in node sh cp mkdir find gh; do ln -s "$BIN63/$t" "$CD63/bin/$t"; done
hook63 "$CD63/bin/git" 'for a; do case $a in --set-upstream-to=*) echo "upstream refused" >&2; exit 1 ;; esac; done' "exec '$(command -v git)' \"\$@\""
PATH63="$CD63/bin"; create63
expect "63.A8 the upstream setting fails after a good push: exit 0 with a note, one push" "0|true|string|1" \
  "$RC|$(f63 ok)|$(jx "$OUT" 'typeof j.note')|$(npush63)"
expect "63.A8b the note names the project" "true" "$(f63 "note.includes(\"git -C '$PR' branch\")")"

# --- Wave 2: the wiring of the remote step into Phase 1 (T1..T6 read the text, B1..B3 run its blocks) ---
SKILL63="$REPO_ROOT/skills/a1-new-project/SKILL.md"
# sect63 <file> <heading prefix> — that "## " section as one line, so a phrase may wrap in the markdown.
sect63() {
  node -e '
const t = require("fs").readFileSync(process.argv[1], "utf8");
const s = ("\n" + t).split("\n## ").slice(1).find((x) => ("## " + x).startsWith(process.argv[2]));
process.stdout.write((s || "").replace(/\s+/g, " "));
' "$1" "$2"
}

expect "63.T1 1i is the last step, after 1h, and there is no 1f" "1a.|1b.|1c.|1d.|1e.|1g.|1h.|1i.|Output" \
  "$(grep '^## ' "$BOOT63" | awk '{ printf "%s%s", sep, $2; sep = "|" }')"
STEP63="$(sect63 "$BOOT63" '## 1i.')"
expect_has "63.T2 the question shows every field" \
  'shows gh account, host, owner, name, visibility, commit name and email, number of files' "$STEP63"
expect_has "63.T2b the question announces the red first CI run" \
  'the first push starts a CI run that fails until the placeholder commands are replaced' "$STEP63"
expect_has "63.T2c the four choices" \
  'Choices: private under this account (first), private under another owner (see `organisations`), public, stay local.' "$STEP63"
expect_has "63.T2d no answer means local" 'A declined, missing or unavailable answer means local.' "$STEP63"
expect "63.T3 bash blocks were found and none holds gh repo create or git push" "true|0" "$(node -e '
const t = require("fs").readFileSync(process.argv[1], "utf8");
const b = [...t.matchAll(/^\x60{3}bash\n([\s\S]*?)^\x60{3}/gm)].map((m) => m[1]);
process.stdout.write((b.length > 0) + "|" + b.filter((x) => /gh repo create|git push/.test(x)).length);
' "$BOOT63")"
expect_has "63.T4 another target is a new confirmation" \
  'Another target (`repo_exists`, `lookup_failed`, owner not named yet; private or public) is a new confirmation of all fields.' "$STEP63"
expect_has "63.T5 a refused check asks nothing and is reported" 'Exit not 0: ask nothing, report the reason, stay local.' "$STEP63"
expect_has "63.T5b a refused or failed step does not stop Phase 1" \
  'A refused or failed remote step does not stop Phase 1: report reason and text, delete nothing, go on.' "$STEP63"
RULES63="$(sect63 "$SKILL63" '## Hard rules')"
expect_has "63.T6 hard rule: never create a remote or push automatically" \
  '**Never create a GitHub remote or push automatically.** `git init` is local only.' "$RULES63"
expect_has "63.T6b hard rule: explicit confirmation, a separate choice for public" \
  'Repo creation and first push happen ONLY after explicit user confirmation (outward-facing action); a public repo needs its own explicit choice.' "$RULES63"
expect_has "63.T6c routing rule 1 is unchanged" \
  '1. No git repo / no `CLAUDE.md` in the target dir → **Phase 1 (Bootstrap)**.' "$(sect63 "$SKILL63" '## Routing')"

# run1b63 — the 1b block of the workflow against $PR.
run1b63() { block63 "## 1b." "$CD63/block.sh" && env63 PROOT="$PR" "$BASH" "$CD63/block.sh" >"$CD63/block.out" 2>&1; }
# master63 — the user's git would start a new repo on master.
master63() { printf '[user]\n\tname = Test Person\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = master\n' > "$HM63/.gitconfig"; }
new63 b1; master63; run1b63; RC=$?
expect "63.B1 1b with init.defaultBranch=master: the new repo is on main" "0|main" "$RC|$(gv63 symbolic-ref --short HEAD)"
new63 b2; master63; gx "$PR" init -q; gx "$PR" symbolic-ref HEAD refs/heads/work
printf 'x\n' > "$PR/a.txt"; gx "$PR" add -A; gx "$PR" commit -q -m one
HEAD63="$(gv63 rev-parse HEAD)"; run1b63; RC=$?
expect "63.B2 1b on an existing repo on work: branch and HEAD unchanged" "0|work|$HEAD63" \
  "$RC|$(gv63 symbolic-ref --short HEAD)|$(gv63 rev-parse HEAD)"

# step63 <n> <out> — the nth bash block of section 1i, placeholders filled; exit 3 when there is none.
step63() {
  node -e '
const [file, n, repo] = process.argv.slice(1);
const s = require("fs").readFileSync(file, "utf8").split("\n## ").find((x) => x.startsWith("1i."));
const b = [...(s || "").matchAll(/^\x60{3}bash\n([\s\S]*?)^\x60{3}/gm)].map((m) => m[1])[Number(n) - 1];
if (b === undefined) process.exit(3);
const fill = { repo, host: "github.com", account: "octo-test", owner: "octo-test", name: "demo", visibility: "private" };
process.stdout.write(b.replace(/<([a-z]+)>/g, (all, k) => fill[k] ?? all));
' "$BOOT63" "$1" "$REPO_ROOT" > "$2"
}
project63 b3
for n in 1 2; do
  : > "$CD63/step$n.out"
  step63 "$n" "$CD63/step$n.sh" && env63 PROOT="$PR" "$BASH" "$CD63/step$n.sh" >"$CD63/step$n.out" 2>&1
done
expect "63.B3 the check command of 1i: exit 0" "exit=0" "$(tail -n 1 "$CD63/step1.out")"
expect "63.B3b the create command of 1i: exit 0, one repo create, one push" "exit=0|1|1" \
  "$(tail -n 1 "$CD63/step2.out")|$(ncreate63)|$(npush63)"

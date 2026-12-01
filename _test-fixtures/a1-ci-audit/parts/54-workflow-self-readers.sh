# Part 54 (fix docs-paths-self-reader) — `ci docs-paths`: a workflow file's own DOCS_PATHS value lines,
# `paths-ignore` value lines and full-line waiver comments are not readers. Everything else in it still is.
# Sourced by run-tests.sh after part 50 (uses its helpers: mk_gitrepo, put, dpj, st, jx).
#
# RED proof (run on the pre-fix tree, tests only; 28 red, 1116 green): red are 54.1, 54.2a/b, 54.3a-e, 54.4a/b, 54.5a-c,
# 54.6, 54.6b, 54.10d, 54.12a, 54.12c, 54.13, 54.14, 54.15a-f, 54.15h and 54.16 (status read where unread is expected, no
# `end` on block scalar nodes). The "stays a reader" cases 54.7-54.9, 54.10a-c, 54.11, 54.12b, 54.12d, 54.15g and 54.17 are
# green on both trees: they pin the fail-safe side and are proven by the mutants below instead.
# MUTATION proof (snapshot copy of the tree, one change each): selfLineSet() of _shared/lib/ci-docs-self-lines.cjs returning an
# empty set turns the red list above (without 54.15) red again; dropping only the DOCS_PATHS rule -> 54.1-54.4, 54.6, 54.10d,
# 54.13, 54.14, 54.16; only the waiver rule -> 54.5a-c; only the paths-ignore rule -> 54.12a/c; `parentKey === 'env'` removed ->
# 54.9c; key test widened to /(PATHS|INDEX)$/ -> 54.9a; file-name regex always true -> 54.10a-c; parse failure answered with a
# text scan -> 54.11; trailing waivers excluded -> 54.7; every comment excluded -> 54.8a; block-mapping guard removed -> 54.9d;
# size/symlink guard removed -> 54.17; `end` dropped from the block scalar node -> 54.1, 54.2, 54.4, 54.6, 54.10d, 54.12c,
# 54.13-54.16.

# sr <name> <expected "rc|status|readers"> <repo> <candidate> — one candidate, text status and reader list.
sr() {
  dpj "$3" "$4"
  expect "$1" "$2" "$RC|$(jx "$OUT" 'j.candidates[0].status')|$(jx "$OUT" 'j.candidates[0].readers')"
}
# wfrepo <VAR> <label> <workflow text> — a repo with CHANGELOG.md, constitution.md and notes/a.md plus ci.yml.
wfrepo() {
  mk_gitrepo "$1" "$2"
  local d; eval "d=\${$1}"
  put "$d" CHANGELOG.md '# changes
'
  put "$d" constitution.md '# constitution
'
  put "$d" notes/a.md '# a
'
  put "$d" .github/workflows/ci.yml "$3"
}
TAIL_JOBS='jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
'

# --- 54.1 DOCS_PATHS as a block scalar ---
wfrepo W1 sr-literal "name: ci
env:
  DOCS_PATHS: |
    CHANGELOG.md
    docs/**
on:
  push:
$TAIL_JOBS"
sr "54.1 env DOCS_PATHS block scalar lists CHANGELOG.md, nothing else names it: unread, exit 0" "0|unread|[]" "$W1" CHANGELOG.md

# --- 54.2 folded and keep ---
wfrepo W2 sr-folded "name: ci
env:
  DOCS_PATHS: >-
    CHANGELOG.md
    docs/**
on:
  push:
$TAIL_JOBS"
sr "54.2a folded block scalar (>-)" "0|unread|[]" "$W2" CHANGELOG.md
wfrepo W2 sr-keep "name: ci
env:
  DOCS_PATHS: |+
    CHANGELOG.md
    docs/**


on:
  push:
$TAIL_JOBS"
sr "54.2b keep block scalar (|+) with trailing blank lines" "0|unread|[]" "$W2" CHANGELOG.md

# --- 54.3 sequence and single-line forms ---
wfrepo W3 sr-seq "name: ci
env:
  DOCS_PATHS:
    - CHANGELOG.md
    - docs/**
on:
  push:
$TAIL_JOBS"
sr "54.3a block sequence" "0|unread|[]" "$W3" CHANGELOG.md
wfrepo W3 sr-seq-flush "name: ci
env:
  DOCS_PATHS:
  - CHANGELOG.md
  - docs/**
on:
  push:
$TAIL_JOBS"
sr "54.3b block sequence at the indent of its key" "0|unread|[]" "$W3" CHANGELOG.md
wfrepo W3 sr-scalar "name: ci
env:
  DOCS_PATHS: CHANGELOG.md
on:
  push:
$TAIL_JOBS"
sr "54.3c single-line scalar" "0|unread|[]" "$W3" CHANGELOG.md
wfrepo W3 sr-quoted "name: ci
env:
  DOCS_PATHS: \"CHANGELOG.md\"
on:
  push:
$TAIL_JOBS"
sr "54.3d single-line quoted scalar" "0|unread|[]" "$W3" CHANGELOG.md
wfrepo W3 sr-flow "name: ci
env:
  DOCS_PATHS: [CHANGELOG.md, docs/**]
on:
  push:
$TAIL_JOBS"
sr "54.3e flow list" "0|unread|[]" "$W3" CHANGELOG.md

# --- 54.4 job level and step level ---
wfrepo W4 sr-job "name: ci
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    env:
      DOCS_PATHS: |
        CHANGELOG.md
    steps:
      - run: echo hi
"
sr "54.4a job-level env DOCS_PATHS" "0|unread|[]" "$W4" CHANGELOG.md
wfrepo W4 sr-step "name: ci
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - name: x
        env:
          DOCS_PATHS: |
            CHANGELOG.md
        run: echo hi
"
sr "54.4b step-level env DOCS_PATHS" "0|unread|[]" "$W4" CHANGELOG.md

# --- 54.5 full-line waiver comments ---
wfrepo W5 sr-waiver "# ci-audit-waive: CI-004 reason: constitution.md is read by hooks outside CI
name: ci
on:
  push:
$TAIL_JOBS"
sr "54.5a full-line waiver naming constitution.md: unread" "0|unread|[]" "$W5" constitution.md
wfrepo W5 sr-waiver-short "# ci-audit-waive: CI-004 constitution.md reason: x
name: ci
on:
  push:
$TAIL_JOBS"
sr "54.5b waiver with a too-short reason is still not a reader" "0|unread|[]" "$W5" constitution.md
wfrepo W5 sr-waiver-indent "name: ci
on:
  push:
jobs:
  a:
    # ci-audit-waive: CI-004 reason: constitution.md is read by hooks outside CI
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
"
sr "54.5c indented full-line waiver" "0|unread|[]" "$W5" constitution.md

# --- 54.6 a later real reader counts with its own line ---
wfrepo W6 sr-later "name: ci
env:
  DOCS_PATHS: |
    CHANGELOG.md
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: cat CHANGELOG.md
"
sr "54.6 DOCS_PATHS lists the file AND a run line reads it: read, the reader is the run line" '1|read|[".github/workflows/ci.yml:11"]' "$W6" CHANGELOG.md
wfrepo W6 sr-later-seg "name: ci
env:
  DOCS_PATHS: |
    notes/**
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: ls notes/
"
sr "54.6b same through the first-segment index: reader is the run line" '1|read|[".github/workflows/ci.yml:11"]' "$W6" notes/a.md

# --- 54.7 trailing waiver on a code line ---
wfrepo W7 sr-trailing "name: ci
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi # ci-audit-waive: CI-004 reason: constitution.md is fine
"
sr "54.7 trailing waiver on a run line stays a reader" '1|read|[".github/workflows/ci.yml:8"]' "$W7" constitution.md

# --- 54.8 ordinary comments and quoted text ---
wfrepo W8 sr-comment "name: ci
# see CHANGELOG.md
on:
  push:
$TAIL_JOBS"
sr "54.8a ordinary comment naming the file stays a reader" '1|read|[".github/workflows/ci.yml:2"]' "$W8" CHANGELOG.md
wfrepo W8 sr-quoted "name: \"# ci-audit-waive: CI-004 reason: CHANGELOG.md is read\"
on:
  push:
$TAIL_JOBS"
sr "54.8b waiver-looking text inside a quoted value is no comment: reader" '1|read|[".github/workflows/ci.yml:1"]' "$W8" CHANGELOG.md
wfrepo W8 sr-body "name: ci
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: |
          # ci-audit-waive: CI-004 reason: CHANGELOG.md is read here
          echo hi
"
sr "54.8c waiver-looking line inside a run block scalar is no comment: reader" '1|read|[".github/workflows/ci.yml:9"]' "$W8" CHANGELOG.md

# --- 54.9 other keys ---
wfrepo W9 sr-index "name: ci
env:
  DOCS_INDEX: CHANGELOG.md
on:
  push:
$TAIL_JOBS"
sr "54.9a env DOCS_INDEX is not DOCS_PATHS: reader" '1|read|[".github/workflows/ci.yml:3"]' "$W9" CHANGELOG.md
wfrepo W9 sr-ignorefile "name: ci
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: some/action@v1
        with:
          ignore-file: CHANGELOG.md
"
sr "54.9b with: ignore-file names a file an action reads: reader" '1|read|[".github/workflows/ci.yml:10"]' "$W9" CHANGELOG.md
wfrepo W9 sr-notenv "name: ci
on:
  push:
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: some/action@v1
        with:
          DOCS_PATHS: CHANGELOG.md
"
sr "54.9c DOCS_PATHS under with: (parent key is not env): reader" '1|read|[".github/workflows/ci.yml:10"]' "$W9" CHANGELOG.md
wfrepo W9 sr-flowmap "name: ci
env: { DOCS_PATHS: docs/**, OTHER: CHANGELOG.md }
on:
  push:
$TAIL_JOBS"
sr "54.9d a flow mapping shares its line with another entry: the line stays a reader" '1|read|[".github/workflows/ci.yml:2"]' "$W9" CHANGELOG.md

# --- 54.10 outside the workflows directory ---
DOCS_BLOCK="name: ci
env:
  DOCS_PATHS: |
    CHANGELOG.md
on:
  push:
$TAIL_JOBS"
mk_gitrepo W10 sr-outside
put "$W10" CHANGELOG.md '# c
'
put "$W10" ci/ci.yml "$DOCS_BLOCK"
sr "54.10a ci/ci.yml is no workflow file: reader" '1|read|["ci/ci.yml:4"]' "$W10" CHANGELOG.md
mk_gitrepo W10 sr-outside-sub
put "$W10" CHANGELOG.md '# c
'
put "$W10" .github/workflows/sub/x.yml "$DOCS_BLOCK"
sr "54.10b a nested directory is no workflow file: reader" '1|read|[".github/workflows/sub/x.yml:4"]' "$W10" CHANGELOG.md
mk_gitrepo W10 sr-outside-txt
put "$W10" CHANGELOG.md '# c
'
put "$W10" .github/workflows/x.txt "$DOCS_BLOCK"
sr "54.10c a .txt in the workflows directory is no workflow file: reader" '1|read|[".github/workflows/x.txt:4"]' "$W10" CHANGELOG.md
mk_gitrepo W10 sr-yaml-ext
put "$W10" CHANGELOG.md '# c
'
put "$W10" .github/workflows/y.yaml "$DOCS_BLOCK"
sr "54.10d the .yaml extension counts as a workflow file: unread" "0|unread|[]" "$W10" CHANGELOG.md

# --- 54.11 a workflow that does not parse keeps every line ---
wfrepo W11 sr-noparse "name: ci
anchor: &a value
env:
  DOCS_PATHS: |
    CHANGELOG.md
on:
  push:
$TAIL_JOBS"
sr "54.11 an unparseable workflow (anchor): nothing is excluded, reader" '1|read|[".github/workflows/ci.yml:5"]' "$W11" CHANGELOG.md

# --- 54.12 paths-ignore, not paths ---
wfrepo W12 sr-pi-flow "name: ci
on:
  pull_request:
    paths-ignore: [CHANGELOG.md]
$TAIL_JOBS"
sr "54.12a on.pull_request.paths-ignore flow list: unread" "0|unread|[]" "$W12" CHANGELOG.md
wfrepo W12 sr-pi-block "name: ci
on:
  push:
    paths-ignore:
      - CHANGELOG.md
  pull_request:
    paths-ignore: |
      CHANGELOG.md
$TAIL_JOBS"
sr "54.12c paths-ignore as block sequence (push) and block scalar (pull_request): unread" "0|unread|[]" "$W12" CHANGELOG.md
wfrepo W12 sr-paths "name: ci
on:
  pull_request:
    paths: [CHANGELOG.md]
$TAIL_JOBS"
sr "54.12b on.pull_request.paths is a reader" '1|read|[".github/workflows/ci.yml:4"]' "$W12" CHANGELOG.md
wfrepo W12 sr-pi-deep "name: ci
jobs:
  a:
    runs-on: ubuntu-latest
    paths-ignore: [CHANGELOG.md]
    steps:
      - run: echo hi
"
sr "54.12d paths-ignore outside on.<event> is a reader" '1|read|[".github/workflows/ci.yml:5"]' "$W12" CHANGELOG.md

# --- 54.13 first-segment rule ---
wfrepo W13 sr-seg "name: ci
env:
  DOCS_PATHS: |
    notes/**
on:
  push:
$TAIL_JOBS"
sr "54.13 DOCS_PATHS lists notes/**, candidate notes/a.md: unread (first-segment index)" "0|unread|[]" "$W13" notes/a.md

# --- 54.14 the rendered template ---
mk_gitrepo W14 sr-template
put "$W14" .github/pull_request_template.md '# pr
'
put "$W14" .github/workflows/ci.yml "$(cd "$WORK" && node "$TOOLS" ci template)
"
sr "54.14 rendered template: .github/pull_request_template.md is unread" "0|unread|[]" "$W14" .github/pull_request_template.md

# --- 54.15 ci-yaml block scalar end line ---
# yend <text> — prints the `end` of the block scalar at root key `a` (or "none") and the parsed value.
yend() {
  node -e '
const r = require(process.argv[1]).parse(process.argv[2]);
if (!r.ok) { process.stdout.write("PARSE_ERROR"); process.exit(0); }
const e = r.node.entries.find((x) => x.key === "a");
process.stdout.write(String(e.node.end === undefined ? "none" : e.node.end) + "|" + JSON.stringify(r.value.a));
' "$LIB/ci-yaml.cjs" "$1"
}
expect "54.15a body then trailing blank lines then next key: end is the last blank line" '4|"x\n"' "$(yend $'a: |\n  x\n\n\nb: 1\n')"
expect "54.15b EOF without a newline" '2|"x\n"' "$(yend $'a: |\n  x')"
expect "54.15c EOF with one newline" '2|"x\n"' "$(yend $'a: |\n  x\n')"
expect "54.15d EOF with trailing blank lines" '3|"x\n"' "$(yend $'a: |\n  x\n\n')"
expect "54.15e keep scalar: value unchanged, end counts the blank lines" '4|"x\n\n\n"' "$(yend $'a: |+\n  x\n\n\nb: 1\n')"
expect "54.15f empty body: end is the header line" '1|""' "$(yend $'a: |\nb: 1\n')"
expect "54.15g a plain scalar has no end" 'none|"x"' "$(yend $'a: x\n')"
expect "54.15h multi-line body" '4|"x\ny\nz\n"' "$(yend $'a: |\n  x\n  y\n  z\nb: 1\n')"

# --- 54.16 CRLF workflow: line numbers agree with git grep ---
wfrepo W16 sr-crlf "$(printf 'name: ci\r\nenv:\r\n  DOCS_PATHS: |\r\n    CHANGELOG.md\r\non:\r\n  push:\r\n')
$TAIL_JOBS"
sr "54.16 CRLF workflow: DOCS_PATHS body excluded" "0|unread|[]" "$W16" CHANGELOG.md

# --- 54.17 a workflow over the 1 MiB cap is not examined: its DOCS_PATHS line stays a reader ---
PAD54="# $(head -c 1100000 /dev/zero | tr '\0' x)"
wfrepo W17 sr-big "name: ci
env:
  DOCS_PATHS: |
    CHANGELOG.md
on:
  push:
$PAD54
$TAIL_JOBS"
sr "54.17 workflow larger than 1 MiB: nothing excluded, reader" '1|read|[".github/workflows/ci.yml:4"]' "$W17" CHANGELOG.md

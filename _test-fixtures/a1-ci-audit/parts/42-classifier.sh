# Part 42 (Wave 3) — the `changes` classifier really executed (FR-003; edge case "PR with more files than the
# API page cap or API failure: docs_only=false"). The step's `run:` block is extracted with the Wave 1 YAML
# reader and run with bash and a stub `gh` on PATH; $GITHUB_OUTPUT is read back. Expression values reach the
# script through env (the test sets those variables). Sourced by run-tests.sh.

CL_DIR="$WORK/classifier"
mkdir -p "$CL_DIR/bin"
node -e '
const { parse } = require(process.argv[1]);
const r = parse(require("fs").readFileSync(process.argv[2], "utf8"));
if (!r.ok) process.exit(3);
const step = r.value.jobs.changes.steps[0];
require("fs").writeFileSync(process.argv[3], step.run);
require("fs").writeFileSync(process.argv[4], r.value.env.DOCS_PATHS);
' "$LIB/ci-yaml.cjs" "$WORK/shape-main.yml" "$CL_DIR/classify.sh" "$CL_DIR/docs-paths.txt"
expect "42.0 the classifier run block and docs list were extracted from the render" "0" "$([[ -s "$CL_DIR/classify.sh" && -s "$CL_DIR/docs-paths.txt" ]] && echo 0 || echo 1)"

# The stub reproduces the real gh failure modes: nonzero exit with a multi-line message on stdout and
# stderr, exit 0 with empty output (silent), exit 0 with an error body, and a normal file list.
cat > "$CL_DIR/bin/gh" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${STUB_LOG:?}"
case "${STUB_MODE:-ok}" in
  ok) cat "${STUB_FILES:?}" ;;
  fail) printf 'gh: HTTP 502\nline two of the error\n'; printf 'gh: HTTP 502\n' >&2; exit 1 ;;
  partial-fail) head -n 1 "${STUB_FILES:?}"; exit 1 ;;
  silent) exit 0 ;;
  errbody) printf '{"message":"Not Found"}\n' ;;
esac
STUB
chmod +x "$CL_DIR/bin/gh"

# classify <name> <expected> <files-text> [VAR=value ...] — sets defaults, applies overrides, runs bash -e
# (the GitHub default shell), compares the LAST docs_only line of $GITHUB_OUTPUT.
classify() {
  local name="$1" expected="$2" files="$3"; shift 3
  printf '%s' "$files" > "$CL_DIR/files.txt"
  : > "$CL_DIR/output.txt"; : > "$CL_DIR/gh.log"
  local envs=(
    "PATH=$CL_DIR/bin:$PATH" "GITHUB_OUTPUT=$CL_DIR/output.txt" "STUB_FILES=$CL_DIR/files.txt" "STUB_LOG=$CL_DIR/gh.log"
    "GITHUB_REPOSITORY=owner/repo" "GH_TOKEN=stub" "EVENT_NAME=pull_request" "PR_NUMBER=7" "BASE_REF=main"
    "CHANGED_FILES=1" "DEFAULT_BRANCH=main" "DOCS_PATHS=$(cat "$CL_DIR/docs-paths.txt")"
  )
  env -i "${envs[@]}" "$@" bash -e "$CL_DIR/classify.sh" >"$CL_DIR/stdout.txt" 2>"$CL_DIR/stderr.txt"
  local rc=$? got
  got="$(grep '^docs_only=' "$CL_DIR/output.txt" | tail -n 1)"
  expect "$name" "0|docs_only=$expected" "$rc|$got"
}

TPL=$'.github/pull_request_template.md\n'
classify "42.1 PR touching only the PR template: docs_only=true" true "$TPL"
grep -q 'api' "$CL_DIR/gh.log" && grep -q -- '--paginate' "$CL_DIR/gh.log" && grep -q 'repos/owner/repo/pulls/7/files' "$CL_DIR/gh.log" && ok "42.1b gh was called as api --paginate repos/<repo>/pulls/<n>/files" || bad "42.1b gh call was '$(cat "$CL_DIR/gh.log")'"
classify "42.1c two docs files (issue template + PR template) with changed_files=2: true" true $'.github/ISSUE_TEMPLATE/bug.yml\n.github/pull_request_template.md\n' CHANGED_FILES=2
classify "42.2 API error (exit 1, multi-line message): false" false "$TPL" STUB_MODE=fail
classify "42.2b API error after a partial list (first line is docs): false" false $'.github/pull_request_template.md\n.github/ISSUE_TEMPLATE/bug.yml\n' STUB_MODE=partial-fail CHANGED_FILES=2
classify "42.2c silent empty output with exit 0: false" false "" STUB_MODE=silent
classify "42.2d error body printed with exit 0 (not a docs path): false" false "" STUB_MODE=errbody
classify "42.3 fewer files listed than changed_files (truncated): false" false "$TPL" CHANGED_FILES=2
classify "42.3b API page cap, 3000 listed of 3001 changed: false" false "$(for i in $(seq 1 3000); do printf '.github/ISSUE_TEMPLATE/f%s.yml\n' "$i"; done)" CHANGED_FILES=3001
classify "42.3c more files listed than changed_files: false" false $'.github/pull_request_template.md\n.github/ISSUE_TEMPLATE/bug.yml\n' CHANGED_FILES=1
classify "42.4 one non-docs path among docs paths: false" false $'.github/pull_request_template.md\nsrc/app.js\n' CHANGED_FILES=2
classify "42.4b only a non-docs path: false" false $'src/app.js\n'
classify "42.4c Markdown outside the docs list is code: false" false $'README.md\n'
classify "42.4d a lookalike prefix is not docs: false" false $'.github/ISSUE_TEMPLATES/bug.yml\n'
classify "42.5 event push: false" false "$TPL" EVENT_NAME=push
[[ ! -s "$CL_DIR/gh.log" ]] && ok "42.5b non-PR event: gh is not even called" || bad "42.5b gh was called on a push event"
classify "42.5c event workflow_dispatch: false" false "$TPL" EVENT_NAME=workflow_dispatch
classify "42.5d empty event name: false" false "$TPL" EVENT_NAME=
classify "42.6 base branch is not the default branch: false" false "$TPL" BASE_REF=develop
classify "42.6b empty base ref: false" false "$TPL" BASE_REF=
classify "42.6c empty default branch (nothing can match): false" false "$TPL" DEFAULT_BRANCH= BASE_REF=
classify "42.6d base ref differs only in case: false" false "$TPL" BASE_REF=Main
classify "42.7 a workflows path is never docs, even if the list would match it: false" false $'.github/workflows/x.yml\n' "DOCS_PATHS=.github/**"
classify "42.7b a workflows path next to docs paths: false" false $'.github/pull_request_template.md\n.github/workflows/x.yml\n' CHANGED_FILES=2 "DOCS_PATHS=.github/**"
classify "42.7c with the broad list the same PR without workflows is docs (the list is honoured)" true $'.github/anything.txt\n' "DOCS_PATHS=.github/**"
classify "42.8 a path with .. is never docs: false" false $'.github/ISSUE_TEMPLATE/../../src/app.js\n' "DOCS_PATHS=.github/**"
classify "42.9 empty file list with changed_files=0: false" false "" CHANGED_FILES=0
classify "42.9b missing PR number: false" false "$TPL" PR_NUMBER=
classify "42.9c non-numeric PR number: false" false "$TPL" 'PR_NUMBER=7;echo x'
classify "42.9d missing changed_files: false" false "$TPL" CHANGED_FILES=
classify "42.9e non-numeric changed_files: false" false "$TPL" CHANGED_FILES=abc
classify "42.9f empty docs list: false" false "$TPL" DOCS_PATHS=
classify "42.9g blank lines in the docs list do not match everything: false" false $'src/app.js\n' $'DOCS_PATHS=\n\n.github/ISSUE_TEMPLATE/**\n'
classify "42.9h a file name with a newline splits into two entries and breaks the count: false" false $'.github/pull_request_template.md\n' CHANGED_FILES=1 STUB_FILES="$CL_DIR/newline-files.txt"
printf '.github/ISSUE_TEMPLATE/a\nsrc/b.yml\n' > "$CL_DIR/newline-files.txt"
classify "42.9i a name with a newline is one changed file: still false (second part is code)" false "$(cat "$CL_DIR/newline-files.txt")" CHANGED_FILES=1

# Hostile values in env are data, not code: a command substitution in the branch name must not run.
rm -f "$CL_DIR/pwned"
classify "42.10 a hostile base ref is only compared: false" false "$TPL" "BASE_REF=\$(touch $CL_DIR/pwned)"
[[ ! -e "$CL_DIR/pwned" ]] && ok "42.10b hostile env value did not execute" || bad "42.10b hostile env value executed"
classify "42.10c a hostile docs-list line is only a pattern: false" false $'src/app.js\n' "DOCS_PATHS=\$(touch $CL_DIR/pwned)"
[[ ! -e "$CL_DIR/pwned" ]] && ok "42.10d hostile docs-list value did not execute" || bad "42.10d hostile docs-list value executed"

# The default is written before any decision: every early exit leaves a full run, no output file is needed to be false.
classify "42.11 the first line written is the fail-closed default" false "$TPL" EVENT_NAME=push
expect "42.11b first output line is docs_only=false" "docs_only=false" "$(head -n 1 "$CL_DIR/output.txt")"
env -i PATH="$CL_DIR/bin:$PATH" EVENT_NAME=pull_request bash -e "$CL_DIR/classify.sh" >/dev/null 2>&1
expect "42.12 without GITHUB_OUTPUT the script stops with a failure, not a silent pass" "true" "$([[ $? -ne 0 ]] && echo true || echo false)"

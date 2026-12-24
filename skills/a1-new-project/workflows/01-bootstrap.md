# Phase 1: Bootstrap

Create the project's ground structure and a local git repo. **Never overwrite.**
Add only what is missing. If the directory is already a repo or already has a
`CLAUDE.md`, detect it and skip that sub-step — do not abort.

## 1a. Establish the target directory

Ask the user where the project lives (default: `~/code/<project-slug>/`).
Confirm the slug (kebab-case). All paths below are relative to that root.

```bash
PROOT="$HOME/code/<project-slug>"   # confirmed with user
mkdir -p "$PROOT"
```

## 1b. Git init (local only)

```bash
if [ -d "$PROOT/.git" ]; then
  echo "→ Already a git repo, skipping git init."
else
  git -C "$PROOT" init -b main && echo "→ Local git repo initialized."
fi
```

No remote and no push here: the GitHub remote is step 1i. `init -b` needs git 2.28 or newer.

## 1c. CLAUDE.md from template

```bash
if [ -f "$PROOT/CLAUDE.md" ]; then
  echo "→ CLAUDE.md exists, skipping (never overwrite)."
else
  cp ~/.claude/templates/CLAUDE.md.template "$PROOT/CLAUDE.md"
  echo "→ CLAUDE.md created from template."
fi
```

Then fill the obvious `{{PLACEHOLDERS}}` you already know (project name, repo
path). Leave stack/status placeholders for after the Scope-Interview if unknown
— or come back and fill them in Phase 3 once the stack is decided. Keep it
under 200 lines.

## 1d. .claudeignore (stack-matched)

Pick the stack block from `~/.claude/templates/CLAUDEIGNORE.md`. If the stack is
not yet decided, write the universal block now and append the stack-specific
patterns after Phase 2. Never overwrite an existing `.claudeignore`.

```bash
[ -f "$PROOT/.claudeignore" ] && echo "→ .claudeignore exists, skipping." \
  || echo "→ writing .claudeignore (universal block + chosen stack)"
```

## 1e. .claude/ scaffold + memory

```bash
mkdir -p "$PROOT/.claude/agent-memory"
[ -f "$PROOT/.claude/agent-memory/MEMORY.md" ] \
  || printf '# Memory\n' > "$PROOT/.claude/agent-memory/MEMORY.md"
mkdir -p "$PROOT/.a1"
echo "→ .claude/ + .a1/ ready."
```

This follows the project-scaffold rule: minimum structure is `CLAUDE.md`,
`.claudeignore`, `.claude/`, `.claude/agent-memory/MEMORY.md`, plus our `.a1/`.

## 1g. Optional: constitution

Offer — do not force — the `a1-constitution` skill (per-project behavioral rules):

```
Do you want to create a constitution now (fixed behavioral rules for this project)?
It's optional — we can also do it later. [yes / later]
```

If yes: invoke `a1-constitution` for this project slug, then return here. If later: continue.

## 1h. CI cost guard

Rules, template tailoring and enforcement: `_shared/ci-cost-guard.md` (owner). Applies from the first
commit, before the stack is known. Render the template only when `.github/workflows/` holds no
workflow; an existing workflow is never overwritten. The template keeps `A1_CI_PLACEHOLDER`
commands until the project sets real ones (the owner document names the steps).

```bash
if [ -z "$(find "$PROOT/.github/workflows/" -maxdepth 1 \( -name '*.yml' -o -name '*.yaml' \) -print -quit 2>/dev/null)" ]; then
  mkdir -p "$PROOT/.github/workflows"
  node <repo>/_shared/a1-tools.cjs ci template --write "$PROOT/.github/workflows/ci.yml"; RC=$?
  if [ "$RC" -ne 0 ]; then echo "STOP: ci template exit=$RC"; exit "$RC"; fi
fi
node <repo>/_shared/a1-tools.cjs ci audit --repo-root "$PROOT" --phase <project-slug>; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: ci audit exit=$RC, findings on stdout"; exit "$RC"; fi
```

Exit 1 stops Phase 1: show the findings, then fix them or waive them with a reason (waiver syntax in
the owner document) before continuing. Exit 2 is a setup error: fix the call. The CI-012 placeholder
warning does not stop Phase 1.

## 1i. GitHub remote (one question, last step)

```bash
node <repo>/skills/a1-new-project/scripts/github-remote.cjs check --root "$PROOT"; RC=$?; echo "exit=$RC"
```

Exit not 0: ask nothing, report the reason, stay local. Exit 0: ask one question (`AskUserQuestion`) that shows gh account, host,
owner, name, visibility, commit name and email, number of files, and that the first push starts a CI run that fails until the
placeholder commands are replaced. Choices: private under this account (first), private under another owner (see
`organisations`), public, stay local. A declined, missing or unavailable answer means local. Run only the confirmed target:

```bash
node <repo>/skills/a1-new-project/scripts/github-remote.cjs create --root "$PROOT" --host '<host>' --account '<account>' --owner '<owner>' --name '<name>' --visibility '<visibility>'; RC=$?; echo "exit=$RC"
```

Give this call a Bash limit of 600000 ms. A refused or failed remote step does not stop Phase 1: report reason and text, delete
nothing, go on. Another target (`repo_exists`, `lookup_failed`, owner not named yet; private or public) is a new confirmation of all fields.

## Output

A bootstrapped project root with git initialized locally and the minimum
scaffold in place. Nothing committed unless the user confirmed a remote in 1i.

Report what was created vs. skipped, then proceed to **Phase 2 (Scope-Interview)**.
Do not write any scope/roadmap/backlog files yet.

# docs/product/ — Schema v1.2 (binding contract)

Status: **binding** (promoted from draft 2026-07-10; extended to v1.1 2026-07-13 — see §6/§7; to v1.2 2026-10-26 — see §8; the optional `profile` key added 2026-10-28 — see §10).
Any writer (human, skill, or CLI) MUST conform to this document. `docs/product/index.schema.json`
is the machine-checkable twin of the `index.json` section below — field names are identical in
both.

`docs/product` uses a single, lockstep `schema_version` across every file type in this
directory (`ROADMAP.md`, `feature.md`, `VISION.md`, `audits/*.md`) — there is no independent
per-document-type versioning. This document currently describes **schema v1.2**: v1's
`ROADMAP.md`/`feature.md`/`index.json` contract (§1-§4, unchanged) plus the v1.1 additions in
§6 (`VISION.md`) and §7 (`audits/<date>-<focus>.md`), the v1.2 additions in §8 (modules), and the
optional `profile` key in §10 (spec 006-specforge-kritis-profile).
Both v1.1 additions are **optional files** — a project with only v1 content (no `VISION.md`,
no `audits/`) remains fully valid; see §6/§7 and the Edge Cases note at the end of each
section. The v1.2 additions and the §10 `profile` key are all **optional keys**: a project
that uses no module and no profile produces the same files as before (§8, §10). `schema_version`
stays `1`.

This directory is the single source of truth for a project's roadmap, milestones, and
in-flight features, readable by ProOrg and by every a1 skill. It replaces ad-hoc
`.a1/roadmap.md` / `docs/roadmap.html` / `docs/roadmap.md` conventions going forward (see
`FR-011` / `FR-017` for gate + migration behavior — out of scope for this document, which
defines the contract only).

## 0. English-only rule (FR-016)

All `docs/product/` artifacts — `ROADMAP.md`, `NEXT.md`, `CHANGELOG-archive.md`, and every
`features/<###>-<slug>/*.md` file — **MUST be authored in English**, regardless of the
project's other documentation language. This applies to frontmatter values and body prose
alike. Rationale: these files are the cross-project machine/human contract (ProOrg, adopt
mode, import) and must be diffable and parseable independent of project locale.

## 1. `docs/product/ROADMAP.md` — frontmatter contract (FR-001)

File: `docs/product/ROADMAP.md` in the project repo. Frontmatter = machine contract, body =
human-readable narrative. Every field below is required unless marked optional.

```yaml
---
schema_version: 1                # int, current: 1
type: roadmap                    # const "roadmap"
project: <slug>                  # kebab-case project identifier
title: <Product name — Roadmap>  # human title, English
status: active                   # active | paused | done
profile: kritis                  # OPTIONAL (spec 006, see §10): enum ["kritis"]. Absent
                                  # by default — a project with no profile omits this key entirely.
updated: YYYY-MM-DD              # last-write date, ISO 8601
source: <string>                 # provenance, e.g. "migrated from docs/roadmap.html (2026-07-10)"
milestones:                      # authoritative machine index: milestones[].status in this frontmatter is authoritative (spec 034)
  - id: <m-slug>                 # stable kebab-case slug, never recycled
    title: <short>               # human title
    status: planned|in-progress|done|cancelled   # cancelled only via `product cancel --milestone`
    target: YYYY-MM | null       # target month, or null if unscheduled
features:                        # rolling wave: ALL features named upfront, 1-sentence goal each
  - id: <###-feature-slug>       # 3-digit zero-padded sequence + kebab-slug, never recycled
    milestone: <m-slug>          # must reference an id in milestones[]
    title: <short>               # human title
    status: done|in-flight|planned|cancelled
    stage: null|started|complete|review|verify|merge|origin-cleanup|done
                                  # lifecycle stage while in-flight; null when not in-flight.
                                  # Values reuse CODE_SCOPE_STAGES (_shared/a1-tools.cjs) —
                                  # do not invent a parallel stage vocabulary.
    depends_on: []                # array of feature ids this feature depends on
    started: YYYY-MM-DD | null    # date work began, or null if not yet started
    finished: YYYY-MM-DD | null   # date work completed, or null if not yet finished
    spec_path: <path> | null      # optional: vault-relative path to the feature's spec doc
    plan_path: <path> | null      # optional: vault-relative path to the feature's wave-plan doc
next: <id> | null                # id of the recommended next feature, or null
---
```

Notes:
- `milestones[]` and `features[]` are the machine index; frontmatter `milestones[].status` is
  authoritative. The body `## Milestones` text is free-form and not maintained by any product
  command.
- `spec_path` / `plan_path` are optional at the ROADMAP.md level because not every feature has
  a formal spec/plan (pre-schema or trivial features) — when present they point at the same
  paths recorded in the feature's own `feature.md` frontmatter (see §2) and in `index.json` (§3).
- Every feature belongs to exactly one milestone. IDs (milestone and feature) are never recycled.

### Write safety (v1.2, all `product` commands)

Every file the `product` commands write — `ROADMAP.md`, `NEXT.md`, `index.json`, `VISION.md`,
`features/*/feature.md`, audits and the module views — goes through one all-or-nothing
transaction. A write target that is itself a symbolic link, or whose parent directory resolves
outside `docs/product/`, aborts the transaction with a non-zero exit before any write. This holds
in projects without modules too (before v1.2 a symlinked `ROADMAP.md` was silently replaced by a
regular file). Module-specific rules: §8.

### Lifecycle commands: `cancel` and `edit` (spec 028, spec 034)

- `product cancel --by <feature-id> [--reason <text>]` sets `status: cancelled` and `stage: null` in
  `ROADMAP.md` and in `feature.md` when present, resets a `next` that names the feature to the first
  eligible feature (or `null`), regenerates `NEXT.md`, `index.json` and the module views, and appends
  `feature '<id>' cancelled — <reason | via product cancel>` to the changelog. Dependents stay blocked
  and are listed with the hint `product edit --by <id> --depends-on <ids>`. An unknown id or a `done`
  feature exits 1; a second call returns `already_cancelled` (exit 0). Nothing is written in these cases.
- `product cancel --milestone <m-slug> --reason <text>` (spec 034) sets a milestone `cancelled` in
  `ROADMAP.md` and `index.json`; the module ROADMAP shows it as cancelled and `NEXT.md` no
  longer lists it. `--reason` is mandatory and `--milestone` is mutually exclusive with `--by`. Checks run in order: flags, unknown id, already cancelled
  (`already_cancelled`, exit 0), `done` milestone, then any non-terminal feature (listed); every
  refusal exits 1 and writes nothing. One changelog line `milestone '<m-slug>' cancelled — <reason>`.
  `milestones[].status` in the frontmatter is authoritative; `markers --set` and `add-feature`
  refuse a cancelled milestone, and `add-milestone --status` accepts only planned|in-progress|done.
- `product edit --by <feature-id> --depends-on <ids>` replaces `depends_on` (an empty value clears it) in
  `ROADMAP.md` and `feature.md`; `product edit --milestone <m-slug> --target <YYYY-MM|null>` replaces the
  milestone `target`. Unknown ids, self-dependency, cycles and a bad target exit 1; identical values return
  `unchanged` (exit 0). Nothing is written in these cases.
- `product edit --by <feature-id> --title <text>` replaces the feature `title` in `ROADMAP.md`, the
  regenerated `index.json` / `NEXT.md` / module views and, when it exists, the `feature.md` frontmatter
  (the body is never touched). It refuses (exit 1, nothing written) an empty value, leading or trailing
  whitespace, a line break or other control character (U+0000-U+001F, U+007F-U+009F, U+2028, U+2029), a value that does not read
  back as the same string through the frontmatter serializer/parser (`null`, `true`, `false`, `123`) and any
  mix with `--depends-on`, `--milestone` or `--target`, a value that starts with `--` (it looks like a
  flag, a value was probably forgotten) and extra arguments after the value (quote a multi-word title).
  There is no length cap. The changelog line reads
  `feature '<id>' title set to <JSON-quoted title> — via product edit`.
- `product edit --by <feature-id> --spec-path|--plan-path <p|null>` sets one path field per call (`null` clears
  it) in `ROADMAP.md`, `index.json`, `NEXT.md`, the module views and, when it exists, `feature.md`. The value is
  a vault-relative path. It refuses (exit 1, nothing written) an empty value, leading or trailing whitespace, a
  control character or line separator, a leading `--`, more than 512 characters, a backslash, a URL scheme, a
  drive letter, a leading `~`, an absolute path, a `..` segment and a value that does not read back as the same
  text. `product feature-init --id <id> --spec-path|--plan-path` on an existing `feature.md` sets the same fields
  (both in one transaction). Every edit mode refuses unknown flags and extra arguments.
- Every edit mode takes `.product-stage.lock.json` and writes every output file in one all-or-nothing
  transaction with exactly one changelog line per call.

### Body structure

```markdown
# <Title>

> One-paragraph vision/goal.

## Milestones

### <Milestone title> <!-- entry: <m-slug> -->
Status: … · Target: …
Goal: 1-2 sentences.

**Features:**
- [x]/[~]/[ ] **<id>** — <title>: <1-sentence goal> (depends on: …)
  ([x]=done, [~]=in-flight, [ ]=planned)

## In-flight features
(section rendered from reservations when present; "none" otherwise)

## Changelog
- **YYYY-MM-DD** — <what changed> — <why>

## Appendix — migrated details
(optional; see §4)
```

Rules:
- `<!-- entry: <slug> -->` markers on every milestone, and optionally per feature — this is the
  roadmap-linkage convention already live in `a1-roadmap`.
- The Changelog's first entry documents the migration itself (when the file was adopted/migrated
  from a prior format).

## 2. `docs/product/features/<###>-<slug>/` — directory contract (FR-004)

Each in-flight or planned feature that has a formal spec/plan gets its own directory:

```
docs/product/features/<###>-<slug>/
├── feature.md      # required — frontmatter + body, see below
├── spec.md         # optional — full specification
└── plan.md         # optional — wave plan
```

- `<###>-<slug>` MUST match the feature's `id` in `ROADMAP.md` `features[]` exactly (same
  3-digit sequence + kebab-slug).
- Features without a directory are still valid — the directory is created once a feature gets
  a formal spec/plan (see FR-015/FR-017 for the on-touch creation rule; out of scope here).

### `feature.md` frontmatter contract

Required fields, English-only:

```yaml
---
id: <###-feature-slug>            # matches ROADMAP.md features[].id and the directory name
project: <slug>                   # matches ROADMAP.md project
milestone: <m-slug>               # matches ROADMAP.md milestones[].id
title: <short>                    # human title
status: done|in-flight|planned|cancelled
stage: null|started|complete|review|verify|merge|origin-cleanup|done
depends_on: []                    # array of feature ids
started: YYYY-MM-DD | null
finished: YYYY-MM-DD | null
spec_path: <path> | null          # vault-relative path to the spec doc
plan_path: <path> | null          # vault-relative path to the wave-plan doc
schema_version: 1                 # int, current: 1
---

<body — English, human-readable feature summary>
```

`feature.md`'s `status`/`stage`/`depends_on`/`started`/`finished` MUST always mirror the same
feature's entry in `ROADMAP.md` `features[]` — they are two views of one fact, kept in sync by
the same atomic write (see Wave 2; out of scope for this schema document).

## 3. `docs/product/index.json` — manifest shape (FR-003)

`index.json` is a **generated, machine-owned** file (never hand-edited) that gives ProOrg and
other external readers a flat, single-file view of the whole roadmap without parsing Markdown
frontmatter. It is regenerated on every state-changing operation. Encoded formally in
`docs/product/index.schema.json` (JSON Schema draft 2020-12) — field names below are identical
to that schema.

```jsonc
{
  "schema_version": 1,
  "generated": "2026-07-10T12:00:00Z",   // ISO 8601 UTC timestamp of generation
  "project": {
    "id": "<slug>",
    "title": "<Product name>",
    "status": "active",                   // active | paused | done
    "profile": "kritis"                   // OPTIONAL (§10): absent when ROADMAP.md has no profile:
  },
  "milestones": [
    {
      "id": "<m-slug>",
      "title": "<short>",
      "status": "done",                   // done | in-progress | planned | cancelled
      "target": "2026-09"                 // YYYY-MM or null
    }
  ],
  "features": [
    {
      "id": "<###-feature-slug>",
      "milestone": "<m-slug>",
      "title": "<short>",
      "status": "in-flight",              // done | in-flight | planned | cancelled
      "stage": "review",                  // null | started|complete|review|verify|merge|origin-cleanup|done
      "depends_on": ["<other-feature-id>"],
      "started": "2026-07-01",            // YYYY-MM-DD or null
      "finished": null,                   // YYYY-MM-DD or null
      "spec_path": "project/<slug>/spec/012-foo.md",  // vault-relative, or null
      "plan_path": "project/<slug>/plans/012-foo-wave-plan.md"   // vault-relative, or null
    }
  ],
  "next": "<feature-id>",                 // recommended next feature id, or null
  "cursor": "<feature-id>",               // pagination/resume cursor for consumers walking the
                                           // feature list incrementally; same id space as `next`,
                                           // may differ from it (next = recommendation, cursor =
                                           // resume position); null when there is nothing to resume.
  "vision": {                              // v1.1, OPTIONAL (FR-014): null when VISION.md is absent
    "path": "docs/product/VISION.md",
    "updated": "2026-07-13",
    "pillars": [
      { "id": "reliability", "title": "Reliability", "summary": "The product never loses user data." }
    ]
  },
  "audits": [                              // v1.1, OPTIONAL (FR-015): [] when no audits/*.md exist
    {
      "path": "docs/product/audits/2026-07-13-general.md",
      "date": "2026-07-13",
      "focus": "general",
      "verdict": "beta-ready, 1 open finding",
      "counts": { "blocker": 0, "major": 1, "minor": 0 },
      "open": 1,                           // derived: count of findings[] with status "open"
      "fixed": 0,                          // derived: count of findings[] with status "fixed"
      "last_validated": "2026-07-13"
    }
  ]
}
```

Field-by-field mapping to §1/§2/§6/§7:
- `project.*` ← `ROADMAP.md` frontmatter `project`/`title`/`status`/`profile`. `profile` (§10)
  is OPTIONAL in `index.schema.json` — present only when ROADMAP.md frontmatter carries
  the key, absent entirely otherwise (byte-identical output without it, FR-008).
- `milestones[]` ← `ROADMAP.md` frontmatter `milestones[]`, verbatim.
- `features[]` ← `ROADMAP.md` frontmatter `features[]`, verbatim, with `spec_path`/`plan_path`
  filled from the corresponding `features/<###>-<slug>/feature.md` frontmatter when present.
- `next` ← `ROADMAP.md` frontmatter `next`.
- `cursor` ← generator-owned; not stored in `ROADMAP.md` frontmatter (derived at generation
  time from the in-flight feature list — first not-yet-`done` feature in dependency order).
- `generated` / `schema_version` ← generator-owned metadata, not mirrored from ROADMAP.md.
- `vision` ← `VISION.md` frontmatter `path`/`updated`/`pillars[]` (§6), or `null` when the file
  is absent (FR-014). This key is OPTIONAL in `index.schema.json` — it is always emitted by the
  CLI (null or populated), but a hand-authored/legacy v1-only document that omits it entirely
  is still schema-valid (FR-016).
- `audits[]` ← one entry per `docs/product/audits/<date>-<focus>.md` file (§7), or `[]` when
  none exist (FR-015). `open`/`fixed` are derived counts computed from that file's
  `findings[].status` — only `open` and `fixed` findings count toward this split; `obsolete`/
  `accepted` findings count toward neither (they still contribute to the file's own `counts`
  severity totals, which are mirrored verbatim, not derived). This key is likewise OPTIONAL in
  `index.schema.json` for the same v1-only-document reason as `vision` above.

## 4. Appendix convention (FR-022)

When migrating or authoring content that does not map to any field in this schema (e.g. story
points, historical phase numbers, freeform architecture notes from a legacy roadmap format),
it MUST be preserved — never silently dropped — under a body section:

```markdown
## Appendix — migrated details

<verbatim or lightly-reformatted content that has no home in the schema above>
```

This section is optional (omit it if there is nothing un-mappable) but when present it is the
single sink for such content — do not scatter un-mappable content elsewhere in the body.

## 5. Fixture validation (2026-07-10)

Validated against this finalized contract:

| Fixture | Result |
|---|---|
| `docs/product/ROADMAP.md` (this repo, a1-specforge) | Conforms. Has `## Changelog`, `## Appendix — migrated details`, `next: null`. |
| `/Users/rob/code/niimo/docs/product/ROADMAP.md` | Conforms. Has `## Changelog`, `## Appendix — migrated details`, `next: 007-gate-open-decisions`. |
| `/Users/rob/code/n3ural-platform/docs/product/ROADMAP.md` | Conforms. Has `## Changelog`, `## Appendix — migrated details`, `next: 009-dsgvo-contract-package`. |

No field drift found — all three fixtures already carry `schema_version`, `type`, `project`,
`title`, `status`, `updated`, `source`, `milestones[]`, `features[]` (with `id`, `milestone`,
`title`, `status`, `stage`, `depends_on`, `started`, `finished`), and `next`, matching §1
exactly. None of the three yet has a `features/<###>-<slug>/` directory or `spec_path`/
`plan_path` populated in frontmatter — both are optional per §1/§2, so this is not drift; it is
expected until a feature gets a formal spec/plan (Wave 4, FR-015, on-touch creation).

## 6. `docs/product/VISION.md` — frontmatter contract (v1.1, FR-001/FR-002)

File: `docs/product/VISION.md` in the project repo (optional — see Edge Cases below).
Frontmatter = machine contract (mission + machine-readable pillars), body = free-form vision
narrative. Every frontmatter field below is required whenever the file exists.

```yaml
---
schema_version: 1                # int, single lockstep docs/product schema version, current: 1
type: vision                     # const "vision"
project: <slug>                  # kebab-case, matches ROADMAP.md frontmatter `project`
title: <Product name — Vision>   # human title, English
updated: YYYY-MM-DD               # last-write date, ISO 8601
pillars:                          # REQUIRED non-empty array — at least one pillar
  - id: <slug>                    # stable kebab-case slug
    title: <short>                # human title, English
    summary: <one sentence>       # human summary, English
---

<body — free-form vision narrative, English (FR-016)>
```

Rules:
- `pillars[]` is the machine-readable part a consumer (e.g. Pro Orc) renders as cards without
  parsing the body prose. **`pillars[]` MUST be present and non-empty whenever `VISION.md`
  exists** — an empty array (`pillars: []`) or an omitted `pillars` key is INVALID (FR-001).
  A vision without at least one structured pillar isn't machine-renderable, which is the whole
  point of the field (see the spec's 2026-07-13 clarification overriding the original
  "optional pillars" proposal).
- Frontmatter is machine-owned (CLI writers: `vision-init`/`vision-touch`, Wave 3); the body is
  human-owned prose, same split as `ROADMAP.md`.
- `schema_version` here is the SAME single version space as `ROADMAP.md`'s `schema_version`
  (see the top of this document) — not an independently-versioned vision-schema.

**Edge case (FR-002):** `VISION.md` is entirely optional. Its absence is valid under schema
v1.1 and MUST NOT cause `product validate` or any other CLI command to fail for a project that
has not created one — `docs/product/` with only a v1 `ROADMAP.md` (no `VISION.md`, no
`audits/`) remains fully valid.

## 7. `docs/product/audits/<YYYY-MM-DD>-<focus>.md` — frontmatter contract (v1.1, FR-005/FR-006)

Directory: `docs/product/audits/` (optional — see Edge Cases below). One file per completed
a1-analyze run that a project owner chooses to publish into the product layer (append-only
history — a second analyze-run creates a second file, never overwrites the first; see Wave 4,
FR-007/FR-008). Filename encodes the analysis date and focus: `<YYYY-MM-DD>-<focus>.md`.

```yaml
---
schema_version: 1                # int, single lockstep docs/product schema version, current: 1
type: audit                      # const "audit"
project: <slug>                  # kebab-case, matches ROADMAP.md frontmatter `project`
focus: general|security|architecture|quality|onboarding   # analysis focus/lane
date: YYYY-MM-DD                  # date the source analysis was produced
source: <string>                  # provenance, e.g. path to the canonical analysis in the
                                   # learning store / vault
verdict: <string>                  # one line, e.g. "beta-ready, 5 launch blockers"
counts: { blocker: <int>, major: <int>, minor: <int> }   # inline flow mapping, all 3 keys required
findings:                          # REQUIRED array; MAY be empty (a zero-findings analysis is
                                    # still a valid, publishable audit — FR-007 edge case)
  - id: F-0NN                      # stable finding id, matches the source analysis
    severity: BLOCKER|MAJOR|MINOR  # matches the source analysis severity vocabulary
    category: <short>              # human category label, English
    status: open|fixed|obsolete|accepted   # finding lifecycle, see below
    fixed_commit: <sha> | null     # commit that resolved the finding, or null
    feature: <roadmap-feature-id> | null   # join to ROADMAP.md features[].id, or null
last_validated: YYYY-MM-DD         # date findings were last re-checked against the codebase
---

<body — executive summary, cross-cutting patterns, validation notes; English (FR-016)>
```

Rules:
- `counts` is an inline flow-mapping (single YAML line, `{ blocker: N, major: N, minor: N }`)
  — all three keys (`blocker`/`major`/`minor`) are required integers; this is the one field in
  the whole `docs/product/` contract that uses inline-flow syntax instead of a block list,
  because it is always a fixed 3-key summary, never a growable collection.
- `findings[].status` MUST be exactly one of `open`, `fixed`, `obsolete`, `accepted` — all four
  values ship in v1.1 from the start (the spec's 2026-07-13 clarification: `accepted`
  represents a real, common won't-fix triage outcome). Any other value is INVALID
  (`product validate` reports an invalid-status error, FR-006).
- `findings[].feature`, when non-null, is the join to `ROADMAP.md` `features[].id` — this is
  the machine-readable twin of the niimo 023-053 manual mirroring (Wave 5's `audit-mirror`
  reproduces it via CLI); `product validate` cross-checks this reference exists and fails
  validation if it does not (Wave 2, FR-018 — implemented in `cmdProductValidate`).
- A missing required field (`verdict`, `counts`, `findings`, `last_validated`, etc.) is
  INVALID — `product validate` reports the same class of error (missing required field, wrong
  type) for audit files as it already does for `ROADMAP.md`/`feature.md` (FR-017).
- `schema_version` here is the SAME single version space as `ROADMAP.md`'s `schema_version`
  (see the top of this document) — not an independently-versioned audit-schema.

**Edge case (FR-002 parity):** the `audits/` directory is entirely optional. Its absence (or
presence with zero files) is valid under schema v1.1 and MUST NOT cause `product validate` or
any other CLI command to fail for a project that has not published an audit yet.

## 8. Modules (v1.2)

Optional module dimension. A milestone acts as the Epic of one module; the generator derives
per-module views and a per-module cursor from the single `ROADMAP.md`. `schema_version` stays
`1`; every addition is an optional key (same precedent as v1.1).

**ROADMAP.md frontmatter**
- `milestones[].module` (optional): kebab-case slug. A feature belongs to the module of its
  milestone; it lives in exactly one module.
- `modules:` (optional, top-level, emitted directly before `milestones`): list of kebab-case
  slugs. When present, every `module:` value MUST be a member (the project's own list only).
  When absent, any kebab-case `module:` value is accepted. A module is *in use* when at
  least one milestone carries it.
- `module: null` and `module: ""` are validator errors (`must be kebab-case slug`); the
  generator itself treats both as "no module" (the milestone is unassigned), so a hand-edited
  file never crashes it before `product validate` reports the error.
- Every `product` command that rewrites the frontmatter keeps both keys unchanged.
  `product import` never writes either key.

**Generated views** (only for modules in use; machine-owned, never hand-edited, header
`<!-- generated file — do not hand-edit. ... -->`)
- `docs/product/modules/<module>/ROADMAP.md`: one `## <milestone-id> — <title>` section per
  milestone of the module with a feature table.
- `docs/product/modules/<module>/NEXT.md`: in-flight features of the module and the module
  cursor (first open feature in roadmap order whose `depends_on` are all done; a dependency in
  another module counts as unmet until done).
- Project `NEXT.md` gains `## Next per module` and `## Unassigned milestones`.
- Cleanup of modules no longer in use runs in the same transaction but deletes ONLY the
  generator's own files: a `ROADMAP.md` / `NEXT.md` whose content starts with the module title
  line + the generated header (name checked first; only that prefix is read). A stale directory
  is removed once it is empty; any other entry (foreign files, symbolic links, unreadable
  entries) is left in place. With a module in use each such entry is reported once with a
  `warning:` line on stderr (the command continues); with no module in use they stay
  silently.
- Safety, module in use: `modules/` or an in-use module directory that is a symbolic link, not a
  directory, resolves outside `docs/product/`, or collides by case with another entry (a
  differently spelled name that is not the same directory) aborts the command with a non-zero
  exit and nothing written. Every write target that is itself a symbolic link, or whose parent
  resolves outside `docs/product/`, aborts the transaction before any write.
- Safety, no module in use (FR-005 has priority): never an abort because of `modules/`. A
  symbolic-link or non-directory `modules/` yields one warning and is skipped entirely (nothing
  read through it, written or deleted). `modules/` is removed only when empty and no module is
  in use, so a project without modules keeps a non-empty foreign `modules/` untouched.
- When no module is in use, `index.json` and `NEXT.md` are byte-identical to v1.1 output.

**`index.json` additions** (only when at least one module is in use; otherwise neither key appears)
```jsonc
{
  "milestones": [
    { "id": "<m-slug>", "title": "<short>", "status": "planned", "target": "2026-09",
      "module": "<module>" }                 // slug, or null for an untagged milestone
  ],
  "modules": [                               // modules:-list order, else first appearance
    { "id": "<module>", "milestones": ["<m-slug>"], "cursor": "<feature-id>" }   // cursor or null
  ]
}
```
`index.schema.json` mirrors this: `$defs/milestone.module` (`string|null`, slug pattern) and the
top-level `modules` array (`additionalProperties: false`, required `id`, `milestones`, `cursor`).
`product status` exposes `module` per milestone exactly as in the frontmatter and, when a
module is in use, the same top-level `modules` array.

**`product add-milestone --module <slug>`** validates the slug and the `modules:` membership
before any write; on failure it exits 1 naming the value and writes nothing.

**Validator messages** (`product validate`)
- error: `milestones[<i>].module: must be kebab-case slug, got "<value>"`
- error: `milestones[<i>].module: milestone '<id>' has module '<value>' which is not in modules`
- error: `modules[<i>]: must be kebab-case slug, got "<value>"`
- warning (valid stays true): `milestones[<i>].module: milestone '<id>' has no module; it appears only under "Unassigned milestones" in NEXT.md`
- warning: `modules: list present but no milestone has a module`

## 9. Vault mirror (spec 010)

> Prose only — no schema change. Section 8 holds the modules contract, so the mirror
> section is numbered 9. The sets below are defined in `_shared/lib/vault-contract.cjs`
> (`PRODUCT_MIRROR_SET`, `PHASES_MIRROR_SET`, `MIRROR_EXCLUDES`) and nowhere else;
> `a1-tools schema export --json` prints them under `mirror`.

When an external vault is configured (`A1_VAULT_ROOT`), the files of this directory are copied
**one-way, verbatim** into `<vault>/project/<slug>/product/`. `<slug>` is the `project:` field
of `ROADMAP.md`. The repo stays canonical: nothing reads the copy back, and an edit made in the
vault is overwritten by the next mirror. Each file is written to a random temp name and renamed
over the target, so a reader never sees a half-written file.

**Mirrored path set.**

| Source (repo) | Target (vault) |
|---|---|
| `docs/product/ROADMAP.md`, `VISION.md`, `NEXT.md`, `index.json` | `project/<slug>/product/<same name>` |
| `docs/product/features/**`, `docs/product/audits/**` | `project/<slug>/product/features/**`, `…/audits/**` |
| `.a1/phases/<phase>/GOAL.md`, `PLAN.md`, `STATUS.md`, `VERIFICATION.md` | `project/<slug>/phases/<phase>/<same name>` |
| `.a1/RESEARCH.md` | `project/<slug>/phases/RESEARCH.md` |

**Exclusions**, matched by basename wherever they occur: `reservations.json`,
`.product-stage.lock.json`, `*.lock*`, `*.tmp*`, `observations.jsonl`. Anything else under
`docs/product/` or `.a1/` that the set does not name (for example a phase's `MAP.md` or
`AUDIT.md`) is not mirrored either. Sources absent from the repo are skipped, not reported
as errors. A source that is a symbolic link, or that resolves outside `docs/product/` or `.a1/`, is
refused with one stderr line and never copied. The hub note `project/<slug>.md` and
sync-conflict copies are never written or deleted.

**The `vault_mirror` result key.** Fourteen product-mutating commands mirror the **product set
only**, after their repo write and before their lock is released: `init`, `add-milestone`,
`add-feature`, `stage`, `cancel`, `edit`, `markers --set`, `changelog`, `feature-init`, `vision-init`,
`vision-touch`, `audit-publish`, `audit-set` and `audit-mirror`. (`product import` does not
mirror; run `vault sync` afterwards.) Each adds one key to its JSON result:

```json
"vault_mirror": { "status": "ok", "files": 3 }
"vault_mirror": { "status": "skipped", "files": 0, "reason": "vault root does not exist: /path" }
```

- `status: "ok"`: the mirror ran. `files` counts files added or updated; unchanged files are
  not counted.
- `status: "skipped"`: the mirror did not run. `reason` names why: the vault root is missing,
  not a directory or not writable; this host may not write the project (its hub note
  `project/<slug>.md` declares another `a1_writer_host`, or — for a hub without the key —
  `A1_VAULT_WRITER_HOST` names another host; this host's id is `A1_HOST_ID`, else the lowercased
  `os.hostname()`), or the declaration is unreadable; `ROADMAP.md` has no usable `project:` (or
  one that is not a valid project slug); `--dir` is not a `<repo>/docs/product` folder. The command also prints
  exactly one `[a1-tools] vault mirror skipped: <reason>` line to stderr. Neither the repo
  write nor the exit code changes.
- **Key absent**: `A1_VAULT_ROOT` is unset. Without a configured vault the output is
  byte-identical to the release before spec 010, so no `inactive` value is emitted
  (`EMIT_INACTIVE_RESULT = false` in `vault-mirror.cjs`).

The phases set is not mirrored by product commands. It is written by `a1-tools vault sync
<slug> --phases`, which the `a1-plan` audit and the `a1-execute` execute and verify workflows
call after writing `.a1/phases/`. `vault sync` without a set flag mirrors both sets, and
`vault status` reports drift between repo and vault.

**Writer host (environment).** With two hosts on one synced vault, only a project's writer host
mirrors it (spec 010, amended 2026-09-28). The writer is the frontmatter key
`a1_writer_host: <host id>` of the vault hub note `project/<slug>.md` — never a file in this
directory, so no branch can change it. A host's id is `A1_HOST_ID` (set in a host-local file,
permanent), else the lowercased `os.hostname()`. Fallback rule: a hub without the key uses
`A1_VAULT_WRITER_HOST` as a rollout aid; with neither, the project is `undeclared` and every host
mirrors; a hub whose key cannot be read (or a project folder without a hub) blocks every host.
`a1-tools vault writer --json` lists the resolved writer of every project, and
`a1-tools vault writer <slug> --set <id>` on the current writer hands a project over.

## 10. Profile (spec 006-specforge-kritis-profile)

Optional project-level flag. The fail-closed resolution mechanism (precedence, unknown-value
behaviour, the `isolation` field) lives in `docs/adr/2026-10-28-optional-profile-lane.md`
section 3 and `_shared/lib/profile-resolve.cjs` — this section only fixes the two places the
profile is *stored*, not how a run resolves it. `schema_version` stays `1`; this is an optional
key (same precedent as v1.1/v1.2).

**ROADMAP.md frontmatter**
- `profile` (optional, top-level, right after `status`): one of `["kritis"]` (frozen set — no
  other value is accepted). Absence means no profile; a value outside the enum is a
  `product validate` error (`profile: must be one of kritis, got "<value>"`), never silently
  dropped or coerced.

**`index.json` addition** (only when ROADMAP.md frontmatter carries the key; otherwise absent)
```jsonc
{
  "project": {
    "id": "<slug>", "title": "<Product name>", "status": "active",
    "profile": "kritis"
  }
}
```
`index.schema.json` mirrors this: `project.profile` (`enum: ["kritis"]`), OPTIONAL — not in
`project`'s `required` list, so a project with no profile produces a `project` object identical
to schema v1.2 (FR-008: byte-identical no-profile output).

**Constitution marker** (an independent, lower-precedence source — not stored in `docs/product/`
at all): the vault constitution body carries the line `a1-profile: kritis`, and
`constitution write-mirror` carries it verbatim to `<repo>/constitution.md`. See
`_shared/profiles/kritis/constitution-addendum.md` for the regulatory frame this marker lets a
project declare.

**Spec frontmatter** (the highest-precedence source after the `--profile` CLI flag): a spec's
own `profile: kritis` key, written by `a1-tools profile set --spec <path> kritis` and read by
`a1-tools profile resolve`. Not part of the `docs/product/` schema — see the spec frontmatter
contract (`_shared/lib/spec.cjs`) for its key order.

# Review round 1, Wave 4 (lane parser): class "scanner-vs-renderer divergence"

Reviewers: Reinhard and Samuel. Class: parseBody answers `ok` although the reader (GitHub, CommonMark) sees two
Review-Verlauf blocks or none (threat T3: never first-wins or last-wins).

Reader view = `markdown-it-py` 3.0.0 (preset `commonmark`), present inside the hull; counted as H2 headings whose
text is "review-verlauf" (case-insensitive). The check file asserts at test time that every hard-coded reader view
equals the markdown-it-py count (skips cleanly when python3 or the module is absent). "before" = scanner at head
c6ea784 (same bodies, measured by `git archive HEAD` in the hull). "after" = this commit.
WRONG = scanner said `ok` while the reader count is not 1.

Counter-test per form: `_test-fixtures/a1-review-verlauf/verlauf-class-checks.cjs`, test id `CLASS-<form>`.
Class size: 73 forms (28 were WRONG before, 0 after). The invariant "ok only if reader count is 1" is also asserted
over the whole corpus (`CLASS-SPLIT-OK-ONLY-IF-ONE`).

## Rule (fail closed instead of mimicking CommonMark)

The scanner models a small core exactly (LF/CRLF lines, column-0 `## Review-Verlauf`, backtick and tilde fences with
CommonMark open/close rules, comments that start a line at column 0-3 or close on their line) and MARKS every
construct outside it (`marks`: bom, cr, ctrl, comment_inline, comment_short, html_raw, html_block, container_fence,
fence_dedent, unterminated). It also reports `lookalike` (a heading or `a1-verlauf` fence that a reader shows as the
block but that is not the exact line). parseBody: lookalike, or any mark next to a candidate or stray fence, gives
`{ok:false, reason:'ambiguous_markup'}` (no detail, no body text). No candidate and no lookalike stays `missing`.
spliceBody refuses on any mark or lookalike (even without a candidate: an open comment or fence would hide the
appended block), refuses a non-string blockText (`malformed/model`), and verifies its own output: the result must
scan as exactly one candidate with no mark, no lookalike, no stray fence.

## Table: form | reader view | before | after

| form | reader | before | after |
|---|---|---|---|
| PLAIN | 1 | ok | ok |
| CRLF | 1 | ok | ok |
| COMMENT-LINE-START | 1 | ok | ok |
| COMMENT-AFTER | 1 | ok | ok |
| COMMENT-MULTILINE | 1 | ok | ok |
| COMMENT-INLINE-CLOSED | 1 | ok | ok |
| COMMENT-COL3 | 1 | ok | ok |
| COMMENT-EMPTY-CLOSED (`<!---->`) | 1 | ok | ok |
| FENCE-BEFORE | 1 | ok | ok |
| TILDE-BEFORE | 1 | ok | ok |
| TILDE-BTICK-INFO | 1 | ok | ok |
| TABLE-LIST-LINK | 1 | ok | ok |
| DETAILS-BLANK | 1 | ok | ok |
| DOCTYPE | 1 | ok | ok |
| LIST-FENCE-CLOSED | 1 | ok | ok |
| INDENTED-CODE-AFTER | 1 | ok | ok |
| FENCE4-HIDES-OTHER | 1 | ok | ok |
| COMMENT-IN-FENCE | 1 | ok | ok |
| FENCE-IN-COMMENT | 1 | ok | ok |
| BTICK-INFO-NOT-A-FENCE | 1 | ok | ok |
| H3-AFTER | 1 | ok | ok |
| NEL-BEFORE-HASHES (U+0085 is no line end) | 1 | ok | ok |
| LS-IN-PROSE (U+2028 is no line end) | 1 | ok | ok |
| BOM-BEFORE-BLOCK | 0 | stray_fence (misleading) | ambiguous_markup |
| BOM-ONLY-ELSEWHERE-OK | 1 | ok | ok |
| COMMENT-EMPTY-A (`<!-->`) | 2 | WRONG ok | ambiguous_markup |
| COMMENT-EMPTY-B (`<!--->`) | 2 | WRONG ok | ambiguous_markup |
| COMMENT-IN-INLINE-CODE | 2 | WRONG ok | ambiguous_markup |
| COMMENT-IN-PROSE | 2 | WRONG ok | ambiguous_markup |
| COMMENT-INLINE-CLOSES-LATER | 2 | WRONG ok | ambiguous_markup |
| DASHES-BEFORE-OPEN (`--> <!-- x`) | 2 | WRONG ok | ambiguous_markup |
| COMMENT-AT-COL4 | 1 | missing | missing |
| COMMENT-AT-COL4-BLOCK-BEFORE | 1 | ok | ambiguous_markup (stricter) |
| COMMENT-REOPENED | 1 | missing | missing |
| LONE-CR-LINES | 2 | WRONG ok | ambiguous_markup |
| CR-BEFORE-FENCE | 0 | WRONG ok | ambiguous_markup |
| CR-ONLY | 1 | missing | ambiguous_markup |
| VT-BEFORE-HEADING | 1 | ok | ambiguous_markup (stricter) |
| FF-LINE | 1 | ok | ambiguous_markup (stricter) |
| COMMENT-OPEN-EOF | 1 | ok | ambiguous_markup (stricter) |
| FENCE-OPEN-EOF | 1 | ok | ambiguous_markup (stricter) |
| FENCE-SWALLOWS-BLOCK | 0 | missing | missing |
| CLOSE-TAIL-DOES-NOT-CLOSE | 0 | missing | missing |
| HEADING-TRAILING-SPACE | 2 | WRONG ok | ambiguous_markup |
| HEADING-LEADING-1 | 2 | WRONG ok | ambiguous_markup |
| HEADING-LEADING-3 | 2 | WRONG ok | ambiguous_markup |
| HEADING-CLOSING-HASHES | 2 | WRONG ok | ambiguous_markup |
| HEADING-LOWERCASE | 2 | WRONG ok | ambiguous_markup |
| HEADING-ENTITY (`&#86;`) | 2 | WRONG ok | ambiguous_markup |
| HEADING-ENTITY-HEX (`&#x56;`) | 2 | WRONG ok | ambiguous_markup |
| HEADING-TAGS | 2 | WRONG ok | ambiguous_markup |
| HEADING-BACKSLASH | 2 | WRONG ok | ambiguous_markup |
| HEADING-SETEXT | 2 | WRONG ok | ambiguous_markup |
| HEADING-TAB-INDENT | 1 | ok | ambiguous_markup (stricter) |
| HEADING-CODE-BLOCK (4 spaces) | 1 | ok | ambiguous_markup (stricter) |
| HEADING-IN-LIST | 2 | WRONG ok | ambiguous_markup |
| HEADING-IN-QUOTE | 2 | WRONG ok | ambiguous_markup |
| HTML-PRE | 0 | WRONG ok | ambiguous_markup |
| HTML-SCRIPT | 0 | WRONG ok | ambiguous_markup |
| HTML-STYLE | 0 | WRONG ok | ambiguous_markup |
| HTML-TEXTAREA | 0 | WRONG ok | ambiguous_markup |
| HTML-DIV-NO-BLANK (type 6, no blank line) | 0 | WRONG ok | ambiguous_markup |
| HTML-PI-OPEN (`<?php`, type 3) | 0 | WRONG ok | ambiguous_markup |
| LIST-FENCE-DEDENT | 2 | WRONG ok | ambiguous_markup |
| LIST-MARKER-FENCE (`- ```) | 2 | WRONG ok | ambiguous_markup |
| QUOTE-FENCE | 1 | ok | ambiguous_markup (stricter) |
| DUP | 2 | duplicate_block | duplicate_block |
| LINK-REF-TITLE | 2 | duplicate_block | duplicate_block |
| STRAY-FENCE | 1 | stray_fence | stray_fence |
| STRAY-FENCE-WITH-INFO-TAIL | 1 | ok | stray_fence |
| OWNED-WINDOW | 1 | stray_fence | stray_fence |
| NO-BLOCK | 0 | missing | missing |
| EMPTY | 0 | missing | missing |

Also covered, not as corpus rows: scan.unterminated is now read (`CLASS-UNTERMINATED-USED`); BOM handling
(`CLASS-BOM-IS-MARKED`); splice read-back over 21 bodies with markdown-it-py check of the output
(`CLASS-SPLICE-READS-BACK-AS-ONE`, `CLASS-SPLICE-REFUSES-OPEN-AND-AMBIGUOUS`); linear time of the new helpers
(`CLASS-LINEAR`, 7 adversarial bodies, all < 30 ms).

## Decisions

- compareBlocks keeps `field: 'legacy'`. The plan text for Wave 5 (evidence/wave-4.md, line "compareBlocks may return
  field: legacy in addition to rounds, rows, decisions") names it, and the header has a `legacy=` field of its own;
  reporting it as `rounds` would hide which header field differs. Pinned by `CLASS-COMPARE-FIELD-LEGACY`.
- BOM: markdown-it-py keeps a leading U+FEFF as text (the first line is then no heading), so a reader may see zero
  blocks where the scanner sees one. One leading BOM is dropped from the scanner lines AND marked (`bom`): a body with
  a BOM and a candidate is refused. "Strip or document" resolved as: refuse.
- Tilde fences stay modelled exactly (info string may hold a backtick), not refused: the corpus rows
  FENCE-BEFORE/TILDE-BEFORE/TILDE-BTICK-INFO/CLOSE-TAIL show scanner and reader agree.
- Heading lookalike rule: an H2 line (also behind quote or list prefixes, with any leading blanks) or a setext
  heading whose text, after dropping tags, decoding numeric entities and removing backslashes, holds both
  "review" and "verlauf" (case-insensitive). Over-refusal accepted: a human heading such as `## Review-Verlauf notes`
  is refused (fail closed, no body text in the answer).

## Spec text conflicts (vault spec untouched)

1. FR-012 allows `rounds` 1..99 in one place while FR-015 and the renderer carry `rounds=0` for a scope with no
   recorded round; the grammar here accepts 0..99 (rows then need round 1..rounds, so rounds=0 means rows=0).
2. "Trailing-space heading -> malformed" (T3 text) versus the earlier fixture expectation "missing": both are now
   superseded: a trailing-space heading is a lookalike and gives `ambiguous_markup`, neither malformed nor missing.
3. The spec lists four parse reasons (missing, duplicate_block, stray_fence, malformed); a fifth, `ambiguous_markup`,
   is added. Wave 5 consumers must map it to a refusal like the others.

## Round-limit decision: simplify

Decision (owner, review-round-limit gate): SIMPLIFY. Two rounds found the same class again (scanner view of Markdown
differs from CommonMark/GitHub); round 2 (Samuel) still found (A) a comment opener inside a list item or HTML block,
(B) heading lookalikes through inline markup (`## Re*view*-Verlauf`, `` Re`view`-Verlauf ``, setext), (C) a quadratic
scanner (`'<!-->'.repeat(80000)+'\n'+'<pre\n'.repeat(128000)`: 7 s at 1 MiB) and minors (`<h2>Review-Verlauf</h2>`,
non-ASCII lookalikes). The Markdown scanner is deleted; house precedent is the spec 055 count rule.

The rule (`_shared/lib/review-verlauf-scan.cjs`, header of `review-verlauf.cjs`):
- normalise the whole body in ONE linear pass: decode `&#NN;`, `&#xHH;` (up to 32 digits) and `&shy; &zwj; &zwnj;
  &ZeroWidthSpace;`, drop every character that is not an ASCII letter or digit, lower-case;
- N1 = count of `reviewverlauf`, N2 = count of `a1verlauf` (non-overlapping `indexOf`, linear);
- N1 = N2 = 0: `missing` (splice may append). N1 = N2 = 1 and the strict line scan finds the exact block (line
  `## Review-Verlauf` at column 0, one blank line, line `` ```a1-verlauf ``, first line of exactly three backticks;
  CRLF read as LF): the EXISTING grammar parses it (limits 32 KiB / 500 rows, ASCII inside, slug rules unchanged).
  Anything else: `{ok:false, reason:'ambiguous_markup', hint:'mention_once_use_Verlauf-Block'}`.
- Result: the reader can never see TWO blocks, because the raw text holds each name once. A block hidden from the reader
  (comment, pre, fence, HTML block) means the reader sees ZERO blocks, never a forged one.
- spliceBody: appends only at 0/0 (blank line, then the block); at 1/1 with the exact lines it replaces the block in
  place (as before); every other count is refused; the result must read back as exactly the block (1/1, exact lines,
  identical text); a non-string blockText is refused without throwing (`malformed/model`); idempotent.

Price (accepted by the owner): a PR text that mentions `Review-Verlauf` or `a1-verlauf` anywhere else, in prose, is
refused. Fallback word: write `Verlauf-Block` in prose. The refusal carries the fixed `hint` constant (exported as
`HINT`); it holds no body text.

Accepted residuals (named, not fixed):
- Non-ASCII homoglyph or ZWSP-character decoys: a heading made of non-ASCII look-alikes (`R` + Cyrillic e + `view`) is
  not counted (ZWSP, `&shy;`, entities ARE decoded or dropped and so counted). A visually identical second block built
  only from homoglyphs survives (tests `RESIDUAL-HOMOGLYPH-HEADING-ONLY`, `RESIDUAL-HOMOGLYPH-FULL-DECOY`: answer `ok`
  with the real block). It cannot forge machine data: the checker compares the parsed block byte for byte with the
  chain render.
- A heading decoy split by inline tags (`Re<b></b>view-Ver<b></b>lauf`) counts the tag letters and is not matched
  (`HEADING-TAGS`: `ok`, reader sees one block). A decoy block needs the `a1-verlauf` fence name, which is counted
  (`TAGSPLIT-WITH-FENCE`: refused). `<h2>Review-Verlauf</h2>` IS caught: the tag letters do not split the name
  (`ROUND2-H2-HTML`, `H2-HTML-ONLY`: refused).
- Numeric references without `;` (browser-only in raw HTML) are not decoded.
- PR bodies are capped by GitHub at about 65536 characters; the library cap is 1 MiB.

Before and after (lines):

| file | before | after |
|---|---|---|
| `_shared/lib/review-verlauf-scan.cjs` | 344 | 112 |
| `_shared/lib/review-verlauf.cjs` | 265 | 256 |
| `_test-fixtures/a1-review-verlauf/verlauf-class-checks.cjs` | 290 | 461 |
| `_test-fixtures/a1-review-verlauf/verlauf-parse-checks.cjs` | 419 | 475 |

Removed with the scanner: the marks, lookalike and stray-fence machinery; the reasons `duplicate_block` and `stray_fence`
(two names are one refusal; REASONS are now missing, ambiguous_markup, malformed). The details `heading`, `fence`,
`unterminated` are unreachable too: a body whose exact block lines are not found is `ambiguous_markup` (the grammar
cases that used them moved to `VP-GRAMMAR-NOT-LOCATED-*`).

Tests (tests first, RED against head 405fcae via `git archive` in one hull call, then green):
- `verlauf-parse-checks.cjs`: RED 87 passed / 35 failed at head; GREEN 122 passed / 0 failed. All grammar and limit cases
  kept; the 39 hostile bodies kept, each re-labelled in `manifest.json` with a `why` (ok 14, missing 1, ambiguous 15,
  malformed grammar details 9); `VP-LINEAR` budget now 100 ms.
- `verlauf-class-checks.cjs` (rewritten): RED 66 passed / 66 failed at head; GREEN 132 passed / 0 failed.
  101 corpus forms (the 73 of round 1 as inputs plus the round 2 inputs `ROUND2-A-DIV`, `ROUND2-A-LIST`,
  `ROUND2-B-EMPH`, `ROUND2-B-CODE`, `ROUND2-B-SETEXT`, `ROUND2-C-SMALL`, `ROUND2-H2-HTML`, entity, `&shy;`, `&zwj;`,
  `&zwnj;`, ZWSP forms, residual cases). Invariant: `ok` implies the reader view shows at most one block; the reader view
  is hard-coded and equals markdown-it-py 3.0.0 for all 101 forms (a reader block = an H2 reading as Review-Verlauf,
  tags dropped, followed before the next heading by a fence whose info reads as a1-verlauf).
- Differential fuzz: 6000 seeded bodies (LCG seed 62; mutation of a real block with `<!--`, `-->`, backticks, tildes, `>`,
  `-`, `*`, digits+`.`, spaces/tabs, `\r`, `<pre>`, `<div>`, `---`, `===`, `#`, `\`, `&#86;` and name fragments): ok 3135,
  missing 312, ambiguous_markup 2518, malformed 35. Self-consistency against an independent regex implementation of the
  count rule (0/0 missing, other than 1/1 ambiguous, ok implies 1/1); oracle: all 3135 accepted bodies and 3482 spliced
  bodies show at most one block to markdown-it-py.
- Linear time, 1 MiB bodies, budget 100 ms each for parse and splice: round 2 input C 10.9 / 22.6 ms; `reviewverlauf`
  repeated 9.9 / 10.3 ms; `&` and `&#` fragments 24.1 / 24.1 ms; 40-digit references 12.4 / 11.5 ms; `&shy;` 4.4 / 4.6 ms;
  one long line 8.6 / 8.9 ms; 58254 headings 10.1 / 10.0 ms; 524288 lines 10.5 / 12.7 ms. (Round 2 C was 7000 ms.)
- Unit mutants (real source compiled with the defect re-inserted, run inside the suite; each turns the named case red):
  COUNTER-OFF-BY-ONE (`s.review <= 2`) turns `H3-AFTER` red; ENTITY-DECODE-REMOVED turns `HEADING-ENTITY` red; DIGITS-STRIPPED
  turns `PLAIN` red; FENCE-COUNT-IGNORED (N2 not checked) turns `STRAY-FENCE` red; SPLICE-APPENDS-AT-ONE (with the read-back
  disabled, which otherwise masks it) turns `SPLICE-MENTION-ONCE` red; SPLICE-READBACK-REMOVED turns `SPLICE-NOT-A-BLOCK` red;
  LOCATOR-ACCEPTS-INDENTED-HEADING turns `HEADING-INDENTED-BLOCK` red. A baseline test asserts the real library has no red case.
- Neighbour suites in the hull: a1-feature-verify 381, a1-gates-lint 117, a1-ci-audit 1161, a1-disposition 397,
  a1-workflow-lint 129, a1-vault-fallback 24, a1-tmp-hygiene 84, `--check-groups` ok (78 suites), lint-tests
  `LINT-RAN files=629 class_count=0 new=0`, lint-prod-rm `findings=0`, unicode check 0 hits.

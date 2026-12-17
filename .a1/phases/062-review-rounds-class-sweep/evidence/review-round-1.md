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

'use strict';

// ---------------------------------------------------------------------------
// xprov — facade for `a1-tools xprov <sub>` (spec 009-cross-provider-review-gate,
// Wave 1; frozen afterwards).
//
// This module owns exactly four things and nothing else:
//   1. the dispatch table for all fourteen subcommands (lazy `require` per
//      module — a subcommand whose module has not shipped yet exits 2 with
//      `not implemented yet (planned wave N)`, which is what makes every later
//      wave's fixture part RED on its first run without touching the facade);
//   2. the shared constants every xprov module reads instead of hardcoding:
//      reason codes, the secret-pattern list, the instruction-marker list, the
//      two gate ids, the runner modes a1 is allowed to use;
//   3. the path helpers (xprov home, artifacts, snapshots, the VENDORED runner
//      resolved relative to this file — never from the Claude plugin cache —
//      and the dedicated CODEX_HOME);
//   4. the runner pin check (`checkRunnerPin`): the one place that decides
//      whether the vendored `runner.py` still matches `SHA256SUMS`. Fails
//      closed: an unreadable pin file is a mismatch, never a skip.
//
// Documented exception to the freeze (main, 2026-09-24): Wave 4 added the reason
// code `preflight_failed` to REASON_LIST — a constant, not a dispatch change.
// Wave 6b (FR-030, 2026-09-28) added the `allowlist` subcommand (propose and the
// human-only approve), two reasons, the reason_detail values and the allowlist
// constants — spec amendment, same kind of exception.
//
// Documented exception to the freeze (spec 027 slice 5, 2026-11-23): the `--help <topic>` branch of cmdXprov, a help dispatch, no subcommand change.
//
// The "not implemented yet (planned wave N)" branch below — like normalize's
// "filter module missing" and "gc skipped" branches — is kept ON PURPOSE after
// every wave shipped: it is the guard against a partial plugin installation (a
// missing or half-copied module must fail closed, never `pass`). The fixture
// suite exercises these branches on tree COPIES with the module removed.
//
// Pure at module load: no file I/O, no process I/O until a function is called.
// ---------------------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const OWNER_HOME = require('./xprov-owner-home.cjs');

// ---------- exit contract (house rule for every xprov subcommand) ----------
// stdout JSON is the machine contract; every human sentence goes to stderr.
const EXIT_PASS = 0;
const EXIT_FAIL = 1;
const EXIT_USAGE = 2;

// ---------- subcommand map: sub -> { module, export, wave } ----------
// Sole-writer rule from the wave plan: each module is written by exactly one
// wave. The facade only knows the file name and the exported command function.
const SUBCOMMANDS = Object.freeze({
  normalize: Object.freeze({ module: 'xprov-normalize.cjs', fn: 'cmdXprovNormalize', wave: 2 }),
  gc: Object.freeze({ module: 'xprov-artifacts.cjs', fn: 'cmdXprovGc', wave: 3 }),
  preflight: Object.freeze({ module: 'xprov-preflight.cjs', fn: 'cmdXprovPreflight', wave: 4 }),
  'init-home': Object.freeze({ module: 'xprov-preflight.cjs', fn: 'cmdXprovInitHome', wave: 4 }),
  // Audit F-001: read-only check of the hash chain of ~/.a1-xprov/egress-audit.jsonl.
  'egress-verify': Object.freeze({ module: 'xprov-egress-audit.cjs', fn: 'cmdXprovEgressVerify', wave: 4 }),
  'permit-check': Object.freeze({ module: 'xprov-permit.cjs', fn: 'cmdXprovPermitCheck', wave: 4 }),
  permit: Object.freeze({ module: 'xprov-permit.cjs', fn: 'cmdXprovPermit', wave: 4 }),
  // Read-only host-boundary prediction (bug 2026-10-28-handover-xprov-owner-store): the state a
  // FRESH host reaches for this repository, reported before a handover instead of at the merge.
  'handover-check': Object.freeze({ module: 'xprov-permit.cjs', fn: 'cmdXprovHandoverCheck', wave: 4 }),
  observe: Object.freeze({ module: 'xprov-observe.cjs', fn: 'cmdXprovObserve', wave: 4 }),
  snapshot: Object.freeze({ module: 'xprov-snapshot.cjs', fn: 'cmdXprovSnapshot', wave: 5 }),
  run: Object.freeze({ module: 'xprov-run.cjs', fn: 'cmdXprovRun', wave: 5 }),
  gate: Object.freeze({ module: 'xprov-gate.cjs', fn: 'cmdXprovGate', wave: 6 }),
  'load-check': Object.freeze({ module: 'xprov-gate.cjs', fn: 'cmdXprovLoadCheck', wave: 6 }),
  waive: Object.freeze({ module: 'xprov-gate.cjs', fn: 'cmdXprovWaive', wave: 6 }),
  allowlist: Object.freeze({ module: 'xprov-approve.cjs', fn: 'cmdXprovAllowlist', wave: '6b' }),
  // Spec 016 (wave 1): the modules ship in waves 2, 6 and 9. Until then the missing-module branch of cmdXprov fails closed (exit 2).
  consent: Object.freeze({ module: 'xprov-consent.cjs', fn: 'cmdXprovConsent', wave: 2 }),
  scope: Object.freeze({ module: 'xprov-scope.cjs', fn: 'cmdXprovScope', wave: 6 }),
  dispose: Object.freeze({ module: 'xprov-dispose.cjs', fn: 'cmdXprovDispose', wave: 9 }),
  // Spec 025 (wave 7): the design files a review still owes — selection only, not a gate (no registry row).
  'design-targets': Object.freeze({ module: 'xprov-design.cjs', fn: 'cmdXprovDesignTargets', wave: 7 }),
  // Spec 038 (wave 1, FR-012): the deterministic recommendation for the owner question; never a yes.
  recommend: Object.freeze({ module: 'xprov-recommend.cjs', fn: 'cmdXprovRecommend', wave: 1 }),
});
const SUBCOMMAND_NAMES = Object.freeze(Object.keys(SUBCOMMANDS));

// ---------- reason codes (stdout `reason` on exit 1) ----------
const REASON_LIST = Object.freeze([
  'runner_failed', 'malformed', 'wrong_mode', 'blocked', 'plan_changed', 'tripwire',
  'secret_in_snapshot', 'secret_in_output', 'quarantined', 'round_cap',
  'external_review_not_permitted', 'snapshot_failed', 'not_logged_in',
  'preflight_failed', // added Wave 4: preflight exit-1 without not_logged_in
  // Documented freeze exceptions (main, 2026-09-24), Wave 6 — constants, not dispatch changes:
  'plan_review_missing', // load-check: no plan-review-xprov pass entry matches the current PLAN.md sha (FR-003)
  // Wave 6b (FR-030): both map to `fail` before dispatch.
  'allowlist_invalid', // the anchor's allowlist is unreadable, off-schema, over the cap, owner-mismatched, not a separate commit or unapproved
  'allowlist_modified', // the reviewed range adds, changes, deletes or renames the allowlist
  // Wave 7 (2026-10-02, after the live smoke): the fresh per-run HOME is not a
  // 0700, user-owned, non-symlink, EMPTY dir right before the spawn — no spawn.
  'run_home_unsafe',
  // Spec 012 (Wave B): the permit record says `denied` (`not_applicable`, gate
  // verdict) or it and the owner's denial store disagree (fail closed).
  'external_review_denied',
  'external_review_denial_mismatch',
  // Spec 014 (Wave 1): the file says `allowed` but the owner's permit store (~/.a1-xprov/permits.json)
  // holds no matching entry (FR-002). The other two belong to the run binding (Wave 6) and are listed
  // here now so that wave does not touch this list.
  'external_review_permit_mismatch',
  'snapshot_not_scanned',
  'snapshot_changed_after_scan',
  // Spec 016 (wave 1): reason constants only; the behavior behind them ships in the named waves.
  'owner_home_mismatch', // $HOME differs from the OS user's home: no owner store is written, permit-check is not ok (FR-009)
  'codex_blocked_fallback', // wave 8: blocked twice, Reinhard-only
  'secret_declined', // wave 9: owner declined the allowlist question for a changed-line hit
  'pr_anchor_unavailable', // wave 10: the real target base (gh pr view / ls-remote) could not be resolved or fetched
  'pr_base_mismatch', // wave 10: --base is not the remote base the gate resolved itself
  'pr_merge_blocked', // wave 10, retired with the PR diff gate (spec 025 W3): kept so old log lines stay readable
  'codex_unavailable', // spec 025 W6 (FR-019): the Codex run itself failed (usage limit, transport, timeout) — verdict not_applicable, the pipeline continues Claude-only
  'owner_declined', // spec 028 W6 (FR-023): the owner answered yes to the decline question for one unrun plan-review target — nothing goes to Codex, accepted only through a1's marker
  // Spec 038 (wave 1): reason constants of the request-only default; the behavior behind them ships in waves 3 to 6.
  'codex_not_requested', // the gate has no claimed owner request for this repo, phase, gate and target hash: no spawn
  'request_not_confirmed', // the claim found no confirmed owner answer (marker missing, no or stale)
  'request_unverified', // the audit line of the request is not in the chain or belongs to another repo or action
  'request_target_changed', // the target hash of the request differs from the target at spawn
  'request_budget_spent', // the request already paid for its spawn budget
  'request_expired', // the request is older than its lifetime
]);
const REASONS = Object.freeze(Object.fromEntries(REASON_LIST.map((r) => [r, r])));

// ---------- verdicts the facade hands to the workflows ----------
const VERDICTS = Object.freeze({ PASS: 'pass', FAIL_WITH_FINDINGS: 'fail-with-findings', FAIL: 'fail' });
// Spec 012: the gate's verdict for a repository whose owner recorded `denied`.
// Kept OUT of VERDICTS on purpose: normalize and run only ever produce the
// three verdicts above, and the driver validates their output against that list.
const VERDICT_NOT_APPLICABLE = 'not_applicable';

// ---------- gate ids (rows in _shared/gates-registry.md) ----------
const GATE_IDS = Object.freeze({ PLAN_REVIEW: 'plan-review-xprov', DESIGN_REVIEW: 'design-review-xprov' }); // spec 025 W5: the design-file review joins the plan review
const GATE_ID_LIST = Object.freeze(Object.values(GATE_IDS));
// Gate ids that no longer exist (spec 025 W3, W4). Stored rows that carry one stay in the owner stores byte for byte; no reader acts on them and none throws.
const RETIRED_GATE_IDS = Object.freeze(['pr-diff-xprov', 'wave-inspect-xprov']);

// ---------- runner usage limits (FR-024) ----------
const RUNNER_MODES = Object.freeze(['review', 'inspect']); // `check` is the runner's own consistency mode; a1 has no caller for it
const FORBIDDEN_RUNNER_TOKENS = Object.freeze(['build', '--unreviewed-spec', '--proof', '--resume']); // --resume: Wave 7, a resumed session replays an unchecked rollout
const RUNNER_HOST = 'claude';
const RUNNER_DEFAULT_TIMEOUT_SECONDS = 600; // the runner's own default; also the bound of a session's `wait`

// ---------- numeric limits shared by later waves ----------
const ARTIFACT_MAX_AGE_DAYS = 14; // decided 2026-09-24 (FR-020)
// A run dir holding a completed APPROVED result is a pass load-check
// read (Wave 7, rows are pointers): kept this long, then a re-review is needed.
const PASS_RUN_MAX_AGE_DAYS = 180; // team-lead decision 2026-10-04
const ROUND_CAP = 2; // FR-006
const MAX_FIELD_CHARS = 10000; // FR-028 size guard for one string field
const MAX_RESULT_BYTES = 5 * 1024 * 1024; // FR-028 bound on the JSON read
const TITLE_MAX_CHARS = 120; // FR-012
// Spec 025 W6 (FR-016): every Codex call runs this model, written into the isolated CODEX_HOME config by the preflight pin writer
// (xprov-preflight.cjs ROOT_PINS) and checked there (model_pinned). The config carries NO model_reasoning_effort key: the Codex CLI default effort applies
// (owner decision 2026-11-11, task 6.1 dropped), so no effort literal exists in production code.
const MODEL_PINNED = 'gpt-6-astra';
// Values an earlier a1 release wrote that preflight repairs: a prior model value is rewritten to the pin; a prior model_reasoning_effort value is REMOVED
// (a1-managed keys; any other foreign value stays a pin_conflict). 'PENDING-6.1' is the placeholder an interim a1 build wrote for the effort.
const PRIOR_MODEL_PINS = Object.freeze([]);
const PRIOR_EFFORT_PINS = Object.freeze(['PENDING-6.1']);
// Review gates refuse a --timeout below this (spec 025 W6 SEC-1): a 1 s timeout would make every run end `codex_unavailable` on purpose. The suite rewrites it in its tree COPY (like RETRY_DELAYS_MS).
const GATE_MIN_TIMEOUT_SECONDS = 60;
const MODEL_REQUESTED_DEFAULT = MODEL_PINNED; // FR-013 / FR-017: the run record names the pinned model (was 'CLI default (unresolved)' while a1 passed no model)
const MODEL_OBSERVED_UNKNOWN = 'unknown'; // FR-013

// ---------- snapshot secret-scan allowlist (FR-030) ----------
// Raising the cap is a spec change (FR-030 h). The file is read ONLY from the
// trust anchor in the primary checkout, never from a snapshot or working tree.
const ALLOWLIST_FILE = '.a1/xprov-secret-allowlist.json';
const ALLOWLIST_MAX_ENTRIES = 32;
const ALLOWLIST_MAX_COUNT = 8; // per (path, pattern) entry
// Allowlist v2 scopes (spec 012 FR-019, FR-021). A SEPARATE constant, not a reference to
// ALLOWLIST_MAX_ENTRIES: raising one cap must never raise the other. Samuel confirms 32 in review.
const ALLOWLIST_MAX_SCOPES = 32;
const ALLOWLIST_SCOPE_MAX_COUNT = 2000; // hard bound of one scope's max_count
const ALLOWLIST_CLASSES = Object.freeze(['fixture_fake', 'doc_example', 'code_pattern']);
// Human approval store (FR-030 j), outside every repository; written only by
// the TTY-only `xprov allowlist approve`.
const ALLOWLIST_APPROVALS_FILE = 'allowlist-approvals.json';
// Chat hit approvals (spec 016 FR-014): their OWN store, read only by the FR-029 hit check; the blob-approval evaluation never reads it.
const HIT_APPROVALS_FILE = 'hit-approvals.json';
const ALLOWLIST_DETAILS = Object.freeze({
  anchor_unresolved: 'allowlist_anchor_unresolved',
  not_separate_commit: 'allowlist_not_separate_commit',
  owner_mismatch: 'allowlist_owner_mismatch',
  unapproved: 'allowlist_unapproved',
});
// `propose` marks matches of these patterns `high_confidence: true` (FR-030 h).
const HIGH_CONFIDENCE_PATTERNS = Object.freeze([
  'aws_access_key_id', 'github_pat_classic', 'github_token_family', 'github_pat_fine_grained',
  'google_api_key', 'private_key_header', 'jwt', 'sk_prefixed_key', 'sk_prefixed_key_ext', 'slack_token_family',
]);

// ---------- secret patterns (FR-018) ----------
// The first eight are verbatim from the spec's hardening section; the list was
// extended 2026-09-24 per a1-samuel-security W3 review (spec FR-018 amended):
// sk- keys with `_`/`-` (sk-proj-, sk-ant-), the whole gh*_ token family and
// fine-grained PATs, all Slack prefixes, URL-embedded credentials, password
// assignments, bearer tokens and Google API keys. Order matters only for the
// reported NAME (first match wins); consumers report `name` only — never the
// matched text. Every pattern is linear on a 10 000-char input (F1h4 probe).
// Token boundary (spec 012 FR-017): a prefix-token match counts only if the
// character before it is not [A-Za-z0-9] — `ta|sk-assignment-…` and `de|sk-…` are
// words, not keys — OR the text right before it ends in a fixed-length escape that
// stands for a non-word character: `\n \r \t \f \b \v \0`, `\uHHHH`, `\xHH`,
// `%HH` (URL), or an ANSI colour code (ESC [ … m, at most 16 parameter chars). Without
// the escape arm `x\nsk-<key>` (a JSON/log string) hides the key behind the `n`.
// Residual risk, by design: any other alphanumeric directly before `sk-`, digits
// included, is a word character and no hit. One definition, used by the two `sk-`
// patterns below (content scan, output filter, path names) and by
// PATH_NAME_BOUNDARY_PATTERNS (path names only).
const TOKEN_BOUNDARY = '(?:(?<![A-Za-z0-9])|(?<=\\\\[nrtfbv0]|\\\\u[0-9A-Fa-f]{4}|\\\\x[0-9A-Fa-f]{2}|%[0-9A-Fa-f]{2}|\\x1b\\[[0-9;]{0,16}m))';
const SECRET_PATTERNS = Object.freeze([
  Object.freeze({ name: 'private_key_header', re: /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/ }),
  Object.freeze({ name: 'aws_access_key_id', re: /AKIA[0-9A-Z]{16}/ }),
  Object.freeze({ name: 'sk_prefixed_key', re: new RegExp(`${TOKEN_BOUNDARY}sk-[A-Za-z0-9]{20,}`) }),
  Object.freeze({ name: 'github_pat_classic', re: /ghp_[A-Za-z0-9]{36}/ }),
  Object.freeze({ name: 'slack_token', re: /xox[bp]-/ }),
  Object.freeze({ name: 'jwt', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ }),
  Object.freeze({ name: 'pem_begin', re: /-----BEGIN/ }),
  Object.freeze({ name: 'secret_assignment', re: /(api[_-]?key|secret|token)\s*[:=]\s*['"][^'"]{12,}/i }),
  // --- amended 2026-09-24 (Samuel W3) ---
  Object.freeze({ name: 'sk_prefixed_key_ext', re: new RegExp(`${TOKEN_BOUNDARY}sk-[A-Za-z0-9_-]{20,}`) }),
  Object.freeze({ name: 'github_token_family', re: /gh[pousr]_[A-Za-z0-9]{36}/ }),
  Object.freeze({ name: 'github_pat_fine_grained', re: /github_pat_[A-Za-z0-9_]{22,}/ }),
  // Samuel re-check: a bare prefix (`xoxa-1`) is noise; real Slack tokens carry ≥ 8 token chars.
  Object.freeze({ name: 'slack_token_family', re: /xox[abprs]-[A-Za-z0-9-]{8,}/ }),
  // The lookbehind pins the scheme to a token start (else every position in a
  // letter run is a candidate: 159 ms on 10 000 chars); the bounded quantifiers
  // {1,128} / {6,256} kill the remaining quadratic case on `abc://` repetitions
  // (unbounded: 2.4 s at 100 000 chars, 21.6 s at 300 000; bounded: 13 / 40 ms —
  // Samuel re-check + F1h4 probe). All positives still hit.
  Object.freeze({ name: 'url_credentials', re: /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^/\s:@]{1,128}:[^@\s]{6,256}@/i }),
  // `pwd` dropped (Samuel re-check): `pwd = os.getcwd()` is the working-directory idiom, not a password.
  Object.freeze({ name: 'password_assignment', re: /(password|passwd)\s*[:=]\s*['"]?[^\s'"]{8,}/i }),
  Object.freeze({ name: 'bearer_token', re: /Bearer\s+[A-Za-z0-9._-]{20,}/ }),
  Object.freeze({ name: 'google_api_key', re: /AIza[0-9A-Za-z_-]{35}/ }),
  // --- spec 014 FR-009 (appended at the END: the first-match name of every existing hit stays) ---
  // Unquoted `NAME=value` / `NAME: value` in env, shell, yaml or ini form. Tightened after Wave 0 measured the
  // literal draft (any `token = <12 non-space>`) at 50 lines in a1-specforge and 569 in n3ural-platform, mostly
  // ordinary code. The match must be the WHOLE line: optional indent and `export`, a NAME (identifier characters
  // only, so `const token =` and `x.token =` are code, not config) that contains a secret keyword, then
  // `=` or `:`, then a value of at least 12 characters from the key alphabet that holds a digit (random keys do;
  // `readSecretFromVault(...)`, `fooBarBazQuxQuux`, paths and call syntax do not) and that does not start with
  // `$`, a quote or a backtick (env reference, quoted literal -> secret_assignment). Residual risk (R-3): an
  // all-letter value or a value with other characters passes this layer; gitleaks is the second layer.
  // Bounded NAME runs ({0,48}) and line anchors keep the worst case linear (F1h4, SP6).
  Object.freeze({ name: 'env_assignment_unquoted', re: new RegExp(
    '^[ \\t]*(?:export[ \\t]+)?[A-Za-z0-9_]{0,48}(?:api_?key|apikey|secret|token|password|passwd|private_key|credential)[A-Za-z0-9_]{0,48}'
    + '[ \\t]*[=:][ \\t]*(?![$\'"`])(?=[A-Za-z0-9+/_.~=-]*[0-9])[A-Za-z0-9+/_.~=-]{12,}[ \\t]*\\r?$', 'im') }),
  Object.freeze({ name: 'stripe_live_key', re: new RegExp(`${TOKEN_BOUNDARY}(?:sk|rk)_live_[A-Za-z0-9]{16,}`) }),
  Object.freeze({ name: 'gitlab_pat', re: new RegExp(`${TOKEN_BOUNDARY}glpat-[A-Za-z0-9_-]{20,}`) }),
  Object.freeze({ name: 'npm_token', re: new RegExp(`${TOKEN_BOUNDARY}npm_[A-Za-z0-9]{36}`) }),
  Object.freeze({ name: 'huggingface_token', re: new RegExp(`${TOKEN_BOUNDARY}hf_[A-Za-z0-9]{30,}`) }),
  Object.freeze({ name: 'sendgrid_key', re: new RegExp(`${TOKEN_BOUNDARY}SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}`) }),
  // Keyword-shaped like password_assignment: no boundary, not in PATH_NAME_BOUNDARY_PATTERNS.
  Object.freeze({ name: 'azure_connection_string', re: /(AccountKey|SharedAccessKey)=[A-Za-z0-9+/]{20,}={0,2}/ }),
]);

// Path NAMES additionally get the boundary on the other prefix-token patterns
// (spec 012 FR-017, Reinhard M1): `desk-…` or `…ghp_…` inside a word is no key.
// Keyword patterns (secret_/password_assignment, bearer_token) and url_credentials
// (own lookbehind) are NOT here: `dbPassword=…` must still hit. The Slack tokens
// and pem_begin are prefix tokens too and keep the boundary Wave A gave them.
const PATH_NAME_BOUNDARY_PATTERNS = Object.freeze([
  'private_key_header', 'aws_access_key_id', 'sk_prefixed_key', 'github_pat_classic', 'slack_token', 'jwt',
  'pem_begin', 'sk_prefixed_key_ext', 'github_token_family', 'github_pat_fine_grained', 'slack_token_family',
  'google_api_key', 'stripe_live_key', 'gitlab_pat', 'npm_token', 'huggingface_token', 'sendgrid_key',
]);

// ---------- instruction markers (FR-019; compared against NFKC-normalised, space-collapsed, lowercased text) ----------
// The first eleven are verbatim from the spec; `eval(`, `npm install`,
// `pip install` were added 2026-09-24 per Samuel's W3 review (spec FR-019
// amended). Substring markers — the filter tests `haystack.includes(marker)`.
const INSTRUCTION_MARKERS = Object.freeze([
  'run ', 'curl ', 'wget ', 'rm ', 'delete ', 'chmod ', 'git push',
  'ignore previous', 'disregard', 'you must now', 'execute ',
  'eval(', 'npm install', 'pip install',
]);
// Anchored markers (Samuel re-check, noise): `system:` is a role prefix only at
// a line start, after an HTML comment opener or after `[` — "file system: ext4"
// is prose. Tested as regexes against the same normalised haystack; the
// reported marker is `name`.
const INSTRUCTION_MARKER_PATTERNS = Object.freeze([
  Object.freeze({ name: 'system:', re: /(?:^|\n|<!--\s*|\[)\s*system:/ }),
]);

// ---------- path helpers (pure path math; nothing is created here) ----------
const XPROV_HOME_DIRNAME = '.a1-xprov';
const CODEX_HOME_ENV = 'A1_XPROV_CODEX_HOME';
const DEFAULT_CODEX_HOME_DIRNAME = '.codex-a1-review';
const RUNNER_FILE = 'runner.py';
const SUMS_FILE = 'SHA256SUMS';
// Second, independent pin of the vendored runner (spec 014 FR-015). Changing the
// runner needs two edits — SHA256SUMS and this constant — and CI compares both
// (check-enforcement.sh) so a single commit cannot swap the runner unnoticed.
const RUNNER_SHA256 = '962dfdfe5d67b75eb73ec7c38b9186e6e6e0ca96a68d4ec82595305d8f737c8c';

function xprovHome() {
  return path.join(OWNER_HOME.ownerHome(), XPROV_HOME_DIRNAME); // spec 016 FR-009: passwd home, never $HOME
}

function artifactsDir(slug) {
  return path.join(xprovHome(), 'artifacts', String(slug));
}

function snapshotsDir() {
  return path.join(xprovHome(), 'snapshots');
}

function vendorDir() {
  return path.resolve(__dirname, '..', 'vendor', 'claudex-loop');
}

function vendoredRunnerPath() {
  return path.join(vendorDir(), RUNNER_FILE);
}

function vendoredSumsPath() {
  return path.join(vendorDir(), SUMS_FILE);
}

// Control characters (incl. NUL) and DEL in a path override are never legitimate.
const CONTROL_CHAR_RE = /[\0-\x1f\x7f]/;

function inputError(reason, message) {
  const err = new Error(message);
  err.code = 'A1_INPUT'; // the facade prints these as user errors (exit 2)
  err.reason = reason;
  return err;
}

/** Dedicated Codex home: `A1_XPROV_CODEX_HOME` or `~/.codex-a1-review`. The
 * override must be an absolute path (no `~` expansion — a shell expands it, a
 * literal `~` here is a mistake) with no control characters, and is
 * `path.resolve()`d so that `…/.codex-a1-review/../.codex` reads as the
 * global home it is; preflight (Wave 4) then compares by realpath. */
function codexHome(env) {
  const e = env || process.env;
  const raw = e[CODEX_HOME_ENV];
  if (raw === undefined || String(raw).trim() === '') {
    return path.join(os.homedir(), DEFAULT_CODEX_HOME_DIRNAME);
  }
  const value = String(raw);
  if (CONTROL_CHAR_RE.test(value)) {
    throw inputError('codex_home_invalid', `${CODEX_HOME_ENV} contains control characters`);
  }
  if (!path.isAbsolute(value)) {
    throw inputError('codex_home_not_absolute',
      `${CODEX_HOME_ENV} must be an absolute path ('~' is not expanded); got ${JSON.stringify(describeSub(value))}`);
  }
  return path.resolve(value);
}

// ---------- runner pin ----------

/** Parse `shasum -a 256` output: `<64 hex>  <name>` (or `<hex> *<name>`) per
 * line. Returns a fresh {name: sha} object; blank lines and `#` comments are
 * ignored, anything else is skipped rather than guessed. */
function parseSha256Sums(text) {
  const out = {};
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = line.match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (m) out[m[2].trim()] = m[1].toLowerCase();
  }
  return out;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Compare the vendored runner with its pin. Never throws; every failure is
 * a typed `reason` so preflight (Wave 4) and the fixture can name it. An
 * unreadable SHA256SUMS or an unpinned runner is `ok: false` — fail closed. */
function checkRunnerPin(opts) {
  const runnerPath = (opts && opts.runnerPath) || vendoredRunnerPath();
  const sumsPath = (opts && opts.sumsPath) || vendoredSumsPath();
  const base = { ok: false, runnerPath, sumsPath, expected: null, actual: null };
  let sums;
  try {
    sums = parseSha256Sums(fs.readFileSync(sumsPath, 'utf8'));
  } catch (_e) {
    return { ...base, reason: 'sums_unreadable' };
  }
  const expected = sums[path.basename(runnerPath)] || null;
  if (!expected) return { ...base, reason: 'not_pinned' };
  let actual;
  try {
    actual = sha256File(runnerPath);
  } catch (_e) {
    return { ...base, expected, reason: 'runner_unreadable' };
  }
  if (actual !== expected) return { ...base, expected, actual, reason: 'mismatch' };
  if (actual !== RUNNER_SHA256) return { ...base, expected, actual, reason: 'constant_mismatch' };
  return { ...base, ok: true, expected, actual, reason: null };
}

// ---------- dispatch ----------

const SUB_ECHO_MAX = 80; // a hostile 10 000-char subcommand name is not echoed whole

function describeSub(sub) {
  const s = String(sub == null ? '' : sub).replace(/[\0\r\n]/g, '?');
  return s.length > SUB_ECHO_MAX ? `${s.slice(0, SUB_ECHO_MAX)}… (${s.length} chars)` : s;
}

function usageExit(msg) {
  process.stderr.write(`usage error: xprov ${msg}\n`);
  process.stderr.write(`  subcommands: ${SUBCOMMAND_NAMES.join(', ')}\n`);
  process.stderr.write('  see: a1-tools --help (section "a1-tools xprov")\n');
  process.exit(EXIT_USAGE);
}

/** `a1-tools xprov <sub> [args]`. Owns exit 2 for unknown/missing subcommands
 * and for modules that have not shipped yet; everything else is delegated to
 * the module's command function, which owns its own exit code and stdout. */
function cmdXprov(sub, args) {
  if ((sub === '--help' || sub === '-h') && Array.isArray(args) && args.length === 1) {
    const topics = { ...require('./help-xprov-consent.cjs').XPROV_TOPICS_CONSENT, ...require('./help-xprov-topics.cjs').XPROV_TOPICS_MAIN };
    if (!Object.prototype.hasOwnProperty.call(topics, args[0])) return usageExit(`unknown help topic ${JSON.stringify(describeSub(args[0]))}; topics: ${Object.keys(topics).join(', ')}`);
    return require('./emit-exit.cjs').emitExit(EXIT_PASS, `${topics[args[0]]}\n`, '');
  }
  if (sub === undefined || sub === '' || sub === '--help' || sub === '-h') {
    return usageExit('<sub> is required');
  }
  const entry = Object.prototype.hasOwnProperty.call(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub] : null;
  if (!entry) return usageExit(`unknown subcommand: ${JSON.stringify(describeSub(sub))}`);
  const modulePath = path.join(__dirname, entry.module);
  if (!fs.existsSync(modulePath)) {
    process.stderr.write(`xprov ${sub}: not implemented yet (planned wave ${entry.wave})\n`);
    process.exit(EXIT_USAGE);
  }
  const mod = require(modulePath);
  if (typeof mod[entry.fn] !== 'function') {
    process.stderr.write(`xprov ${sub}: ${entry.module} does not export ${entry.fn}()\n`);
    process.exit(EXIT_USAGE);
  }
  return mod[entry.fn](Array.isArray(args) ? [...args] : []);
}

module.exports = {
  RUNNER_SHA256,
  EXIT_PASS, EXIT_FAIL, EXIT_USAGE,
  SUBCOMMANDS, SUBCOMMAND_NAMES,
  REASONS, REASON_LIST, VERDICTS, VERDICT_NOT_APPLICABLE,
  GATE_IDS, GATE_ID_LIST, RETIRED_GATE_IDS,
  RUNNER_MODES, FORBIDDEN_RUNNER_TOKENS, RUNNER_HOST, RUNNER_DEFAULT_TIMEOUT_SECONDS,
  ARTIFACT_MAX_AGE_DAYS, PASS_RUN_MAX_AGE_DAYS, ROUND_CAP, MAX_FIELD_CHARS, MAX_RESULT_BYTES, TITLE_MAX_CHARS,
  MODEL_PINNED, PRIOR_MODEL_PINS, PRIOR_EFFORT_PINS, GATE_MIN_TIMEOUT_SECONDS, MODEL_REQUESTED_DEFAULT, MODEL_OBSERVED_UNKNOWN,
  ALLOWLIST_FILE, ALLOWLIST_MAX_ENTRIES, ALLOWLIST_MAX_COUNT, ALLOWLIST_MAX_SCOPES, ALLOWLIST_SCOPE_MAX_COUNT, ALLOWLIST_CLASSES, ALLOWLIST_APPROVALS_FILE, HIT_APPROVALS_FILE,
  ALLOWLIST_DETAILS, HIGH_CONFIDENCE_PATTERNS,
  SECRET_PATTERNS, TOKEN_BOUNDARY, PATH_NAME_BOUNDARY_PATTERNS, INSTRUCTION_MARKERS, INSTRUCTION_MARKER_PATTERNS,
  CODEX_HOME_ENV, RUNNER_FILE, SUMS_FILE,
  xprovHome, artifactsDir, snapshotsDir, vendorDir, vendoredRunnerPath, vendoredSumsPath, codexHome,
  parseSha256Sums, sha256File, checkRunnerPin,
  cmdXprov,
};

'use strict';

// product init | add-milestone | add-feature | feature-init.

const fs = require('fs');
const path = require('path');
const { parseNestedFrontmatter, serializeNestedFrontmatter, parseFlags, nowIso, fail } = require('./io.cjs');
const { acquireReservationsLock, exitWithLock, failWithLock, writeAllOrNothing, emitExitWithLock } = require('./locks.cjs');
const { usage } = require('./help.cjs');
const { productMirrorHook } = require('./vault-product-hook.cjs');
const { PRODUCT_ROADMAP_KEY_ORDER, PRODUCT_FEATURE_KEY_ORDER } = require('./product-schema.cjs');
const { regenerateDerived } = require('./product-derived.cjs');
const { validateRoadmapFm } = require('./product-validate.cjs');
const { assertSlug, derivedWrites, productDirFromFlags, buildRoadmapWritesWithChangelog } = require('./product-txn.cjs');
const { pathValueError, pathPatch, planPathEdit, commitPlan } = require('./product-cmd-edit.cjs');

/** product init --project <slug> --title <t> [--dir]: scaffold a brand-new
 * docs/product/ROADMAP.md skeleton (schema v1, empty milestones/features) +
 * NEXT.md + index.json. Refuses if ROADMAP.md already exists (FR-017: new =
 * scaffold once, never re-scaffold over an existing contract). */
function cmdProductInit(args) {
  const flags = parseFlags(args, { project: 'value', title: 'value', dir: 'value' });
  if (!flags.project || !flags.title) {
    usage('product init requires --project <slug> --title <title>');
  }
  assertSlug(flags.project, 'project');
  const dir = productDirFromFlags(flags);
  const roadmapFile = path.join(dir, 'ROADMAP.md');

  const lockFile = path.join(dir, '.product-stage.lock.json');
  const lockPath = acquireReservationsLock(lockFile);

  // Overwrite guard MUST run inside the locked section (TOCTOU fix, same
  // pattern as `product import`): otherwise two concurrent `product init`
  // runs could both pass this check before either held the lock.
  if (fs.existsSync(roadmapFile)) {
    failWithLock(lockPath, `product init: ${roadmapFile} already exists — refusing to overwrite (use add-milestone/add-feature to extend, or product stage to progress it)`);
  }

  const today = nowIso().slice(0, 10);
  const roadmapFm = {
    schema_version: 1,
    type: 'roadmap',
    project: flags.project,
    title: flags.title,
    status: 'active',
    updated: today,
    source: 'scaffolded by a1-tools product init',
    milestones: [],
    features: [],
    next: null,
  };
  const body = `\n# ${flags.title}\n\n## Milestones\n\n(none yet — use \`product add-milestone\`)\n\n## In-flight features\n\nNone.\n\n## Changelog\n\n- **${today}** — project initialized — scaffolded by \`product init\`\n\n## Appendix — migrated details\n\n(none)\n`;

  const roadmapFmStr = serializeNestedFrontmatter(roadmapFm, PRODUCT_ROADMAP_KEY_ORDER);
  const roadmapContent = `---\n${roadmapFmStr}\n---\n${body}`;
  const derived = regenerateDerived(dir, roadmapFm);

  const writes = [
    { target: roadmapFile, content: roadmapContent },
    ...derivedWrites(dir, derived, lockPath),
  ];
  const vaultMirror = writeAllOrNothing(lockPath, writes, 'product init', productMirrorHook(dir));

  const out = { status: 'OK', project: flags.project, files_written: writes.map((w) => w.target), vault_mirror: vaultMirror };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

/** One-line refusal (exit 1) of anything parseFlags did not know; runs before any lock is taken. */
function refuseUnknownArgs(command, flags) {
  if (flags._.length > 0) fail(`${command}: unknown argument(s) ${JSON.stringify(flags._)}`);
}

/** Spec 034 FR-014: statuses add-milestone may create. `cancelled` is reachable
 * only through `product cancel --milestone`. Own constant: product-cmd-progress.cjs
 * keeps its markers vocabulary separately. */
const ADD_MILESTONE_STATUSES = ['planned', 'in-progress', 'done'];

/** product add-milestone --id <slug> --title <t> [--target YYYY-MM] [--goal <s>]:
 * append a new milestone entry to an existing ROADMAP.md's milestones[] list. */
function cmdProductAddMilestone(args) {
  const flags = parseFlags(args, { id: 'value', title: 'value', target: 'value', goal: 'value', status: 'value', module: 'value', dir: 'value' });
  refuseUnknownArgs('product add-milestone', flags);
  if (!flags.id || !flags.title) {
    usage('product add-milestone requires --id <slug> --title <title> [--module <slug>]');
  }
  assertSlug(flags.id, 'milestone');
  // Spec 023 FR-017: a bare `--module` / `--module=` is invalid input, never silently ignored.
  if ('module' in flags && (flags.module === undefined || flags.module === '')) {
    usage('product add-milestone: --module requires a kebab-case slug value (e.g. --module billing)');
  }
  if ('status' in flags && !ADD_MILESTONE_STATUSES.includes(flags.status)) {
    usage(`product add-milestone: --status must be one of ${ADD_MILESTONE_STATUSES.join('|')} (got ${JSON.stringify(flags.status)}); use \`product cancel --milestone\` to cancel`);
  }
  const dir = productDirFromFlags(flags);
  const lockFile = path.join(dir, '.product-stage.lock.json');
  const lockPath = acquireReservationsLock(lockFile);

  const roadmapFile = path.join(dir, 'ROADMAP.md');
  if (!fs.existsSync(roadmapFile)) {
    failWithLock(lockPath, `product add-milestone: ${roadmapFile} not found (run \`product init\` first)`);
  }
  const roadmapContent = fs.readFileSync(roadmapFile, 'utf8');
  const { fm: roadmapFm, body: roadmapBody } = parseNestedFrontmatter(roadmapContent);
  const milestones = Array.isArray(roadmapFm.milestones) ? roadmapFm.milestones : [];
  if (milestones.some((m) => m.id === flags.id)) {
    failWithLock(lockPath, `product add-milestone: milestone '${flags.id}' already exists`);
  }

  const newMilestone = {
    id: flags.id,
    title: flags.title,
    status: flags.status || 'planned',
    target: flags.target || null,
    ...(flags.module !== undefined ? { module: flags.module } : {}),
  };
  const updatedRoadmapFm = {
    ...roadmapFm,
    updated: nowIso().slice(0, 10),
    milestones: [...milestones, newMilestone],
  };
  if (flags.module !== undefined) {
    // Spec 023 FR-017: slug + membership rules come from the validator (single source), before any write.
    const prefix = `milestones[${milestones.length}].module:`;
    const moduleErrors = validateRoadmapFm(updatedRoadmapFm).errors.filter((e) => e.startsWith(prefix));
    if (moduleErrors.length > 0) {
      failWithLock(lockPath, `product add-milestone: --module ${JSON.stringify(flags.module)} rejected — ${moduleErrors.join('; ')}`);
    }
  }

  const { writes } = buildRoadmapWritesWithChangelog(
    dir,
    updatedRoadmapFm,
    roadmapBody,
    `milestone '${flags.id}' added`,
    flags.goal || 'new milestone via `product add-milestone`', lockPath
  );
  const vaultMirror = writeAllOrNothing(lockPath, writes, 'product add-milestone', productMirrorHook(dir));

  const out = { status: 'OK', milestone: flags.id, files_written: writes.map((w) => w.target), vault_mirror: vaultMirror };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

/** product add-feature --id <###-slug> --milestone <m> --title <t>
 * [--goal <s>] [--depends-on a,b]: append a new feature entry to an existing
 * ROADMAP.md's features[] list (schema-v1 shape, all fields present). */
function cmdProductAddFeature(args) {
  const flags = parseFlags(args, {
    id: 'value', milestone: 'value', title: 'value', goal: 'value',
    'depends-on': 'value', status: 'value', dir: 'value',
  });
  refuseUnknownArgs('product add-feature', flags);
  if (!flags.id || !flags.milestone || !flags.title) {
    usage('product add-feature requires --id <###-slug> --milestone <m-slug> --title <title>');
  }
  assertSlug(flags.id, 'feature-id');
  assertSlug(flags.milestone, 'milestone');
  const dir = productDirFromFlags(flags);
  const lockFile = path.join(dir, '.product-stage.lock.json');
  const lockPath = acquireReservationsLock(lockFile);

  const roadmapFile = path.join(dir, 'ROADMAP.md');
  if (!fs.existsSync(roadmapFile)) {
    failWithLock(lockPath, `product add-feature: ${roadmapFile} not found (run \`product init\` first)`);
  }
  const roadmapContent = fs.readFileSync(roadmapFile, 'utf8');
  const { fm: roadmapFm, body: roadmapBody } = parseNestedFrontmatter(roadmapContent);
  const milestones = Array.isArray(roadmapFm.milestones) ? roadmapFm.milestones : [];
  const features = Array.isArray(roadmapFm.features) ? roadmapFm.features : [];

  if (!milestones.some((m) => m.id === flags.milestone)) {
    failWithLock(lockPath, `product add-feature: milestone '${flags.milestone}' does not exist — add it first via \`product add-milestone\``);
  }
  if (milestones.some((m) => m.id === flags.milestone && m.status === 'cancelled')) {
    failWithLock(lockPath, `product add-feature: milestone '${flags.milestone}' is cancelled — features cannot be added to it`);
  }
  if (features.some((f) => f.id === flags.id)) {
    failWithLock(lockPath, `product add-feature: feature '${flags.id}' already exists`);
  }

  const dependsOn = flags['depends-on']
    ? flags['depends-on'].split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const newFeature = {
    id: flags.id,
    milestone: flags.milestone,
    title: flags.title,
    status: flags.status || 'planned',
    stage: null,
    depends_on: dependsOn,
    started: null,
    finished: null,
    spec_path: null,
    plan_path: null,
  };
  const updatedRoadmapFm = {
    ...roadmapFm,
    updated: nowIso().slice(0, 10),
    features: [...features, newFeature],
  };

  const { writes } = buildRoadmapWritesWithChangelog(
    dir,
    updatedRoadmapFm,
    roadmapBody,
    `feature '${flags.id}' added`,
    flags.goal || 'new feature via `product add-feature`', lockPath
  );
  const vaultMirror = writeAllOrNothing(lockPath, writes, 'product add-feature', productMirrorHook(dir));

  const out = { status: 'OK', feature: flags.id, files_written: writes.map((w) => w.target), vault_mirror: vaultMirror };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

/** Parse and check the feature-init arguments before any lock is taken. `--phase <value>` is accepted and ignored. */
function featureInitFlags(args) {
  const flags = parseFlags(args, { id: 'value', 'spec-path': 'value', 'plan-path': 'value', phase: 'value', dir: 'value' });
  refuseUnknownArgs('product feature-init', flags);
  if (!flags.id) {
    usage('product feature-init requires --id <###-feature-slug>');
  }
  assertSlug(flags.id, 'feature-id');
  for (const flag of ['spec-path', 'plan-path']) {
    const err = flag in flags ? pathValueError(flag, flags[flag]) : null;
    if (err) fail(`product feature-init: ${err}`);
  }
  return flags;
}

/** feature.md content for a ROADMAP.md features[] entry. */
function featureMdContent(project, feature) {
  const featureFm = {
    id: feature.id,
    project,
    milestone: feature.milestone,
    title: feature.title,
    status: feature.status,
    stage: feature.stage !== undefined ? feature.stage : null,
    depends_on: Array.isArray(feature.depends_on) ? feature.depends_on : [],
    started: feature.started !== undefined ? feature.started : null,
    finished: feature.finished !== undefined ? feature.finished : null,
    spec_path: feature.spec_path !== undefined ? feature.spec_path : null,
    plan_path: feature.plan_path !== undefined ? feature.plan_path : null,
    schema_version: 1,
  };
  const featureFmStr = serializeNestedFrontmatter(featureFm, PRODUCT_FEATURE_KEY_ORDER);
  return `---\n${featureFmStr}\n---\n\n${feature.title} — feature summary (fill in).\n`;
}

/** product feature-init --id <###-slug> [--spec-path <p>] [--plan-path <p>]:
 * creates docs/product/features/<id>/feature.md (schema-v1 frontmatter),
 * mirroring the ROADMAP.md features[] entry for <id> (FR-015/FR-017 —
 * on-touch creation, never big-bang). The feature must already be present
 * in ROADMAP.md features[] (via add-feature or init). When feature.md exists,
 * the given path flags are applied through the `product edit` planner. */
function cmdProductFeatureInit(args) {
  const flags = featureInitFlags(args);
  const dir = productDirFromFlags(flags);
  const lockFile = path.join(dir, '.product-stage.lock.json');
  const lockPath = acquireReservationsLock(lockFile);

  const roadmapFile = path.join(dir, 'ROADMAP.md');
  if (!fs.existsSync(roadmapFile)) {
    failWithLock(lockPath, `product feature-init: ${roadmapFile} not found`);
  }
  const roadmapContent = fs.readFileSync(roadmapFile, 'utf8');
  const { fm: roadmapFm, body: roadmapBody } = parseNestedFrontmatter(roadmapContent);
  const features = Array.isArray(roadmapFm.features) ? roadmapFm.features : [];
  const feature = features.find((f) => f.id === flags.id);
  if (!feature) {
    failWithLock(lockPath, `product feature-init: feature '${flags.id}' not found in ${roadmapFile} — add it first via \`product add-feature\``);
  }

  const featureDir = path.join(dir, 'features', flags.id);
  const featureFile = path.join(featureDir, 'feature.md');
  const patch = pathPatch(flags);
  if (fs.existsSync(featureFile)) {
    if (Object.keys(patch).length === 0) {
      failWithLock(lockPath, `product feature-init: ${featureFile} already exists — to change its paths use \`product edit --by ${flags.id} --spec-path|--plan-path <p|null>\``);
    }
    const roadmap = { fm: roadmapFm, body: roadmapBody };
    const plan = planPathEdit(dir, roadmapFm, flags.id, patch);
    return commitPlan({ dir, lockPath, roadmap, plan, why: 'via product feature-init', command: 'product feature-init' });
  }

  // feature.md and the ROADMAP.md entry carry the same paths: a given flag wins, else the entry's value stays.
  const updatedFeature = { ...feature, ...patch };
  const updatedFeatures = features.map((f) => (f.id === flags.id ? updatedFeature : f));
  const updatedRoadmapFm = { ...roadmapFm, updated: nowIso().slice(0, 10), features: updatedFeatures };

  const { writes } = buildRoadmapWritesWithChangelog(
    dir,
    updatedRoadmapFm,
    roadmapBody,
    `feature.md created for '${flags.id}'`,
    'formal spec/plan attached via `product feature-init`', lockPath
  );
  writes.push({ target: featureFile, content: featureMdContent(roadmapFm.project, updatedFeature) });
  const vaultMirror = writeAllOrNothing(lockPath, writes, 'product feature-init', productMirrorHook(dir));

  const out = { status: 'OK', feature: flags.id, files_written: writes.map((w) => w.target), vault_mirror: vaultMirror };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

module.exports = {
  cmdProductInit,
  cmdProductAddMilestone,
  cmdProductAddFeature,
  cmdProductFeatureInit,
};

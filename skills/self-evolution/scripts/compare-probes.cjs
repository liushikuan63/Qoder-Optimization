'use strict';

// Original local adaptation of Propose–Probe–Compose and scoped reflection from
// google-research/harness2@6868817518876de8fd170c6a8354daca273b6191 (Apache-2.0).
// This module compares observations. It never runs a proposal or applies a rule.
const RUN = ['task', 'suite', 'evidence', 'checks'];
const CONTEXT = ['version', 'scope', 'cue'];
const HISTORY = ['scope', 'cue', 'suite', 'id', 'task', 'evidence', 'outcome'];

function requireValid(condition, code) {
  if (!condition) throw new TypeError(code);
}

function keys(value) {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value), 'object-required');
  return Object.keys(value);
}

function fields(value, required, optional = []) {
  const names = keys(value);
  requireValid(required.every(name => names.includes(name)) &&
    names.every(name => required.includes(name) || optional.includes(name)), 'invalid-fields');
}

function label(value) {
  requireValid(typeof value === 'string' && /^[a-zA-Z0-9\u3400-\u9fff][a-zA-Z0-9\u3400-\u9fff_.-]{0,47}$/u.test(value) &&
    !value.includes('..') && value !== 'constructor' && value !== 'prototype', 'invalid-label');
}

// Only an exact scope, cue and test contract can transfer. A counterexample or
// retraction takes precedence over any number of reports of past success.
function recall(input, evidence = new Map()) {
  fields(input, [...CONTEXT, 'task', 'suite', 'history']);
  requireValid(input.version === 1, 'unsupported-version');
  const { scope, cue, suite, task, history } = input;
  for (const name of [scope, cue, suite, task]) label(name);
  requireValid(Array.isArray(history) && history.length <= 64, 'invalid-history');
  const matches = new Map();
  for (const row of history) {
    fields(row, HISTORY);
    for (const name of HISTORY) label(row[name]);
    requireValid(['supported', 'regressed', 'retracted'].includes(row.outcome), 'invalid-outcome');
    if (row.scope !== scope || row.cue !== cue || row.suite !== suite) continue;
    const group = matches.get(row.id) || { tasks: new Set(), blocked: false };
    // A retraction can point back to an earlier run. It supplies no new proof.
    if (row.outcome !== 'retracted') {
      claimEvidence(evidence, row);
    }
    if (row.outcome !== 'supported') group.blocked = true;
    else if (row.task !== task) group.tasks.add(row.task);
    matches.set(row.id, group);
  }
  const hints = [];
  for (const [id, group] of matches) {
    if (group.blocked || group.tasks.size) {
      hints.push({ id, priorTasks: group.tasks.size, blocked: group.blocked });
    }
  }
  return { version: 1, hints };
}

function claimEvidence(index, run) {
  const prior = index.get(run.evidence);
  requireValid(!prior || (prior.task === run.task && prior.id === run.id), 'reused-history-evidence');
  index.set(run.evidence, run);
}

function checkNames(checks) {
  const names = keys(checks);
  requireValid(names.length >= 2 && names.length <= 24, 'invalid-check-count');
  for (const name of names) {
    label(name);
    requireValid(['pass', 'fail', 'unknown'].includes(checks[name]), 'invalid-check');
  }
  return names.sort();
}

function compareRun(baseline, run, names, prior) {
  const improved = [];
  const regressed = [];
  const unknown = [];
  for (const name of names) {
    const before = baseline.checks[name];
    const after = run.checks[name];
    if (before === 'unknown' || after === 'unknown') unknown.push(name);
    else if (before !== after && after === 'pass') improved.push(name);
    else if (before !== after) regressed.push(name);
  }
  const { priorTasks = 0, blocked = false } = prior || {};
  let status = 'unchanged';
  if (blocked) status = 'blocked';
  else if (regressed.length) status = improved.length ? 'mixed' : 'regressed';
  else if (unknown.length || !Object.values(baseline.checks).includes('pass')) status = 'inconclusive';
  else if (improved.length) status = 'improved';
  return { id: run.id, status, improved, regressed, unknown, priorTasks, blocked };
}

// Prefer one probe covering all gains. Otherwise drop redundant probes and
// require a fresh run of the combination, even for disjoint edits.
function decide(probes, composition, combined) {
  const keep = reason => ({ decision: 'keep-base', selected: null, composeFrom: [], reason });
  const winners = probes.filter(probe => probe.status === 'improved');
  if (!winners.length) return keep('no-safe-gain');
  const gains = new Set(winners.flatMap(probe => probe.improved));
  const covers = rows => new Set(rows.flatMap(row => row.improved)).size === gains.size;
  const single = winners.find(probe => probe.improved.length === gains.size);
  if (single) return { decision: 'review-candidate', selected: single.id, composeFrom: [] };
  let needed = winners;
  for (const probe of [...winners].reverse()) {
    const rest = needed.filter(row => row !== probe);
    if (covers(rest)) needed = rest;
  }
  const composeFrom = needed.map(row => row.id);
  if (composition) {
    if (composition.from.length !== composeFrom.length || !composeFrom.every(id => composition.from.includes(id))) {
      return keep('unsupported-composition');
    }
    if (combined.status !== 'improved' || ![...gains].every(name => combined.improved.includes(name))) {
      return keep('composition-not-confirmed');
    }
    return { decision: 'review-composition', selected: combined.id, composeFrom: composition.from };
  }
  return { decision: 'probe-composition', selected: null, composeFrom };
}

function compareProbes(trial) {
  fields(trial, [...CONTEXT, 'baseline', 'candidates'], ['composition', 'history']);
  const { version, scope, cue, baseline, candidates, composition, history = [] } = trial;
  fields(baseline, RUN);
  const { task, suite } = baseline;
  label(baseline.evidence);
  const names = checkNames(baseline.checks);
  const priorEvidence = new Map();
  const { hints } = recall({ version, scope, cue, suite, task, history }, priorEvidence);
  claimEvidence(priorEvidence, baseline);
  const ids = new Set();
  const evidence = new Set([baseline.evidence]);
  function inspect(run) {
    label(run.id);
    label(run.evidence);
    requireValid(!ids.has(run.id) && !evidence.has(run.evidence), 'duplicate-run');
    ids.add(run.id);
    evidence.add(run.evidence);
    requireValid(task === run.task && suite === run.suite, 'different-task-or-suite');
    claimEvidence(priorEvidence, run);
    const actual = checkNames(run.checks);
    requireValid(names.length === actual.length && names.every((name, i) => name === actual[i]), 'different-checks');
    return compareRun(baseline, run, names, hints.find(row => row.id === run.id));
  }
  requireValid(Array.isArray(candidates) && candidates.length >= 1 && candidates.length <= 6, 'invalid-probe-count');
  const probes = candidates.map(run => {
    fields(run, [...RUN, 'id', 'kind']);
    requireValid(['general', 'domain'].includes(run.kind), 'invalid-kind');
    return { ...inspect(run), kind: run.kind };
  });
  let combined;
  if (Object.hasOwn(trial, 'composition')) {
    fields(composition, [...RUN, 'id', 'from']);
    const { from } = composition;
    requireValid(Array.isArray(from) && from.length >= 2 && new Set(from).size === from.length &&
      from.every(id => ids.has(id)), 'invalid-composition');
    combined = inspect(composition);
  }
  const decision = decide(probes, composition, combined);
  // Inspect even rejected attempts. Only a confirmed combination can yield
  // positive evidence for that combination. Attribution still needs review.
  const observations = [];
  function reflect(run, probe) {
    if (!probe.regressed.length && probe.status !== 'improved') return;
    const outcome = probe.regressed.length ? 'regressed' : 'supported';
    observations.push({ scope, cue, suite, id: run.id, task, evidence: run.evidence, outcome });
  }
  candidates.forEach((run, i) => reflect(run, probes[i]));
  if (combined && (combined.regressed.length || decision.decision === 'review-composition')) {
    reflect(composition, combined);
  }
  return { version, ...decision, probes, combined, observations };
}

// JSON.parse checks the grammar but silently keeps the last duplicate. Visit
// whole string tokens so escaped keys compare equal and values cannot act as keys.
function parseInput(text) {
  const value = JSON.parse(text);
  const objects = [];
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/gu)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0, -1));
      const names = objects.at(-1);
      requireValid(!names.has(name), 'duplicate-key');
      names.add(name);
    }
  }
  return value;
}

async function runCli(transform = compareProbes) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      requireValid(size <= 32768, 'input-too-large');
      chunks.push(chunk);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const result = await transform(parseInput(text));
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    const reason = error instanceof TypeError && /^[a-z-]+$/.test(error.message) ? error.message : 'invalid-input';
    process.stderr.write('compare-probes: ' + reason + '\n');
    process.exitCode = 2;
  }
}

module.exports = { compareProbes, recall, runCli, parseInput };
if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.length) runCli();
  else if (args.length === 1 && args[0] === '--recall') runCli(recall);
  else {
    process.stderr.write('Usage: node compare-probes.cjs [--recall] < input.json\n');
    process.exitCode = 2;
  }
}

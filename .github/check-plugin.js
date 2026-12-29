#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');
const { loadPlan, payload } = require('../plugins/build.cjs');
const { archiveEntries } = require('../scripts/archive-entries.cjs');
const { checkFrontendNotices } = require('./check-release.js');

function resolvePlugin({ plugin, tag }, domains = require('../plugins/domains.json')) {
  if ((plugin === undefined) === (tag === undefined)) throw new Error('Specify exactly one of --plugin or --tag');
  const name = tag === undefined ? plugin : /^plugin-(qo-[a-z0-9-]+)-v\d+\.\d+\.\d+$/.exec(tag)?.[1];
  if (!/^qo-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('Invalid plugin name or release tag');
  const entries = domains.plugins.filter(entry => entry.name === name);
  if (entries.length !== 1) throw new Error('Unknown or duplicate plugin: ' + name);
  // Local builds of older packages can inherit VERSION. Releases need an explicit version.
  const { version } = entries[0];
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Expected an explicit X.Y.Z version in plugins/domains.json for ' + name);
  }
  if (tag !== undefined && tag !== 'plugin-' + name + '-v' + version) throw new Error('Tag differs from plugin version ' + version);
  return { name, version };
}

function verifyPlugin(out, { name, version }) {
  const filename = name + '.zip';
  const dir = path.join(out, 'zips');
  const files = fs.readdirSync(dir);
  if (files.length !== 1 || files[0] !== filename) throw new Error('Expected only ' + filename);
  const bytes = fs.readFileSync(path.join(dir, filename));
  const digest = createHash('sha256').update(bytes).digest('hex');
  const sums = fs.readFileSync(path.join(out, 'SHA256SUMS'), 'utf8').trimEnd().split(/\r?\n/);
  if (!sums.includes(digest + '  zips/' + filename)) throw new Error('Plugin ZIP checksum mismatch');

  const members = new Map(archiveEntries(filename, bytes).map(entry => [entry.name, entry.data]));
  const manifest = JSON.parse(members.get('.qoder-plugin/plugin.json'));
  if (manifest.name !== name || manifest.version !== version || manifest.skills !== './skills/') {
    throw new Error('Plugin manifest mismatch');
  }
  const plan = loadPlan();
  const plugin = plan.plugins.find(entry => entry.name === name);
  const expected = payload(plugin, plan);
  if (members.size !== expected.size) throw new Error('Unexpected plugin file count');
  for (const [file, data] of expected) {
    if (!members.get(file)?.equals(data)) throw new Error('Plugin content mismatch: ' + file);
  }
  for (const component of plugin.components) {
    const file = component.category === 'skill' ? component.source + '/SKILL.md' : component.source;
    if (!members.get(file)?.length) throw new Error('Missing plugin component: ' + file);
  }
  const readme = members.get('README.md').toString('utf8');
  for (const [, target] of readme.matchAll(/\]\(([^)]+)\)/g)) {
    if (!members.has(target)) throw new Error('Missing plugin guide link: ' + target);
  }
  const problems = checkFrontendNotices(plan.base, [...members.keys()]);
  if (problems.length) throw new Error(problems.join('\n'));
  return digest;
}

function main() {
  const { values, tokens } = parseArgs({
    options: { plugin: { type: 'string' }, tag: { type: 'string' }, out: { type: 'string' } },
    tokens: true,
  });
  if (tokens.length !== Object.keys(values).length) throw new Error('Duplicate option');
  const target = resolvePlugin(values);
  if (!values.out?.trim()) throw new Error('Specify --out with a new output directory');
  const out = path.resolve(values.out);
  const builder = path.join(__dirname, '../plugins/build.cjs');
  execFileSync(process.execPath, [builder, '--out', out, target.name], { timeout: 120000 });
  const digest = verifyPlugin(out, target);
  const file = target.name + '.zip';
  fs.writeFileSync(path.join(out, 'zips', file + '.sha256'), digest + '  ' + file + '\n', { flag: 'wx' });
  // Only validated, single-line values go to GITHUB_OUTPUT.
  console.log('plugin=' + target.name);
  console.log('version=' + target.version);
  console.log('sha256=' + digest);
}

module.exports = { resolvePlugin, verifyPlugin };
if (require.main === module) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

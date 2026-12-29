#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { isPublicFile, isDesignAsset } = require('../scripts/pack-share-extras.cjs');
const { archiveEntries } = require('../scripts/archive-entries.cjs');
const { checkRelease, walk } = require('./check-release.js');

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`${path.basename(command)} failed (exit=${result.status}): ${(result.stderr || result.error?.message || result.stdout || '').slice(0, 1000)}`);
  return result.stdout;
}

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function windowsLineEndings(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 10 && bytes[i - 1] !== 13) out.push(13);
    out.push(bytes[i]);
  }
  return Buffer.from(out);
}

function verifyZip(zip, name, expectedFiles) {
  const names = archiveEntries(path.basename(zip), fs.readFileSync(zip)).map(entry => entry.name);
  const prefix = name + '/';
  for (const entry of names) {
    if (!entry.startsWith(prefix) || !isPublicFile(entry.slice(prefix.length).replace(/\/$/, ''))) throw new Error('unexpected ZIP entry: ' + entry);
  }
  const actual = names.map(entry => entry.slice(prefix.length)).sort();
  if (new Set(actual).size !== actual.length || JSON.stringify(actual) !== JSON.stringify([...expectedFiles].sort())) throw new Error('ZIP file set differs from the approved source');
  return actual;
}

function extractZip(zip, destination) {
  const root = path.resolve(destination);
  for (const entry of archiveEntries(path.basename(zip), fs.readFileSync(zip))) {
    const target = path.resolve(root, ...entry.name.split('/'));
    if (!target.startsWith(root + path.sep)) throw new Error('unsafe ZIP entry: ' + entry.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.data, { flag: 'wx' });
  }
}

function buildRulesArchive(root, dest, epoch) {
  const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').split(/\r?\n/)[0].replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('invalid rules version');
  const name = 'Qoder-Optimization-' + version + '-rules';
  const file = name + '.zip';
  fs.mkdirSync(dest, { recursive: true });
  const temp = fs.mkdtempSync(path.join(dest, '.rules-'));
  try {
    const directory = path.join(temp, name);
    require(path.resolve(root, 'plugins/rules-edition.cjs')).buildRules(root, directory);
    const files = walk(directory);
    const archive = path.join(temp, file);
    run(process.execPath, [path.resolve(root, 'scripts/pack-folder.js'), directory, archive], temp, { ...process.env, SOURCE_DATE_EPOCH: String(epoch) });
    verifyZip(archive, name, files);
    const hashes = Object.fromEntries(files.map(rel => [rel, sha256(path.join(directory, rel))]));
    const digest = sha256(archive);
    fs.copyFileSync(archive, path.join(dest, file), fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(path.join(dest, file + '.sha256'), digest + '  ' + file + '\n', { flag: 'wx' });
    return { name: file, sha256: digest, size: fs.statSync(archive).size, files, hashes };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function buildRelease({ root, tag, dest, ref = tag }) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag || '')) throw new Error('tag must be vX.Y.Z');
  if (!/^(?:HEAD|v\d+\.\d+\.\d+|[a-f0-9]{40})$/.test(ref || '')) throw new Error('ref must be HEAD, a release tag or a full commit SHA');
  root = path.resolve(root);
  dest = path.resolve(dest);
  const relative = path.relative(root, dest);
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) throw new Error('build destination must be outside the repository');
  const commit = run('git', ['rev-parse', '--verify', ref + '^{commit}'], root).trim();
  const epoch = run('git', ['show', '-s', '--format=%ct', commit], root).trim();
  const tree = run('git', ['ls-tree', '-rz', '--full-tree', commit], root).split('\0').filter(Boolean).map(line => {
    const match = line.match(/^(\d+) (\w+) ([a-f0-9]+)\t(.+)$/s);
    if (!match) throw new Error('unreadable Git tree');
    return { mode: match[1], type: match[2], object: match[3], name: match[4] };
  }).filter(entry => !entry.name.startsWith('.github/'));
  for (const entry of tree) {
    if (!isPublicFile(entry.name) || entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw new Error('unapproved tracked file: ' + entry.name);
  }
  const sourceFiles = tree.map(entry => entry.name).sort();
  const editions = sourceFiles.includes('plugins/rules-edition.cjs');
  if (!sourceFiles.length) throw new Error('empty release source');
  const name = 'Qoder-Optimization-' + tag.slice(1);
  fs.mkdirSync(dest, { recursive: true });
  for (const file of [name, name + '.zip', name + '.zip.sha256', name + '-offline.zip', name + '-offline.zip.sha256', name + '-design-assets.zip', name + '-design-assets.zip.sha256', name + '-rules.zip', name + '-rules.zip.sha256', 'build.json']) {
    if (fs.existsSync(path.join(dest, file))) throw new Error('output already exists; use a fresh directory: ' + file);
  }
  const temp = fs.mkdtempSync(path.join(dest, '.build-'));
  try {
    const packageDir = path.join(temp, name);
    fs.mkdirSync(packageDir);
    const exported = spawnSync('git', ['cat-file', '--batch'], {
      cwd: root, input: tree.map(entry => entry.object).join('\n') + '\n',
      timeout: 120000, maxBuffer: 256 * 1024 * 1024,
    });
    if (exported.error || exported.status !== 0) throw new Error('Git blob export failed: ' + (exported.error?.message || String(exported.stderr || '')));
    let offset = 0;
    for (const entry of tree) {
      const end = exported.stdout.indexOf(10, offset);
      if (end < 0) throw new Error('incomplete Git object header');
      const header = exported.stdout.subarray(offset, end).toString('ascii').split(' ');
      const size = Number(header[2]);
      if (header[0] !== entry.object || header[1] !== 'blob' || !Number.isSafeInteger(size) || size < 0) throw new Error('unexpected Git object header');
      const start = end + 1;
      const data = exported.stdout.subarray(start, start + size);
      if (data.length !== size || exported.stdout[start + size] !== 10 ||
          crypto.createHash('sha1').update(`blob ${size}\0`).update(data).digest('hex') !== entry.object) throw new Error('Git blob content mismatch: ' + entry.name);
      offset = start + size + 1;
      const full = path.join(packageDir, entry.name);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, /\.(cmd|bat|ps1)$/i.test(entry.name) ? windowsLineEndings(data) : data);
    }
    if (offset !== exported.stdout.length) throw new Error('unexpected trailing Git export data');
    const result = checkRelease(packageDir, tag);
    if (result.problems.length) throw new Error('release gate failed:\n' + result.problems.join('\n'));
    if (JSON.stringify(result.files) !== JSON.stringify(sourceFiles)) throw new Error('archive file set differs from Git');
    // Preserve the historic primary archive name and attachment layout. Only
    // packaged copies carry a default edition, never the development checkout.
    if (editions) {
      const marker = { edition: 'full', version: result.version };
      if (sourceFiles.some(isDesignAsset)) {
        const { loadPlan, payload } = require(path.join(packageDir, 'plugins/build.cjs'));
        const { fingerprint } = require(path.join(packageDir, 'plugins/handoff.cjs'));
        const bundle = loadPlan(packageDir);
        const design = bundle.plugins.find(plugin => plugin.name === 'qo-design');
        marker.designPluginDigest = fingerprint(payload(design, { ...bundle, assets: true }));
      }
      fs.writeFileSync(path.join(packageDir, 'edition.json'), JSON.stringify(marker, null, 1) + '\n', { flag: 'wx' });
      sourceFiles.push('edition.json');
      sourceFiles.sort();
    }
    const verification = path.join(temp, 'verify');
    fs.mkdirSync(verification);
    const artifacts = [];
    const groups = [
      { suffix: '', files: sourceFiles.filter(file => !file.startsWith('mcp/offline/') && !isDesignAsset(file)) },
      { suffix: '-offline', files: sourceFiles.filter(file => file.startsWith('mcp/offline/')) },
      { suffix: '-design-assets', files: sourceFiles.filter(isDesignAsset) },
    ].filter(group => group.files.length);
    for (const group of groups) {
      const directory = path.join(temp, group.suffix || 'core', name);
      fs.mkdirSync(directory, { recursive: true });
      for (const file of group.files) {
        const target = path.join(directory, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(packageDir, file), target);
      }
      const assetName = name + group.suffix + '.zip';
      const zip = path.join(temp, assetName);
      run(process.execPath, [path.join(packageDir, 'scripts/pack-folder.js'), directory, zip], temp, { ...process.env, SOURCE_DATE_EPOCH: epoch });
      verifyZip(zip, name, group.files);
      extractZip(zip, verification);
      const digest = sha256(zip);
      fs.copyFileSync(zip, path.join(dest, assetName), fs.constants.COPYFILE_EXCL);
      fs.writeFileSync(path.join(dest, assetName + '.sha256'), `${digest}  ${assetName}\n`, { flag: 'wx' });
      artifacts.push({ name: assetName, sha256: digest, size: fs.statSync(zip).size, files: group.files });
    }
    const extracted = path.join(verification, name);
    if (JSON.stringify(walk(extracted)) !== JSON.stringify(sourceFiles)) throw new Error('split archive union differs from Git');
    const hashes = {};
    for (const file of sourceFiles) {
      hashes[file] = sha256(path.join(packageDir, file));
      if (hashes[file] !== sha256(path.join(extracted, file))) throw new Error('extracted content differs: ' + file);
    }
    if (editions) artifacts.push(buildRulesArchive(packageDir, dest, epoch));
    fs.renameSync(packageDir, path.join(dest, name));
    const evidence = { tag, commit, epoch: Number(epoch), package: name, sha256: artifacts[0].sha256, artifacts, files: hashes };
    fs.writeFileSync(path.join(dest, 'build.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    return evidence;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { buildRelease, buildRulesArchive, verifyZip, extractZip, windowsLineEndings, sha256 };
if (require.main === module) {
  try {
    const [tag, dest, ref] = process.argv.slice(2);
    if (!dest || process.argv.length > 5) throw new Error('usage: node .github/build-release.js <vX.Y.Z> <outside-dist-dir> [commit-or-HEAD]');
    const result = buildRelease({ root: process.cwd(), tag, dest, ref: ref || tag });
    console.log(`BUILT ${result.package}.zip commit=${result.commit} files=${Object.keys(result.files).length} sha256=${result.sha256}`);
    try {
      const { planPrune, applyPrune } = require('./prune-build-artifacts.js');
      const { plan } = planPrune({ root: path.dirname(path.resolve(dest)) });
      if (!plan.length) {
        console.log('PRUNE_OK no old build versions to remove');
      } else {
        const { removed, failed } = applyPrune(plan);
        const versions = [...new Set(plan.map(item => 'v' + item.version))].join(', ');
        console.log(`PRUNED ${removed.length} old build entries (${versions})`);
        for (const item of failed) console.log(`PRUNE_WARN failed: ${item.entry} :: ${item.error}`);
      }
    } catch (error) {
      console.log('PRUNE_SKIPPED: ' + error.message);
    }
  } catch (error) { console.error('BUILD_FAILED: ' + error.message); process.exitCode = 1; }
}

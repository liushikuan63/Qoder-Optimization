'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkFrontendNotices } = require('./check-release.js');
const { filesUnder, isDesignAsset } = require('../scripts/pack-share-extras.cjs');
const root = path.resolve(__dirname, '..');
const files = ['design-taste-frontend', 'impeccable'].flatMap(skill =>
  filesUnder(root, `skills/${skill}`));

test('frontend notices accompany both the core and independently distributed design assets', () => {
  assert.deepEqual(checkFrontendNotices(root, files), []);
  assert.deepEqual(checkFrontendNotices(root, files.filter(file => !isDesignAsset(file))), []);
  assert.deepEqual(checkFrontendNotices(root, files.filter(isDesignAsset)), []);
  assert.deepEqual(checkFrontendNotices(root, ['skills/demo/SKILL.md']), []);
});

test('omitting a required notice from the selected archive fails even when it exists on disk', () => {
  for (const notice of ['skills/design-taste-frontend/LICENSE.txt',
    'skills/design-taste-frontend/assets/LICENSE.txt', 'skills/design-taste-frontend/references/provenance.md',
    'skills/impeccable/LICENSE', 'skills/impeccable/NOTICE.md', 'skills/impeccable/SOURCE.md']) {
    assert.ok(checkFrontendNotices(root, files.filter(file => file !== notice))
      .includes('missing frontend notice: ' + notice), notice);
  }
});

test('a truncated license or notice is rejected', t => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-notice-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const notice = 'skills/impeccable/NOTICE.md';
  fs.mkdirSync(path.dirname(path.join(fixture, notice)), { recursive: true });
  fs.writeFileSync(path.join(fixture, notice), 'MIT');
  assert.ok(checkFrontendNotices(fixture, [notice]).includes('incomplete frontend notice: ' + notice));
});

test('keeping license headings and markers cannot hide a missing grant or disclaimer', t => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-license-body-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const cases = [
    ['skills/design-taste-frontend/assets/LICENSE.txt', [
      'Copyright (c) 2026 Leonxlnx', 'Permission is hereby granted',
      'The above copyright notice', 'THE SOFTWARE IS PROVIDED "AS IS"',
    ].join('\n')],
    ['skills/impeccable/LICENSE', [
      'Apache License', 'Version 2.0, January 2004',
      'END OF TERMS AND CONDITIONS', 'Copyright 2025 Paul Bakaus',
    ].join('\n')],
  ];
  for (const [file, text] of cases) {
    fs.mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
    fs.writeFileSync(path.join(fixture, file), text);
    assert.ok(checkFrontendNotices(fixture, [file]).includes('incomplete frontend notice: ' + file), file);
  }
});

test('Impeccable provenance preserves the NOTICE-to-local-path mapping', t => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-provenance-map-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const noticeFiles = ['skills/impeccable/LICENSE', 'skills/impeccable/NOTICE.md', 'skills/impeccable/SOURCE.md'];
  for (const file of noticeFiles) {
    const target = path.join(fixture, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  const sourcePath = path.join(fixture, 'skills/impeccable/SOURCE.md');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const wrongMapping = source.replace('`reference/ios.md`', '`skill/reference/ios.md`');
  assert.notEqual(wrongMapping, source);
  fs.writeFileSync(sourcePath, wrongMapping);
  assert.ok(checkFrontendNotices(fixture, noticeFiles)
    .includes('incomplete frontend notice: skills/impeccable/SOURCE.md'));
});

test('frontend license verification accepts equivalent BOM and platform line endings', t => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-license-eol-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const notices = ['skills/design-taste-frontend/assets/LICENSE.txt',
    'skills/impeccable/LICENSE', 'skills/impeccable/NOTICE.md', 'skills/impeccable/SOURCE.md'];
  for (const file of notices) {
    fs.mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
    fs.writeFileSync(path.join(fixture, file), '\uFEFF' + fs.readFileSync(path.join(root, file), 'utf8')
      .replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n'));
  }
  assert.deepEqual(checkFrontendNotices(fixture, notices), []);
});

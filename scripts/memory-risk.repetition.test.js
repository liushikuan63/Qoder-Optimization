'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectRepetitionFlood, scanMemoryText } = require('./memory-risk.cjs');

const repeat = (unit, n) => Array.from({ length: n }, () => unit).join('\n');

test('detects a dominant repeated line in a large blob without echoing it', () => {
  const unit = '[Vue warn]: Property "x" was accessed during render but is not defined on instance.';
  const text = repeat(unit, 60) + '\n' + 'tail '.repeat(500);
  const r = detectRepetitionFlood(text, { minBytes: 2048, minRepeats: 8 });
  assert.ok(r, 'expected a flood');
  assert.equal(r.category, 'REPETITION_FLOOD');
  assert.equal(r.repeats, 60);
  assert.equal(r.blockLength, unit.length);
  assert.match(r.sampleSha256, /^[0-9a-f]{64}$/);
  // 绝不回显命中块原文
  assert.equal(JSON.stringify(r).includes('Vue warn'), false);
});

test('ignores small blobs and non-repetitive large blobs', () => {
  assert.equal(detectRepetitionFlood('a\nb\nc', { minBytes: 2048 }), null);
  const unique = Array.from({ length: 60 }, (_, i) => 'unique line number ' + i + ' ' + 'z'.repeat(40)).join('\n');
  assert.equal(detectRepetitionFlood(unique, { minBytes: 2048, minRepeats: 8 }), null);
});

test('dynamic counters and long repeated lines are normalized without truncation', () => {
  const tail = 'x'.repeat(520);
  const text = Array.from({ length: 12 }, (_, index) => `worker request=${index + 1} finished ${tail}`).join('\n');
  const result = detectRepetitionFlood(text, { minBytes: 2048, minRepeats: 8 });
  assert.ok(result, 'short changing counters should not hide repeated long lines');
  assert.equal(result.repeats, 12);
  assert.equal(result.blockLength, 'worker request=<value> finished'.length + tail.length);
});

test('dynamic base36 trace identifiers do not hide repeated lines', () => {
  let seed = 17;
  const text = Array.from({ length: 180 }, () => {
    seed = (seed * 48271) % 2147483647;
    const trace = seed.toString(36).padStart(12, '0');
    return `worker completed operation trace=${trace}`;
  }).join('\n');

  const result = detectRepetitionFlood(text);
  assert.ok(result, 'base36 trace values should normalize as dynamic identifiers');
  assert.equal(result.repeats, 180);
  assert.equal(result.category, 'REPETITION_FLOOD');
  assert.ok(scanMemoryText(text).medium.some(item => item.category === 'REPETITION_FLOOD'));
});

test('ordinary trace words remain distinct during repetition normalization', () => {
  const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
  const text = Array.from({ length: 48 }, (_, index) => {
    const word = words[index % words.length] + String.fromCharCode(97 + Math.floor(index / words.length));
    return `worker event=${word} trace=operation ${'diagnostic detail '.repeat(7)}`;
  }).join('\n');

  assert.ok(Buffer.byteLength(text) >= 4096);
  assert.equal(detectRepetitionFlood(text), null);
});

test('ordinary repeated health logs are medium risk and never classified high', () => {
  const unit = 'health check completed successfully for service api-worker';
  const text = repeat(unit, 100);
  const result = scanMemoryText(text);
  assert.ok(result.medium.some(finding => finding.category === 'REPETITION_FLOOD'));
  assert.equal(result.high.some(finding => finding.category === 'REPETITION_FLOOD'), false);
  assert.equal(JSON.stringify(result).includes(unit), false);
});

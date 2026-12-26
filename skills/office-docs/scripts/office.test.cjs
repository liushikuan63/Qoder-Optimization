'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return name => path.join(dir, name);
}

function run(script, args, status = 0) {
  const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stdout + result.stderr);
  return result.stdout;
}

function read(file, ...options) {
  return JSON.parse(run('office.js', ['read-xlsx', file, '--json', ...options]))[0];
}

for (const script of ['office.js', 'office-styles.js', 'docx-surgery.js']) {
  test(script + ' --selftest', () => run(script, ['--selftest']));
}

test('CSV range counts blank records, quoted newlines and the final record exactly once', t => {
  const file = fixture(t)('数据.csv');
  fs.writeFileSync(file, '\uFEFFid,label\r\n1,"first\nline"\r\n\r\n3,next\r\n4,last\r\n');
  assert.deepEqual(read(file, '--range', 'A4:B4').rows, [[3, 'next']]);
  assert.deepEqual(read(file, '--list-sheets'), { name: '数据', rowCount: 5, colCount: 2 });
  assert.equal(read(file, '--limit', '3').truncated, 2);
});

test('invalid sheet or bounds never fall back to a full CSV dump', t => {
  const file = fixture(t)('rows.csv');
  fs.writeFileSync(file, 'id\n42\n');
  for (const bad of [['--sheet', 'other'], ['--range'], ['--limit', '1.5'], ['--limit', 'oops']]) {
    assert.equal(run('office.js', ['read-xlsx', file, ...bad], 2), '');
  }
});

test('XLSX range uses worksheet coordinates, including blank rows and sparse columns', t => {
  const file = fixture(t);
  const spec = { sheets: [{ columns: ['id', 'name'], rows: [[1], [], [3, 'next'], [4]] }] };
  fs.writeFileSync(file('spec.json'), JSON.stringify(spec));
  run('office.js', ['write-xlsx', file('spec.json'), '-o', file('book.xlsx')]);
  const range = read(file('book.xlsx'), '--range', 'A3:B5', '--limit', '2');
  assert.deepEqual(range, { name: 'Sheet1', rowCount: 3, colCount: 2, truncated: 1, rows: [[null, null], [3, 'next']] });
  assert.deepEqual(read(file('book.xlsx'), '--range', 'A4:A4').rows, [[3]]);
  assert.deepEqual(read(file('book.xlsx'), '--range', 'A8:D8').rows, []);
});

test('CSV and set-xlsx preserve identifiers while ordinary numbers remain numeric', async t => {
  const file = fixture(t);
  const expected = ['0012', '1234567890123456789', 0, -12.5, 42, '0.1234567890123456789'];
  fs.writeFileSync(file('data.csv'), 'id,big,zero,decimal,count,precise\n0012,1234567890123456789,0,-12.50,42,0.1234567890123456789');
  assert.deepEqual(read(file('data.csv')).rows[1], expected);
  const spec = { sheets: [{ name: 'Sheet', csv: file('data.csv') }] };
  fs.writeFileSync(file('spec.json'), JSON.stringify(spec));
  run('office.js', ['write-xlsx', file('spec.json'), '-o', file('data.xlsx')]);
  run('office.js', ['set-xlsx', file('data.xlsx'), 'Sheet', 'A3', '0012']);
  run('office.js', ['set-xlsx', file('data.xlsx'), 'Sheet', 'B3', '1234567890123456789']);
  const { Workbook } = require('exceljs');
  const workbook = new Workbook();
  await workbook.xlsx.readFile(file('data.xlsx'));
  const sheet = workbook.getWorksheet('Sheet');
  assert.deepEqual(sheet.getRow(2).values.slice(1), expected);
  assert.deepEqual(sheet.getRow(3).values.slice(1), expected.slice(0, 2));
});

test('large CSV dimensions and bounded reads are independent of the argument limit', t => {
  const file = fixture(t)('large.csv');
  fs.writeFileSync(file, '1,2\n'.repeat(159999) + '3,4,5\n');
  assert.deepEqual(read(file, '--list-sheets'), { name: 'large', rowCount: 160000, colCount: 3 });
  assert.deepEqual(read(file, '--range', 'B1:C160000', '--limit', '1'), {
    name: 'large', rowCount: 160000, colCount: 2, truncated: 159999, rows: [[2]],
  });
});

test('DOCX text stays in order around tables and retains numeric-looking strings', t => {
  const file = fixture(t);
  const blocks = [
    { type: 'paragraph', text: 'Before' },
    { type: 'table', rows: [['ID', 'count'], ['0012', '3456789123456789123']] },
    { type: 'paragraph', text: 'After' },
  ];
  fs.writeFileSync(file('spec.json'), JSON.stringify({ blocks }));
  run('office.js', ['write-docx', file('spec.json'), '-o', file('doc.docx')]);
  assert.deepEqual(JSON.parse(run('office.js', ['read-docx', file('doc.docx'), '--json'])), blocks);
});

async function writeDocx(file, body) {
  const JSZip = require('jszip');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('word/document.xml', '<w:document xmlns:w="urn:test"><w:body>' + body + '</w:body></w:document>');
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));
}

test('DOCX reads inline runs, line breaks, tabs and hyperlinks in order', async t => {
  const file = fixture(t)('inline.docx');
  await writeDocx(file, '<w:p/><w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/></w:r>' +
    '<w:hyperlink><w:r><w:t>C</w:t></w:r></w:hyperlink><w:r><w:t xml:space="preserve"> D</w:t></w:r></w:p>');
  assert.deepEqual(JSON.parse(run('office.js', ['read-docx', file, '--json'])), [{ type: 'paragraph', text: 'A\tB\nC D' }]);
});

test('DOCX replacement handles split and whole matches together and preserves other runs', async t => {
  const file = fixture(t);
  await writeDocx(file('in.docx'), '<w:p><w:r><w:t>0012</w:t><w:t>old</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>oldo</w:t></w:r><w:r><w:t>ldold!</w:t></w:r></w:p>');
  run('docx-surgery.js', ['replace', file('in.docx'), file('out.docx'), '--find', 'old', '--replace', 'new&old']);
  const paragraphs = JSON.parse(run('office.js', ['read-docx', file('out.docx'), '--json']));
  assert.deepEqual(paragraphs.map(p => p.text), ['0012new&old', 'new&oldnew&oldnew&old!']);
});

test('DOCX validation rejects mismatched XML tags', async t => {
  const file = fixture(t)('broken.docx');
  await writeDocx(file, '<w:p><w:r></w:p>');
  run('docx-surgery.js', ['validate', file], 1);
});

async function documentXml(file) {
  const zip = await require('jszip').loadAsync(fs.readFileSync(file));
  return zip.file('word/document.xml').async('string');
}

test('chapter breaks apply to later top-level headings in all themes', async t => {
  const file = fixture(t);
  fs.writeFileSync(file('brief.md'), '# Alpha\n## Beta\n# Gamma');
  for (const name of ['business', 'minimal', 'gongwen']) {
    run('office-styles.js', ['render', '--md', file('brief.md'), '--theme', name, '--chapter-break', '-o', file('brief.docx')]);
    const xml = await documentXml(file('brief.docx'));
    const headings = xml.match(/<w:p>[^]*?<\/w:p>/g).filter(p => /Alpha|Beta|Gamma/.test(p));
    assert.deepEqual(headings.map(p => p.includes('<w:pageBreakBefore/>')), [false, false, true], name);
  }
});

test('numbered headings increment, reset per parent and preserve title digits', t => {
  const file = fixture(t);
  fs.writeFileSync(file('brief.md'), '# 一、甲\n## 组\n### 1. 项\n### 2. 项\n## 组\n# 二、乙\n## 组\n# 3.14 方案');
  run('office-styles.js', ['render', '--md', file('brief.md'), '--theme', 'gongwen', '--no-toc', '-o', file('brief.docx')]);
  const text = JSON.parse(run('office.js', ['read-docx', file('brief.docx'), '--json'])).map(b => b.text);
  assert.deepEqual(text, ['一、甲', '（一）组', '1.项', '2.项', '（二）组', '二、乙', '（一）组', '三、3.14 方案']);
});

test('Markdown paths are relative to the source and images retain aspect ratio in both renderers', async t => {
  const file = fixture(t);
  const { Jimp } = require('jimp');
  await new Jimp({ width: 80, height: 20, color: 0x111122ff }).write(file('wide.png'));
  fs.writeFileSync(file('brief.md'), '![banner](wide.png "40")');
  for (const [script, command] of [['office-styles.js', 'render'], ['office.js', 'write-docx']]) {
    run(script, [command, '--md', file('brief.md'), '-o', file('brief.docx')]);
    const xml = await documentXml(file('brief.docx'));
    const dims = xml.match(/<wp:extent cx="(\d+)" cy="(\d+)"/);
    assert.ok(dims, script);
    assert.deepEqual(dims.slice(1).map(Number), [40 * 9525, 10 * 9525], script);
  }
});

test('custom themes retain zero spacing and validate every heading and margin', async t => {
  const file = fixture(t);
  fs.writeFileSync(file('brief.md'), '# First\n## Second');
  const args = ['render', '--md', file('brief.md'), '--theme-json', file('theme.json'), '-o', file('report.docx')];
  fs.writeFileSync(file('theme.json'), JSON.stringify({ headings: [{}, { before: 0, after: 0 }] }));
  run('office-styles.js', args);
  const xml = await documentXml(file('report.docx'));
  const second = xml.match(/<w:p>[^]*?<\/w:p>/g).find(p => p.includes('Second'));
  assert.match(second, /w:before="0"/);
  assert.match(second, /w:after="0"/);
  for (const theme of [{ headings: [{}, { size: -1 }] }, { margin: { right: -1 } }, { headings: [] }, { body: null }]) {
    fs.writeFileSync(file('theme.json'), JSON.stringify(theme));
    run('office-styles.js', args, 2);
  }
});

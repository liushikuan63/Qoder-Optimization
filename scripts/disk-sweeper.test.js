#!/usr/bin/env node
/**
 * 职责：disk-sweeper.js 的自测。**水位低不等于能删对**，所以判据分三组：
 * ① 水位分级（用 `--simulate-free` 驱动，不需要真把盘填满）；
 * ② 一档按年龄删对（旧的删、新的留）；
 * ③ 硬否决与二档**永不删**——哪怕文件再旧、哪怕 `--root` 显式指过去。
 * 依赖：node。用法：`node disk-sweeper.test.js`。
 */
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

let pass = 0
let fail = 0
const GB = 1073741824
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'disksweep-case-'))
const root = path.join(sandbox, 'stale')
process.env.HOME = process.env.USERPROFILE = sandbox
process.env.QODER_HOME = path.join(sandbox, '.qoder')
const sweeper = require('./disk-sweeper.js')

function touch(file, ageDays, content = 'x'.repeat(2048)) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  const t = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000)
  fs.utimesSync(file, t, t)
  return file
}
function check(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1
    process.stdout.write(`  PASS  ${name}\n`)
  } else {
    fail += 1
    process.stdout.write(`  FAIL  ${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}\n`)
  }
}
function rawAll(args) {
  const chunks = []
  const real = process.stdout.write.bind(process.stdout)
  process.stdout.write = (c) => { chunks.push(String(c)); return true }
  let rc = 0
  try {
    rc = sweeper.main(args)
  } finally {
    process.stdout.write = real
  }
  let parsed = null
  try {
    parsed = JSON.parse(chunks.join(''))
  } catch (e) {
    /* 非 --json 分支 */
  }
  return { rc, out: chunks.join(''), j: parsed }
}
function run(args) {
  // --extra-root 指到一个空目录：自测绝不能去扫真实的 npm / %TEMP% 缓存（几十万个条目）
  return rawAll(['--root', root, '--json', '--extra-root', path.join(root, 'no-extra-here')].concat(args))
}

const stale = touch(path.join(root, 'old-run.log'), 60)
const fresh = touch(path.join(root, 'new-run.log'), 1)
// 硬否决样本：路径里带 memory / .git / qoder-*-cwd，即使 60 天也不许动
const inMemory = touch(path.join(root, 'memory', 'note.md'), 60)
const inGit = touch(path.join(root, '.git', 'old-object'), 60)
const hostCwd = touch(path.join(root, 'qoder-session-AB12CD34-cwd', 'stale.png'), 60)
const sessions = ['.qoder', '.qoder-cn'].map(name => touch(path.join(root, name, 'projects', 'chat', 'run.jsonl'), 60))

const LOW = 2 * GB
const OK = 500 * GB

check('水位 500GB 判 ok', run(['--simulate-free', String(OK)]).j.level, 'ok')
check('水位 8GB 判 warn', run(['--simulate-free', String(8 * GB)]).j.level, 'warn')
check('水位 2GB 判 critical', run(['--simulate-free', String(LOW)]).j.level, 'critical')
check('--check 永远退 0（hook 里不能因为它把会话卡住）',
  (() => {
    const real = process.stdout.write.bind(process.stdout)
    process.stdout.write = () => true
    let rc = 9
    try { rc = sweeper.main(['--check', '--simulate-free', String(LOW)]) } finally { process.stdout.write = real }
    return rc
  })(), 0)

const scan = run(['--simulate-free', String(LOW)])
check('一档只数到那个过期文件（新文件被年龄挡住）', scan.j.tier1Files, 1)
check('水位低 + 有一档可清理 ⇒ 退 1 提示要弹窗', scan.rc, 1)
check('水位正常时同样有旧文件也不报退 1', run(['--simulate-free', String(OK)]).rc, 0)

const applied = run(['--simulate-free', String(LOW), '--apply'])
check('--apply 删掉过期日志', fs.existsSync(stale), false)
check('--apply 没碰 1 天内的新文件（对照组）', fs.existsSync(fresh), true)
check('--apply 没碰 memory 目录下的旧文件（硬否决）', fs.existsSync(inMemory), true)
check('--apply 没碰 .git 下的旧文件（硬否决）', fs.existsSync(inGit), true)
check('--apply 没碰宿主 qoder-*-cwd 里的旧文件（硬否决）', fs.existsSync(hostCwd), true)
check('--apply 后退出码回到 0', applied.rc, 0)
check('二档目录被列出但从未被删',
  [Array.isArray(applied.j.tier2), ...sessions.map(file => fs.existsSync(file))], [true, true, true])
const special = touch(path.join(process.env.QODER_HOME, 'projects', 'run.jsonl'), 60)
const projectAlias = path.join(sandbox, 'project-alias')
fs.symlinkSync(path.dirname(special), projectAlias, 'junction')
const directSession = run(['--root', projectAlias, '--simulate-free', String(LOW), '--apply'])
check('显式指定会话目录的链接也不清理', [directSession.j.deleted, fs.existsSync(special)], [0, true])
const migrated = touch(path.join(sandbox, 'migrated', 'task', 'log'), 60)
fs.mkdirSync(path.join(sandbox, '.qoder-cn'))
fs.symlinkSync(path.join(sandbox, 'migrated'), path.join(sandbox, '.qoder-cn', 'projects'), 'junction')
const physicalRoot = run(['--root', path.dirname(migrated), '--simulate-free', String(LOW), '--apply'])
check('迁移后的会话从物理路径进入也保留', [physicalRoot.j.deleted, fs.existsSync(migrated)], [0, true])

// ---------- 归档档：删之前先搬走，且必须能整批取回 ----------
const archiveDir = path.join(root, '..', 'disksweep-archive-case')
const toArchive = touch(path.join(root, 'old-run2.log'), 45)
const stillMemory = touch(path.join(root, 'memory', 'keep.md'), 45)

const ar = run(['--simulate-free', String(LOW), '--apply', '--archive', archiveDir])
check('归档后源文件消失', fs.existsSync(toArchive), false)
const man = path.join(ar.j.archivedTo, 'manifest.json')
check('清单 manifest.json 已写出', fs.existsSync(man), true)
check('INDEX.md 已写出（含可粘贴的长期记忆条目）',
  fs.existsSync(path.join(ar.j.archivedTo, 'INDEX.md')), true)
const manifest = JSON.parse(fs.readFileSync(man, 'utf8'))
check('清单里记了原始路径与字节数',
  [manifest.moved.length, manifest.moved[0].from === toArchive, manifest.moved[0].bytes > 0], [1, true, true])
check('归档副本真的落盘了', fs.existsSync(manifest.moved[0].to), true)
check('归档时也没碰 memory 目录（硬否决同样生效）', fs.existsSync(stillMemory), true)
check('INDEX.md 里有 restore 命令',
  fs.readFileSync(path.join(ar.j.archivedTo, 'INDEX.md'), 'utf8').includes('--restore'), true)

const back = run(['--restore', man])
check('回取后原路径恢复', fs.existsSync(toArchive), true)
check('回取默认保留归档副本（回取正因为还要用）', fs.existsSync(manifest.moved[0].to), true)
check('回取退出码 0', back.rc, 0)
run(['--restore', man, '--purge'])
check('--purge 才清掉归档副本', fs.existsSync(manifest.moved[0].to), false)

// copyFile may refresh mtime; rejection needs its own stale input.
const nestedSource = touch(path.join(root, 'nested-control.log'), 60)
const nested = run(['--simulate-free', String(LOW), '--apply', '--archive', path.join(root, 'inside')])
check('归档目标在一档范围内时拒绝且源文件保留', [nested.rc, fs.existsSync(nestedSource)], [2, true])

// ---------- 三档：C 盘其余无用缓存 / 过期内容，**逐条点名**才可删 ----------
const cacheA = path.join(root, 'fakelib-cache')
const cacheB = path.join(root, 'otherlib-cache')
const cacheC = path.join(root, 'thirdlib-cache')
const cacheOldA = touch(path.join(cacheA, 'blob-60d.bin'), 60)
const cacheNewA = touch(path.join(cacheA, 'blob-1d.bin'), 1)
const cacheOldB = touch(path.join(cacheB, 'blob-60d.bin'), 60)
const cacheOldC = touch(path.join(cacheC, 'blob.bin'), 60)
const emptyT1 = path.join(sandbox, 'empty')
fs.mkdirSync(emptyT1)
const EX = ['--root', emptyT1, '--json', '--extra-root', cacheA, '--extra-root', cacheB,
  '--simulate-free', String(LOW)]

const exScan = rawAll(EX)
check('三档按 id 列出可点名候选', exScan.j.extra.map((e) => e.id), ['fakelib-cache', 'otherlib-cache'])
check('三档候选只数超限文件（1 天内的不算）', exScan.j.extra[0].count, 1)
check('一档为空、只有三档候选时也要退 1（该弹窗）', exScan.rc, 1)
check('未点名时三档一个不删', fs.existsSync(cacheOldA), true)

const exNoApply = rawAll(EX.concat(['--apply-extra', 'fakelib-cache']))
check('--apply-extra 缺 --apply 时拒绝（退 2）', exNoApply.rc, 2)
check('拒绝时缓存文件仍在', fs.existsSync(cacheOldA), true)

const exBadId = rawAll(EX.concat(['--apply', '--apply-extra', 'nope']))
check('未知 id 直接退 2（不猜用户想清哪个）', exBadId.rc, 2)
check('未知 id 时一个不删', [fs.existsSync(cacheOldA), fs.existsSync(cacheOldB)], [true, true])

const exNamed = rawAll(EX.concat(['--apply', '--apply-extra', 'fakelib-cache']))
check('点名的缓存删掉超限文件', fs.existsSync(cacheOldA), false)
check('点名也只删超限文件，1 天内的留着（对照组）', fs.existsSync(cacheNewA), true)
check('未点名的另一个缓存整目录不动（隔离）', fs.existsSync(cacheOldB), true)
check('extraDeleted 计数与实删一致', exNamed.j.extraDeleted, 1)
check('三档删文件不删目录本身（缓存目录必须还在）', fs.existsSync(cacheA), true)

const exOkLevel = rawAll(['--root', emptyT1, '--json', '--extra-root', cacheB, '--simulate-free', String(OK),
  '--apply', '--apply-extra', 'otherlib-cache'])
check('水位正常但用户点了名，仍可清（显式决策不被水位挡）', fs.existsSync(cacheOldB), false)
check('这一趟退出码 0', exOkLevel.rc, 0)

const arch2 = path.join(root, '..', 'disksweep-archive-extra')
const exArch = rawAll(['--root', emptyT1, '--json', '--extra-root', cacheC, '--simulate-free', String(LOW),
  '--apply', '--apply-extra', 'thirdlib-cache', '--archive', arch2])
check('三档同样支持归档到他盘（源没了、清单在）',
  [fs.existsSync(cacheOldC), fs.existsSync(path.join(exArch.j.archivedTo, 'manifest.json'))], [false, true])

const cacheD = path.join(root, 'fourthlib-cache')
touch(path.join(cacheD, 'blob.bin'), 60)
const exText = rawAll(['--root', emptyT1, '--extra-root', cacheD, '--simulate-free', String(LOW)])
check('报告里带第二问：是否顺带清 C 盘其余无用缓存', exText.out.includes('第二问'), true)
check('报告给出可点名的 --apply-extra 命令', exText.out.includes('--apply-extra'), true)

check('suggestArchiveRoot 会排除系统盘',
  sweeper.suggestArchiveRoot(999999), null)

const selected = touch(path.join(cacheC, 'second.bin'), 60)
const extraArgs = ['--root', emptyT1, '--json', '--extra-root', cacheC, '--simulate-free', String(LOW),
  '--apply', '--apply-extra', 'thirdlib-cache']
const badArchive = rawAll([...extraArgs, '--archive', path.join(cacheC, 'inside')])
check('三档拒绝归档到正在清理的目录', [badArchive.rc, fs.existsSync(selected)], [2, true])
const alias = path.join(sandbox, 'cache-alias')
fs.symlinkSync(cacheC, alias, 'junction')
const viaLink = rawAll([...extraArgs, '--archive', path.join(alias, 'inside')])
check('目的通过链接落在清理范围也拒绝归档', [viaLink.rc, fs.existsSync(selected)], [2, true])
const typo = rawAll([...extraArgs, '--archvie', arch2])
check('归档参数拼错时绝不降级为直删', [typo.rc, fs.existsSync(selected)], [2, true])
const staleAgain = touch(path.join(emptyT1, 'old.log'), 60)
const duplicate = rawAll(['--root', emptyT1, '--root', emptyT1, '--json', '--extra-root', cacheD,
  '--simulate-free', String(LOW), '--apply'])
check('同一文件重复入选只清理和计数一次', [duplicate.j.deleted, fs.existsSync(staleAgain)], [1, false])

const source = path.join(sandbox, 'logs')
const first = touch(path.join(source, 'one', 'run.log'), 60, 'one')
const second = touch(path.join(source, 'two', 'run.log'), 60, 'two')
const archiveArgs = ['--root', source, '--extra-root', emptyT1, '--json', '--simulate-free', String(LOW), '--apply', '--archive']
const sameRoot = rawAll([...archiveArgs, source])
check('一档归档目的不能与源目录相同', sameRoot.rc, 2)
touch(first, 60, 'one')
touch(second, 60, 'two')
const paired = rawAll([...archiveArgs, archiveDir])
const pairManifest = path.join(paired.j.archivedTo, 'manifest.json')
const items = JSON.parse(fs.readFileSync(pairManifest, 'utf8')).moved
check('同一清理根的同名文件分别归档', new Set(items.map(entry => entry.to)).size, 2)
const restore = rawAll(['--restore', pairManifest])
check('同名同尺寸不同内容逐项恢复', [restore.rc, fs.readFileSync(first, 'utf8'), fs.readFileSync(second, 'utf8')], [0, 'one', 'two'])
fs.writeFileSync(first, 'new')
check('回取保留用户新写的同尺寸目标并报错', [rawAll(['--restore', pairManifest]).rc, fs.readFileSync(first, 'utf8')], [2, 'new'])
fs.unlinkSync(first)
const copied = items.find(item => item.from === first).to
fs.writeFileSync(copied, 'bad')
const bad = rawAll(['--restore', pairManifest])
check('归档内容变化时不把坏文件写回', [bad.rc, fs.existsSync(first)], [2, false])
fs.writeFileSync(copied, 'one')
const unrelated = touch(path.join(paired.j.archivedTo, 'unrelated.txt'), 1, 'keep')
const purged = rawAll(['--restore', pairManifest, '--purge'])
check('清理副本保留未登记文件', [purged.rc, fs.existsSync(copied), fs.existsSync(unrelated)], [0, false, true])

const legacyDir = path.join(archiveDir, '2025-02-03T04-05-06')
const legacyEntry = { from: path.join(sandbox, 'restored.txt'), to: touch(path.join(legacyDir, 'old.txt'), 60, 'old'), bytes: 3 }
const legacyManifest = path.join(legacyDir, 'manifest.json')
fs.writeFileSync(legacyManifest, JSON.stringify({ moved: [legacyEntry, { ...legacyEntry, from: first }] }))
check('旧清单的归档路径重复则拒绝恢复', [rawAll(['--restore', legacyManifest]).rc, fs.existsSync(legacyEntry.from)], [2, false])
fs.writeFileSync(legacyManifest, JSON.stringify({ moved: [legacyEntry] }))
check('旧清单没有摘要仍可恢复', [rawAll(['--restore', legacyManifest]).rc, fs.readFileSync(legacyEntry.from, 'utf8')], [0, 'old'])

const unsaved = touch(path.join(source, 'not-archived'), 60)
const writeFile = fs.writeFileSync
try {
  fs.writeFileSync = function (target, ...rest) {
    if (String(target).includes('manifest.json')) throw new Error('模拟清单写入失败')
    return writeFile(target, ...rest)
  }
  let rc
  try { rc = rawAll([...archiveArgs, archiveDir]).rc } catch { rc = 'threw' }
  check('清单写入失败保留源并报告执行错误', [rc, fs.existsSync(unsaved)], [2, true])
} finally {
  fs.writeFileSync = writeFile
}
try {
  fs.writeFileSync = function (target, ...rest) {
    writeFile(target, ...rest)
    if (path.basename(target) === 'manifest.json') {
      const entry = JSON.parse(rest[0]).moved.find(item => item.from === unsaved)
      writeFile(entry.to, 'y'.repeat(entry.bytes))
    }
  }
  const damaged = rawAll([...archiveArgs, archiveDir])
  check('归档后才被改写的副本不能导致源被删', [damaged.rc, fs.existsSync(unsaved)], [2, true])
} finally {
  fs.writeFileSync = writeFile
}
check('denied 认得 memory 与 .git', [
  sweeper.denied(path.join(root, 'memory', 'a.md')),
  sweeper.denied(path.join(root, '.git', 'a')),
  sweeper.denied(path.join(root, 'plain', 'a.log')),
], [true, true, false])

fs.rmSync(sandbox, { recursive: true, force: true })
process.stdout.write(`\n=== disk-sweeper 自测：通过 ${pass}，失败 ${fail} ===\n`)
process.exit(fail === 0 ? 0 : 1)

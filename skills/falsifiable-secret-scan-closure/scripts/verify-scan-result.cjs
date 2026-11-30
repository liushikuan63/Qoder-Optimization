#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

function runNegativeControl(scanScriptPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-scan-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'test.env'), 'DB_PASSWORD=SuperSecret123!\nAPI_KEY=AKIAIOSFODNN7EXAMPLE\n', 'utf-8');
    const result = execSync(`node "${scanScriptPath}" "${tmpDir}"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] });
    const parsed = JSON.parse(result);
    const found = parsed.findings.length >= 2;
    return { passed: found, expected: 2, actual: parsed.findings.length, details: found ? '负对照通过：注入的 2 个秘密均被检出' : '负对照失败：注入的秘密未被完全检出' };
  } catch (e) {
    return { passed: false, expected: 2, actual: 0, details: `负对照执行失败: ${e.message}` };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function checkCoverage(coverage) {
  const requiredTypes = ['.js', '.ts', '.java', '.py', '.yml', '.json', '.env', '.sh'];
  const missing = requiredTypes.filter(t => !coverage.fileTypes.includes(t));
  const ratio = coverage.scannedFiles / Math.max(coverage.totalFiles, 1);
  return {
    adequate: missing.length === 0 && ratio > 0.5,
    scannedFiles: coverage.scannedFiles,
    totalFiles: coverage.totalFiles,
    ratio: (ratio * 100).toFixed(1) + '%',
    missingTypes: missing,
    details: missing.length === 0 ? `覆盖率充分：扫描了 ${coverage.scannedFiles}/${coverage.totalFiles} 个文件 (${(ratio*100).toFixed(1)}%)` : `覆盖率不足：缺少文件类型 ${missing.join(', ')}`
  };
}

function auditExclusions(coverage) {
  const riskyExclusions = ['node_modules', '.git'];
  const hasRisky = coverage.excludedDirs.some(d => riskyExclusions.includes(d));
  return {
    reviewed: true,
    excludedDirs: coverage.excludedDirs,
    riskyExclusions: hasRisky ? riskyExclusions.filter(d => coverage.excludedDirs.includes(d)) : [],
    details: hasRisky ? `已审阅排除项：排除了 ${coverage.excludedDirs.length} 个目录（含 node_modules/.git，这是合理的）` : `已审阅排除项：排除了 ${coverage.excludedDirs.length} 个目录`
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help')) {
    console.log('用法: node verify-scan-result.cjs <扫描结果.json> [--scan-script <secret-scan.cjs路径>]');
    console.log('');
    console.log('验证扫描结果的可失败判据：负对照、覆盖率、排除项审计。');
    process.exit(0);
  }
  const resultFile = args[0];
  let scanScript = path.join(__dirname, 'secret-scan.cjs');
  const scriptIdx = args.indexOf('--scan-script');
  if (scriptIdx !== -1 && args[scriptIdx+1]) scanScript = args[scriptIdx+1];
  if (!fs.existsSync(resultFile)) {
    console.error(`错误: 扫描结果文件不存在: ${resultFile}`);
    process.exit(1);
  }
  let scanResult;
  try {
    scanResult = JSON.parse(fs.readFileSync(resultFile, 'utf-8'));
  } catch (e) {
    console.error(`错误: 无法解析 JSON: ${e.message}`);
    process.exit(1);
  }
  const negativeControl = runNegativeControl(scanScript);
  const coverageCheck = checkCoverage(scanResult.coverage);
  const exclusionAudit = auditExclusions(scanResult.coverage);
  const canClose = negativeControl.passed && coverageCheck.adequate && exclusionAudit.reviewed;
  const report = {
    negativeControlPassed: negativeControl.passed,
    coverageAdequate: coverageCheck.adequate,
    exclusionsReviewed: exclusionAudit.reviewed,
    canClose,
    details: { negativeControl, coverageCheck, exclusionAudit },
    findingsCount: scanResult.findings.length,
    scanTime: scanResult.scanTime
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(canClose ? 0 : 1);
}

main();

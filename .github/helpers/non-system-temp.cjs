'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Test-only allocation: never disguise the host's SystemDrive or change TEMP.
// An explicit root is authoritative, so a typo cannot silently test elsewhere.
function createNonSystemTemp({ source, env = process.env, platform = process.platform, tempRoot = os.tmpdir(), fsImpl = fs } = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const drive = value => path.win32.parse(value).root.replace(/[\\/]+$/, '').toLowerCase();
  const systemDrive = String(env.SystemDrive || path.win32.parse(env.SystemRoot || 'C:/Windows').root).replace(/[\\/]+$/, '').toLowerCase();
  const explicit = Object.prototype.hasOwnProperty.call(env, 'QODER_MAINTENANCE_TEST_TEMP');
  const candidates = explicit ? [env.QODER_MAINTENANCE_TEST_TEMP] : [tempRoot, env.RUNNER_TEMP, source && paths.parse(paths.resolve(source)).root].filter(Boolean);
  const reasons = [], seen = new Set();
  const key = value => platform === 'win32' ? value.toLowerCase() : value;
  const localPath = value => {
    if (typeof value !== 'string' || !value || !paths.isAbsolute(value) || /^[\\/]{2}/.test(value)) throw new Error('an absolute local directory is required (UNC/device paths are not allowed)');
    if (platform === 'win32' && (!/^[a-z]:[\\/]/i.test(value) || drive(value) === systemDrive)) throw new Error('a non-system local drive is required');
  };
  const ordinaryDirectory = directory => {
    localPath(directory);
    for (let current = directory; ; current = paths.dirname(current)) {
      const stat = fsImpl.lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error('directory links/junctions are not fixture roots');
      if (!stat.isDirectory()) throw new Error('fixture root and ancestors must be directories');
      if (paths.dirname(current) === current) break;
    }
    const real = fsImpl.realpathSync(directory);
    localPath(real);
    return real;
  };
  for (const candidate of candidates) {
    let base = null, parent = null;
    try {
      localPath(candidate);
      const absolute = paths.resolve(candidate);
      if (seen.has(key(absolute))) continue;
      seen.add(key(absolute));
      parent = ordinaryDirectory(absolute);
      base = fsImpl.mkdtempSync(paths.join(parent, 'maintenance-cua-test-'));
      if (key(paths.dirname(base)) !== key(parent) || !/^maintenance-cua-test-/.test(paths.basename(base))) throw new Error('temporary allocation escaped its selected parent');
      const physical = ordinaryDirectory(base);
      if (key(paths.dirname(physical)) !== key(parent)) throw new Error('temporary allocation changed its physical parent');
      const probe = paths.join(base, '.write-probe');
      fsImpl.writeFileSync(probe, 'fixture write probe', { flag: 'wx' });
      fsImpl.unlinkSync(probe);
      return { base, reason: null };
    } catch (error) {
      // Remove only our own unique allocation, never the candidate directory.
      if (base && parent && key(paths.dirname(base)) === key(parent) && /^maintenance-cua-test-/.test(paths.basename(base))) {
        const real = fsImpl.realpathSync(base);
        if (key(paths.dirname(real)) !== key(parent)) throw new Error('refusing cleanup after fixture parent changed');
        fsImpl.rmSync(base, { recursive: true, force: true });
      }
      reasons.push(`${String(candidate)}: ${error.code || error.message}`);
    }
  }
  return { base: null, reason: 'No writable non-system fixture directory: ' + reasons.join('; ') };
}

module.exports = { createNonSystemTemp };

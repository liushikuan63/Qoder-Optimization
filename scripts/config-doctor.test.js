'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DOCTOR = path.join(__dirname, 'config-doctor.cjs');
const NODE = process.execPath;

function scenario(makeHooks, args = []) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-config-doctor-'));
  try {
    const roots = { CN: path.join(home, '.qoder-cn'), INTL: path.join(home, '.qoder') };
    for (const root of Object.values(roots)) fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
    const hooks = makeHooks(roots);
    const originals = {};
    for (const side of Object.keys(roots)) {
      const file = path.join(roots[side], 'settings.json');
      const bytes = Buffer.from(JSON.stringify({ hooks: hooks[side] }, null, 2) + '\n');
      fs.writeFileSync(file, bytes);
      originals[file] = { bytes, mtime: fs.statSync(file).mtimeMs };
    }
    const env = { ...process.env, USERPROFILE: home, HOME: home, QODER_HOME: roots.INTL };
    const result = spawnSync(NODE, [DOCTOR, ...args], { encoding: 'utf8', env, timeout: 15000 });
    const output = (result.stdout || '') + (result.stderr || '');
    for (const [file, before] of Object.entries(originals)) {
      assert.deepStrictEqual(fs.readFileSync(file), before.bytes, `doctor wrote ${path.basename(path.dirname(file))}/settings.json`);
      assert.equal(fs.statSync(file).mtimeMs, before.mtime, 'read-only diagnosis changed settings mtime');
    }
    return { code: result.status, output, roots };
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function hook(event, root, { script = 'stop-gate.js', matcher, args = [], wrapper = false, timeout = 15 } = {}) {
  const scriptPath = path.join(root, 'scripts', script);
  const cmdArgs = wrapper
    ? [path.join(root, 'scripts', 'run-package-hook.cjs'), Buffer.from(JSON.stringify({ client: root, event, script, args })).toString('base64url')]
    : [scriptPath, ...args];
  return { hooks: [{ type: 'command', command: NODE, args: cmdArgs, timeout }], ...(matcher ? { matcher } : {}) };
}

function setupScripts(roots, names = ['stop-gate.js', 'evolution-capture.cjs', 'run-package-hook.cjs']) {
  for (const root of Object.values(roots)) {
    for (const name of names) fs.writeFileSync(path.join(root, 'scripts', name), '// fixture\n');
  }
}

function codeFor(output, key) {
  const line = output.split(/\r?\n/).find(item => item.includes(key));
  return line || '';
}

function treeState(root) {
  const entries = {};
  function visit(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name), stat = fs.statSync(file);
      entries[path.relative(root, file)] = stat.isDirectory()
        ? { directory: true }
        : { bytes: fs.readFileSync(file).toString('base64'), mtime: stat.mtimeMs };
      if (stat.isDirectory()) visit(file);
    }
  }
  visit(root);
  return entries;
}

function selectedRootScenario(t, clientName, drift, singleClient = false) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-doctor-selection-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home'), parent = path.join(base, 'selected');
  const selected = path.join(parent, clientName);
  const other = path.join(parent, clientName === '.qoder-cn' ? '.qoder' : '.qoder-cn');
  const write = (root, key) => {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ mcpServers: { [key]: { command: 'fixture' } } }));
  };
  write(selected, 'selected');
  if (!singleClient) write(other, drift ? 'selected-other' : 'selected');
  // HOME deliberately has the opposite verdict. It is never the selected pair.
  write(path.join(home, '.qoder'), 'home');
  write(path.join(home, '.qoder-cn'), drift ? 'home' : 'home-other');
  if (clientName === 'custom-client') write(path.join(parent, '.qoder'), drift ? 'selected-other' : 'ignored-standard');
  function run(root = selected) {
    const before = treeState(base);
    const result = spawnSync(NODE, [DOCTOR], {
      encoding: 'utf8', timeout: 15000,
      env: { ...process.env, USERPROFILE: home, HOME: home, QODER_HOME: root, TEMP: base, TMP: base, TMPDIR: base },
    });
    assert.ifError(result.error);
    assert.deepEqual(treeState(base), before, 'diagnosis must not change settings or create the missing client');
    return { code: result.status, output: (result.stdout || '') + (result.stderr || '') };
  }
  return { run, other, selected, home };
}

for (const clientName of ['.qoder', '.qoder-cn', 'custom-client']) {
  for (const drift of [true, false]) {
    test(`selected ${clientName} ${drift ? 'drift is RED despite clean HOME' : 'parity is CLEAN despite drifted HOME'}`, t => {
      const f = selectedRootScenario(t, clientName, drift), result = f.run();
      assert.equal(result.code, drift ? 1 : 0, result.output);
      assert.match(codeFor(result.output, 'MCP-SERVERS'), drift ? /RED/ : /OK/);
      assert.match(result.output, drift ? /VERDICT=RED/ : /VERDICT=CLEAN/);
      assert.doesNotMatch(result.output, /CN=\[home|INTL=\[home/);
      if (drift) assert.match(codeFor(result.output, 'MCP-SERVERS'), clientName === '.qoder-cn'
        ? /CN=\[selected\] INTL=\[selected-other\]/ : /CN=\[selected-other\] INTL=\[selected\]/);
      const homeControl = f.run(path.join(f.home, '.qoder'));
      assert.equal(homeControl.code, drift ? 0 : 1, homeControl.output);
      assert.match(homeControl.output, drift ? /VERDICT=CLEAN/ : /VERDICT=RED/);
    });
  }
}

for (const clientName of ['.qoder', '.qoder-cn']) {
  test(`single selected ${clientName} never creates the missing sibling`, t => {
    const f = selectedRootScenario(t, clientName, true, true), result = f.run();
    assert.equal(result.code, 1, result.output);
    assert.match(codeFor(result.output, 'MCP-SERVERS'), /RED/);
    assert.equal(fs.existsSync(f.other), false);
  });
}

test('a filesystem root cannot name a sibling client and fails closed', t => {
  const f = selectedRootScenario(t, '.qoder', true);
  const result = f.run(path.parse(f.selected).root);
  assert.equal(result.code, 2, result.output);
  assert.match(result.output, /CLIENT-ROOT/);
  assert.doesNotMatch(result.output, /VERDICT=CLEAN|MCP-SERVERS/);
});

test('native exec hooks report missing scripts without writing settings', () => {
  const result = scenario(roots => ({
    CN: { Stop: [hook('Stop', roots.CN, { script: 'missing.js' })] },
    INTL: { Stop: [hook('Stop', roots.INTL, { script: 'missing.js' })] },
  }));
  assert.match(codeFor(result.output, 'HOOK-ENTRY-MISSING'), /RED/);
  assert.match(result.output, /missing\.js/);
});

test('wrapper hooks report their child target, not only the wrapper', () => {
  const result = scenario(roots => {
    setupScripts(roots, ['run-package-hook.cjs']);
    return {
      CN: { Stop: [hook('Stop', roots.CN, { wrapper: true })] },
      INTL: { Stop: [hook('Stop', roots.INTL, { wrapper: true })] },
    };
  });
  assert.match(codeFor(result.output, 'HOOK-ENTRY-MISSING'), /RED/);
  assert.match(result.output, /stop-gate\.js/);
  assert.doesNotMatch(result.output, /base64|[A-Za-z0-9_-]{80,}/);
});

test('timeout-bearing wrapper diagnostics preserve child checks and client-root parity', () => {
  const result = scenario(roots => {
    setupScripts(roots, ['run-package-hook.cjs']);
    const budgetHook = root => {
      const group = hook('Stop', root, { wrapper: true, timeout: 45 });
      const current = group.hooks[0];
      const payload = JSON.parse(Buffer.from(current.args[1], 'base64url'));
      current.args[1] = Buffer.from(JSON.stringify({ ...payload, timeout: 45 })).toString('base64url');
      return group;
    };
    return { CN: { Stop: [budgetHook(roots.CN)] }, INTL: { Stop: [budgetHook(roots.INTL)] } };
  });
  assert.match(codeFor(result.output, 'HOOK-ENTRY-MISSING'), /RED/);
  assert.match(result.output, /stop-gate\.js/);
  assert.match(codeFor(result.output, 'HOOK-DIFF'), /OK/);
});

test('present native and wrapper targets are accepted', () => {
  const result = scenario(roots => {
    setupScripts(roots);
    return {
      CN: { Stop: [hook('Stop', roots.CN), hook('Stop', roots.CN, { wrapper: true })] },
      INTL: { Stop: [hook('Stop', roots.INTL), hook('Stop', roots.INTL, { wrapper: true })] },
    };
  });
  assert.match(codeFor(result.output, 'HOOK-ENTRY-MISSING'), /OK/);
});

test('equivalent root-bound wrapper hooks compare equal', () => {
  const result = scenario(roots => {
    setupScripts(roots);
    return {
      CN: { Stop: [hook('Stop', roots.CN, { wrapper: true, matcher: '^Bash$' })] },
      INTL: { Stop: [hook('Stop', roots.INTL, { wrapper: true, matcher: '^Bash$' })] },
    };
  });
  assert.match(codeFor(result.output, 'HOOK-DIFF'), /OK/);
});

test('matcher, argv and decoded wrapper differences remain visible but redacted', () => {
  const result = scenario(roots => {
    setupScripts(roots);
    const cnArg = hook('Stop', roots.CN, { args: ['credential-cn-private'] });
    const intlArg = hook('Stop', roots.INTL, { args: ['credential-intl-private'] });
    const cnWrapper = hook('Stop', roots.CN, { wrapper: true, matcher: '^Bash$' });
    const intlWrapper = hook('Stop', roots.INTL, { wrapper: true, matcher: '^Read$' });
    return {
      CN: { Stop: [cnArg, cnWrapper] },
      INTL: { Stop: [intlArg, intlWrapper] },
    };
  });
  assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
  assert.doesNotMatch(result.output, /credential-(?:cn|intl)-private/);
});

test('wrapper child and Stop dispatch order are part of hook parity', () => {
  const result = scenario(roots => {
    setupScripts(roots);
    return {
      CN: { Stop: [hook('Stop', roots.CN, { wrapper: true, script: 'evolution-capture.cjs' }), hook('Stop', roots.CN)] },
      INTL: { Stop: [hook('Stop', roots.INTL), hook('Stop', roots.INTL, { wrapper: true, script: 'evolution-capture.cjs' })] },
    };
  });
  assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
});

test('malformed wrapper payloads do not become child paths or leak tokens', () => {
  const result = scenario(roots => {
    setupScripts(roots);
    const token = Buffer.from(JSON.stringify({ client: roots.CN, event: 'Stop', script: '../private.js', args: [] })).toString('base64url');
    const malformed = root => ({ hooks: [{ type: 'command', command: NODE, args: [path.join(root, 'scripts', 'run-package-hook.cjs'), token] }] });
    return { CN: { Stop: [malformed(roots.CN)] }, INTL: { Stop: [malformed(roots.INTL)] } };
  });
  assert.match(codeFor(result.output, 'HOOK-ENTRY-MISSING'), /OK/);
  assert.doesNotMatch(result.output, /private\.js|base64|[A-Za-z0-9_-]{80,}/);
});

const parityMutations = [
  ['matcher', (group) => { group.matcher = '^Read$'; }],
  ['native argv value', group => { group.hooks[0].args.push('--private', 'credential-mutated-value'); }],
  ['native argv order', group => { group.hooks[0].args.push('second', 'first'); }, ['first', 'second']],
  ['timeout headroom', group => { group.hooks[0].timeout = 45; }],
  ['env value', group => { group.hooks[0].env = { API_KEY: 'credential-mutated-env' }; }],
  ['shell selection', group => { group.hooks[0].shell = true; }],
  ['async setting', group => { group.hooks[0].async = true; }],
];
for (const [name, mutate, args] of parityMutations) {
  test(`hook parity detects ${name} independently`, () => {
    const result = scenario(roots => {
      setupScripts(roots);
      const cn = hook('Stop', roots.CN, { matcher: '^Bash$', args });
      const intl = hook('Stop', roots.INTL, { matcher: '^Bash$' });
      mutate(intl);
      return { CN: { Stop: [cn] }, INTL: { Stop: [intl] } };
    });
    assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
    assert.doesNotMatch(result.output, /credential-mutated/);
  });
}

for (const field of ['script', 'event', 'client', 'args']) {
  test(`decoded wrapper ${field} changes do not disappear`, () => {
    const result = scenario(roots => {
      setupScripts(roots);
      const cn = hook('Stop', roots.CN, { wrapper: true });
      const intl = hook('Stop', roots.INTL, { wrapper: true });
      const payload = JSON.parse(Buffer.from(intl.hooks[0].args[1], 'base64url').toString('utf8'));
      payload[field] = { script: 'evolution-capture.cjs', event: 'SessionStart', client: roots.CN, args: ['credential-wrapper-argument'] }[field];
      intl.hooks[0].args[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return { CN: { Stop: [cn] }, INTL: { Stop: [intl] } };
    });
    assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
    assert.doesNotMatch(result.output, /credential-wrapper-argument|[A-Za-z0-9_-]{80,}/);
  });
}

test('native client-root paths normalize without hiding literal or foreign args', () => {
  for (const mode of ['root', 'literal', 'foreign', 'prefix', 'escape']) {
    const result = scenario(roots => {
      setupScripts(roots);
      const cn = hook('Stop', roots.CN, { args: ['--client-root', roots.CN] });
      const intlValue = {
        root: roots.INTL,
        literal: '<CLIENT_ROOT>',
        foreign: roots.CN,
        prefix: roots.INTL + '-other',
        escape: path.join(roots.INTL, '..', 'outside'),
      }[mode];
      return { CN: { Stop: [cn] }, INTL: { Stop: [hook('Stop', roots.INTL, { args: ['--client-root', intlValue] })] } };
    });
    assert.match(codeFor(result.output, 'HOOK-DIFF'), mode === 'root' ? /OK/ : /RED/, mode);
  }
});

test('same-group dispatch order and duplicate hooks are significant', () => {
  for (const duplicate of [false, true]) {
    const result = scenario(roots => {
      setupScripts(roots);
      const cn = hook('Stop', roots.CN, { script: 'evolution-capture.cjs' });
      cn.hooks.push(hook('Stop', roots.CN).hooks[0]);
      const intl = hook('Stop', roots.INTL, { script: 'evolution-capture.cjs' });
      intl.hooks.push(hook('Stop', roots.INTL).hooks[0]);
      if (duplicate) intl.hooks.push({ ...intl.hooks[0] });
      else intl.hooks.reverse();
      return { CN: { Stop: [cn] }, INTL: { Stop: [intl] } };
    });
    assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
  }
});

test('malformed hook collections are read-only and do not crash diagnosis', () => {
  const result = scenario(() => ({
    CN: { Stop: [null, { hooks: 'not an array' }, { hooks: [null, 1, { command: null }] }] },
    INTL: { Stop: 'invalid collection' },
  }));
  assert.equal(result.code, 1);
  assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
  assert.doesNotMatch(result.output, /TypeError|SyntaxError/);
});

test('different malformed wrapper tokens compare by fingerprints only', () => {
  const result = scenario(roots => {
    setupScripts(roots);
    const cn = hook('Stop', roots.CN, { wrapper: true });
    const intl = hook('Stop', roots.INTL, { wrapper: true });
    cn.hooks[0].args[1] = 'credential-malformed-cn';
    intl.hooks[0].args[1] = 'credential-malformed-intl';
    return { CN: { Stop: [cn] }, INTL: { Stop: [intl] } };
  });
  assert.match(codeFor(result.output, 'HOOK-DIFF'), /RED/);
  assert.doesNotMatch(result.output, /credential-malformed/);
});

test('isolated built-in doctor selftest remains passing', () => {
  const result = scenario(() => ({ CN: {}, INTL: {} }), ['--selftest']);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /SELFTEST 6 checks, 0 failed/);
});

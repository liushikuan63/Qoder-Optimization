/*
 * Boot cell for mcp__node-repl__node_repl. Paste this WHOLE file as one cell when the
 * Bash sandbox cannot spawn subprocesses.
 *
 * Three constraints this file exists to satisfy:
 *  - `nodeRepl` is the REPL's own global (cwd/homeDir/tmpDir/write/emitImage/getHeapStatus).
 *    Never name a harness object `nodeRepl`: shadowing it destroys the output channel, and
 *    `nodeRepl.tmpDir` is already the node-repl-XXXX directory itself.
 *  - `process` and `require` are both unavailable in the REPL, so builtins come from
 *    dynamic import; top-level `const`/`function` persist across cells and re-pasting throws,
 *    hence every binding here is `var` and the boot is idempotent.
 *  - `spawnSync` returns status/signal/output/stdout/stderr with NO `.out`, and the child must
 *    get an explicit minimal env instead of inheriting the whole user environment.
 *
 * Why .mjs instead of .js:
 *  The `.mjs` extension forces ESM interpretation regardless of the nearest package.json
 *  `type` field. In the REPL boot scenario there is no package.json — the file is pasted
 *  as a single cell — but using `.mjs` makes the intent explicit and guards against the
 *  file ever being copied into a CJS package where top-level `await` would throw
 *  `SyntaxError: Unexpected reserved word`. It also signals to readers that dynamic
 *  `await import(...)` is not a workaround here but the intended module loading mechanism.
 */
var __harnessMods = {
  fs: await import('node:fs'),
  os: await import('node:os'),
  path: await import('node:path'),
  cp: await import('node:child_process'),
};

var harness = (typeof harness === 'object' && harness && harness.tmpDir)
  ? harness
  : (function (M) {
      var fs = M.fs, os = M.os, path = M.path, cp = M.cp;

      // Machine-specific: probe before trusting. A missing interpreter must fail loudly,
      // never silently fall back to a PATH lookup.
      var NODE_EXE_CANDIDATES = [
        'D:/software/node24/node.exe',
        'C:/Program Files/nodejs/node.exe',
      ];
      var PATH_DIRS = [
        'D:\\software\\node24',
        'C:\\Windows\\System32',
        'C:\\Windows',
      ];

      var api = {
        mods: M,
        nodeExe: NODE_EXE_CANDIDATES.filter(function (p) { return fs.existsSync(p); })[0] || null,
        tmpRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'harness-')),
        tmpDir: null,
        asserts: [],
        results: [],
      };
      var _plan = [];
      if (!api.nodeExe) {
        throw new Error('[harness] no node.exe among ' + NODE_EXE_CANDIDATES.join(', ') + ' — probe the real path first');
      }
      api.tmpDir = api.tmpRoot;

      api.env = { SystemRoot: 'C:\\Windows', PATH: PATH_DIRS.join(';') };
      // shellEnv carries the extra variables cmd.exe needs to resolve .cmd/.bat files.
      // Without COMSPEC, spawnSync({shell:true}) on Windows cannot locate cmd.exe;
      // without PATHEXT, it cannot match `foo.cmd` when the user types just `foo`.
      // Only used when opts.shell is true — direct exe invocations use api.env instead.
      api.shellEnv = {
        SystemRoot: api.env.SystemRoot,
        PATH: api.env.PATH,
        COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
        ComSpec: 'C:\\Windows\\System32\\cmd.exe',
        PATHEXT: '.COM;.EXE;.BAT;.CMD',
      };

      function emit(s) {
        if (typeof nodeRepl === 'object' && nodeRepl && typeof nodeRepl.write === 'function') nodeRepl.write(String(s));
        else console.log(String(s));
      }
      api.emit = emit;

      function text(v) {
        if (v === null || v === undefined) return '';
        return Buffer.isBuffer(v) ? v.toString('utf8') : String(v);
      }

      // Normalize a spawnSync return into a stable shape.
      // Fix (2026-10-22): spawnSync can return r.stdout/r.stderr as null when the child
      // crashes before producing output (e.g. interpreter not found, ENOENT on cwd).
      // The old code did `r.stdout + r.stderr` directly, which produced the string
      // "nullnull" instead of "". Now every field goes through text() which maps
      // null/undefined to "".
      function normalize(r, label) {
        var stdout = text(r.stdout);
        var stderr = text(r.stderr);
        return {
          label: label || '',
          code: typeof r.status === 'number' ? r.status : -1,
          status: r.status,
          signal: r.signal || null,
          stdout: stdout,
          stderr: stderr,
          out: stdout + stderr,
          error: r.error ? String(r.error.code || r.error.message || r.error) : '',
          failed: r.status === null || !!r.error,
          expected: null,
        };
      }

      // plan() is the gate between "defined what to test" and "actually ran it".
      // Register every test case with its expected exit code BEFORE running any of them.
      // run() looks up the expected value from the plan and attaches it to the result;
      // report() then flags UNPLANNED (ran without registration) and MISMATCH (expected
      // one code, got another) separately from plain assertion failures.
      // This prevents the silent drift where someone adds a run() call but forgets to
      // assert on it, or changes the expected code without updating the assertion.
      api.plan = function (label, expectedCode) {
        _plan.push({ label: label, expected: typeof expectedCode === 'number' ? expectedCode : 0 });
        return api;
      };

      function findExpected(label) {
        for (var i = 0; i < _plan.length; i++) {
          if (_plan[i].label === label) return _plan[i].expected;
        }
        return null;
      }

      // replCwd: the REPL's own working directory (nodeRepl.cwd), which differs from
      // api.tmpRoot. Use it as the default cwd for child processes so that relative
      // paths in test scripts resolve against where the user is actually working,
      // not against the harness's temp directory. Fall back to tmpRoot when nodeRepl
      // is unavailable (e.g. running outside the REPL, such as in a standalone script).
      function process_cwd() {
        return (typeof nodeRepl === 'object' && nodeRepl && nodeRepl.cwd) || api.tmpRoot;
      }

      api.run = function (exe, args, opts) {
        opts = opts || {};
        var r = cp.spawnSync(exe, args || [], {
          cwd: opts.cwd || api.tmpDir || process_cwd(),
          env: opts.shell ? api.shellEnv : api.env,
          encoding: 'utf8',
          maxBuffer: opts.maxBuffer || 8 * 1024 * 1024,
          shell: !!opts.shell,
          windowsHide: true,
        });
        var label = opts.label || exe;
        var norm = normalize(r, label);
        norm.expected = findExpected(label);
        r.label = label;
        r.expected = norm.expected;
        r.stdout = norm.stdout; r.stderr = norm.stderr; r.out = norm.out;
        r.code = norm.code; r.failed = norm.failed; r.error = norm.error;
        api.results.push(r);
        return r;
      };

      api.runNode = function (src, opts) {
        opts = opts || {};
        return api.run(api.nodeExe, ['-e', src], { label: opts.label || 'node -e', cwd: opts.cwd });
      };

      // `where`/PATH lookup can disagree with a direct absolute-path spawn, so probe by bytes.
      api.probeNode = function (candidates) {
        return (candidates || NODE_EXE_CANDIDATES).map(function (p) {
          return { path: p, exists: fs.existsSync(p) };
        });
      };

      function abs(name) {
        if (!api.tmpDir) throw new Error('[harness] tmpDir is null after cleanup — call harness.mkTmp() first');
        return path.join(api.tmpDir, name);
      }
      api.tmpPath = abs;

      api.mkTmp = function () {
        api.tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-'));
        api.tmpDir = api.tmpRoot;
        return api.tmpDir;
      };

      // Normal UTF-8 fixtures (text the child reads as UTF-8).
      api.writeUtf8 = function (name, s) {
        var p = abs(name);
        fs.writeFileSync(p, s, 'utf8');
        return p;
      };
      // Byte-exact fixtures: EVERY CHAR BECOMES ONE BYTE, chars > 0xFF are silently truncated.
      // Use it for pre-byted strings only; prefer writeBytes for GBK/multi-byte payloads.
      api.writeLatin1 = function (name, s) {
        var p = abs(name);
        fs.writeFileSync(p, s, 'latin1');
        return p;
      };
      api.writeBytes = function (name, bytes) {
        var p = abs(name);
        fs.writeFileSync(p, Buffer.from(bytes));
        return p;
      };

      api.readUtf8 = function (p) { return fs.readFileSync(p, 'utf8'); };
      api.readLatin1 = function (p) { return fs.readFileSync(p, 'latin1'); };
      api.hexdump = function (p, limit) {
        return Array.prototype.slice.call(fs.readFileSync(p), 0, limit || 64)
          .map(function (b) { return b.toString(16).padStart(2, '0'); }).join(' ');
      };

      api.assert = function (label, cond, detail) {
        api.asserts.push({ label: label, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
        return !!cond;
      };
      api.report = function () {
        var bad = api.asserts.filter(function (a) { return !a.pass; });
        var unplanned = api.results.filter(function (r) {
          return !r.label || findExpected(r.label) === null;
        });
        var mismatched = api.results.filter(function (r) {
          return r.expected !== null && typeof r.status === 'number' && r.status !== r.expected;
        });
        return {
          total: api.asserts.length,
          passed: api.asserts.length - bad.length,
          failed: bad.map(function (a) { return a.label + (a.detail ? ' :: ' + a.detail : ''); }),
          planned: _plan.length,
          unplannedRuns: unplanned.map(function (r) { return r.label || '(unlabeled)'; }),
          mismatched: mismatched.map(function (r) {
            return r.label + ' (expected=' + r.expected + ' actual=' + r.status + ')';
          }),
          verdict: api.asserts.length === 0 ? 'NO-ASSERTIONS' : (bad.length === 0 ? 'GREEN' : 'RED'),
        };
      };
      api.resetAsserts = function () { api.asserts = []; _plan = []; };

      // tmpDir is the harness-XXXX directory itself: list it, never re-join it.
      api.listTmp = function () {
        if (!api.tmpDir) return [];
        return fs.readdirSync(api.tmpDir);
      };
      api.cleanup = function () {
        if (api.tmpDir) fs.rmSync(api.tmpDir, { recursive: true, force: true });
        api.tmpDir = null;
        return api.listTmp();
      };

      return api;
    })(__harnessMods);

harness.emit('[harness] nodeExe=' + harness.nodeExe + ' tmpDir=' + harness.tmpDir + ' envKeys=' + Object.keys(harness.env).join(','));

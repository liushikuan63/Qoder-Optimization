# Failure Modes — node-repl-subprocess-harness

14 error modes observed in real harness sessions. Each row: symptom → root cause → fix.

| # | Symptom | Root Cause | Fix |
|---|---------|-----------|-----|
| 1 | `TypeError: Cannot read properties of undefined (reading 'write')` | Named harness object `nodeRepl`, shadowing the REPL built-in | Use a different name (`harness`, `h`); `nodeRepl` is reserved |
| 2 | `ENOENT` on `fs.mkdirSync(nodeRepl.tmpDir + '/subdir/inner')` | `nodeRepl.tmpDir` is already the `node-repl-XXXX` dir; joining again creates a path that doesn't exist | Use `nodeRepl.tmpDir` directly or `harness.tmpDir` after `mkTmp()` |
| 3 | `ReferenceError: process is not defined` | `process` is unavailable in the REPL; only `nodeRepl` globals exist | Use `nodeRepl.cwd` / `nodeRepl.tmpDir` instead of `process.cwd()` |
| 4 | `ReferenceError: require is not defined` | `require` is unavailable in the REPL | Use `await import('node:fs')` etc. — dynamic import only |
| 5 | `SyntaxError: Identifier 'run' has already been declared` | Top-level `const`/`function` persist across cells; re-pasting throws | Use `var` for all bindings; rename on re-definition (`execF1` → `execF2`) |
| 6 | `TypeError: Cannot read properties of undefined (reading 'split')` on `.out` | `spawnSync` returns `.status/.stdout/.stderr` — no `.out` field | Use wrapper's `.out` (which is `stdout + stderr`), not `r.out` directly |
| 7 | Child exits with code 1, no error message | `env` not passed or missing `SystemRoot`; child can't find system DLLs | Always pass `{ SystemRoot, PATH }` minimum; use `harness.env` |
| 8 | `ENOENT` spawning `node.exe` via relative path | `spawnSync` does not do PATH lookup on Windows | Use absolute path: `D:/software/node24/node.exe`; probe first |
| 9 | GBK fixture file contains replacement characters `` | Wrote GBK bytes as utf8 string; multi-byte sequences get mangled | Write via `Buffer.from(s, 'latin1')` with `\xNN` byte literals |
| 10 | Chinese text in child stdout fails assertion | Read child stdout with `latin1` encoding; CJK bytes decoded wrong | Use `encoding: 'utf8'` for spawnSync; child outputs UTF-8 by default |
| 11 | Mutation test still passes after patching script | Patched the original instead of a copy; md5 baseline not taken | Copy to `MUT`, md5 both, patch `MUT`, verify md5(original) unchanged |
| 12 | `rmSync` reports success but directory still exists | `rmSync` on Windows can silently fail for read-only files; no re-check | Always follow with `existsSync` + expect `GONE`; scan `listTmp()` |
| 13 | `.cmd` script fails with `The system cannot find the file specified` | `shell: true` without `COMSPEC`/`PATHEXT` in env; cmd.exe not locatable | Use `harness.shellEnv` (includes COMSPEC + PATHEXT) when `opts.shell` |
| 14 | Child resolves relative paths against wrong directory | Default cwd was `tmpRoot` (harness temp), not REPL's actual working dir | `process_cwd()` checks `nodeRepl.cwd` first; pass explicit `opts.cwd` |

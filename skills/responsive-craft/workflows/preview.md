# Workflow: Responsive Preview

Launch a live multi-breakpoint preview to visually verify responsive behavior across all viewports simultaneously.

---

## Step 1: Find the Target

Determine what to preview:

1. **User provided a URL** — use it directly
2. **Dev server is running** — check common ports (3000, 3001, 5173, 5174, 8080, 4321) by looking at running processes or asking the user
3. **No dev server** — offer to start one, or accept a static HTML file path

If you can't determine the URL, ask:

> What URL should I preview? (e.g. `http://localhost:3000`)

## Step 2: Launch

**Run in the background** so you remain available for follow-up requests:

```bash
node "<skill-directory>/scripts/preview.js" <url-or-path>
```

Resolve `<skill-directory>` to this installed skill's actual path (the variable `CLAUDE_SKILL_DIR`
is specific to Claude Code and is not guaranteed in other hosts). Use the current host's supported preview/dev-server tool when available. Otherwise run the command
in the background (`run_in_background: true` on a compatible Bash host) and keep its process ID for
cleanup. For automation set `RESPONSIVE_PREVIEW_NO_OPEN=1` and open the printed loopback URL in the
host browser instead of moving focus to the system browser. Use `RESPONSIVE_PREVIEW_PORT` if needed;
preview HTML is served in memory and no project file is created or removed.

Custom breakpoints:
```bash
node "<skill-directory>/scripts/preview.js" <url> --breakpoints 320,768,1024,1440,1920
```

Without custom options the default is four interactive iframes at 375px, 768px, 1024px and 1440px.
The command above creates five frames at its requested widths. Each frame is independently scrollable
and navigable. For exact heights use `--sizes 390x844,390x500,1366x768`. Scale changes only their visual
presentation; their inner viewport dimensions stay unchanged. The local preview shell owns one
live-reload connection, closes it on navigation and reconnects on restoration; its same-origin frames
share the shell refresh rather than exhausting the browser's HTTP connection pool.

### Troubleshooting

- **Blank iframes:** Inspect console/network evidence for `X-Frame-Options` or CSP embedding restrictions.
  Inspect the authorized target directly at each viewport in the host browser instead; do not remove
  security headers or treat an unloaded frame as a successful check.
- **Invalid dimensions:** Use 1–16 frames with integer dimensions from 1–8192 CSS px. `--sizes` accepts
  explicit width×height pairs and takes precedence over `--breakpoints`; an invalid entry is an error.
- **Target not loading:** Confirm the dev server is actually running and accessible at the URL before launching the preview.
- **To stop:** Stop only the preview process/server started for this task using the host's stop action;
  do not kill unrelated processes on a chosen port. Record startup or cleanup failures.

## Step 3: Guide

After launching, tell the user:

- Scroll, click, and navigate each viewport independently
- "Refresh All" reloads every frame at once
- Code changes hot-reload within the iframes if the dev server supports HMR (most do — Vite, Next.js, etc.)
- Navigate to any route within the frames to check other pages

If the user spots responsive issues, offer to fix them — transition into the transform-existing workflow.

## Optional: Save Screenshot Evidence

For repeatable captures, run the installed snapshot script with an explicit local Chromium executable:

```powershell
node "<skill-directory>/scripts/snapshot.js" <http(s)-url> --browser "<Chrome-or-Edge-executable>" --breakpoints 375,768,1024,1440 --height 900 --output "./snapshots"
```

This needs Node.js 22.2+ (repository runtime: 24) and the existing browser, with no extra packages.
Without `--browser` (or `RESPONSIVE_BROWSER`) it keeps the `dev-browser` provider path. Native capture
starts an isolated headless profile and closes it; it does not inherit the live preview's login or
form state. Use `--wait-for` only for an actual visible application readiness selector, and
`--timeout` to bound each capture. SSE traffic does not require a network-idle wait.

Check the exit status and current `manifest.json`, then view the images. A PNG must be complete and
have the requested width and at least the viewport height. Current reports include only this run's
captures; failed reruns cannot reuse older success images. Prior evidence stays under `runs/` and
`history/`. Before/after comparison requires `--before` from the same URL and capture settings with
unchanged baseline files; a mismatch is an error. See the [snapshot contract](../SKILL.md#responsive-snapshots)
for bounds, retained output paths and untested physical-device/interaction scope.

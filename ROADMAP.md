# Roadmap

Where glslop studio is and what comes next. Update it when a release ships or a decision changes.

## Now: 0.1.3 (stable, 2026-11-29)

Editor fixes keep recovered drafts saved and preserve inputs set just after opening a shader. The
renderer keeps the previous program and layout until a new program links, and export uses the
source that's playing. Mod overrides restore the previous registration when disabled. There are
also fixes to thumbnail loading, corpus sync, sign-in and publish confirmation.
[Release notes and downloads](https://github.com/kylegrover/glslop-studio/releases/tag/v0.1.3).

Windows passed 50 app checks on the stable build. Mac (Apple Silicon, macOS 26.5.1) and Linux
(Ubuntu 26.04.1 LTS, Wayland) passed the beta smoke tests and visible playback. A signed Mac update
from 0.1.2 installed and booted in a disposable copy with a manual restart; automatic relaunch
and updater installs on Windows and Linux weren't exercised for this release.

Usage numbers: glslop.com/admin/audience → "glslop studio · 30d" (download clicks via glslop.com,
installs opened per day by version/OS). GitHub's per-file download counts are the full total.
Copies on 0.1.0 send no daily count until they update.

## In progress: agent panel

On main, first in 0.2.0-beta.1:

- **Agent panel:** ask for a change beside the open shader; it runs the user's own Claude Code or
  Codex (Codex comes after beta.1).
- **Connect your agent:** a message to paste into the chat you already have, or one that sets up MCP, with limited tools.
- **Agent feedback:** agents can report problems with the studio; the human approves each report.

Before a stable release: a run on a Mac. Then maybe an extension for
regular chat in the Claude app. Details: [docs/design/agent-panel.md](docs/design/agent-panel.md).

## Next: watch three people use it, then decide 0.2

The task, unchanged: install, fork a shader, change it, close the app, come back, share the result.
One person uses their own agent. Watch where they stop; don't coach unless they're stuck. Write
down each stop. Whatever stops two of three is 0.2's first job.

Likely candidates, in the order we expect them:
1. **Mac first launch.** Unsigned: macOS blocks it until "Open Anyway" or `xattr`. If a tester is on
   a Mac, sort out an Apple Developer ID ($99/yr) and notarization in CI *before* the sessions.
   Windows SmartScreen is one click and can wait.
2. **Finding yesterday's work.** Resume last shader / a short recent-work list showing local, forked
   from the site, and unpublished changes. Not full version history.
3. **Site → studio.** "Open from glslop.com URL": paste a shader link, get a local fork with its
   parent recorded. Deep links later.
4. **Show what the agent changed** in the current edit, so the human can keep parts and take over. The
   agent panel shows a diff and can go back a version; keeping parts isn't possible yet.

## 0.1.2 (released 2026-11-22; Mac tested on beta.2; Linux not yet tested on the new Ubuntu install)

- Motion: live-shader startup splash; the opened shader flies from its hover frame into the stage and
  carries on from the same moment; the grid deals in; softer compile blinks. Setting `motion`
  (auto: full on Windows/macOS, calm on Linux or when the OS asks for reduced motion).
- Viewing a shader shows no gauges (fps and compile time are on the canvas hover); they appear once
  you edit, and only then does the app measure compile cost in the background.
- Fixed: after ~16 edits on one page, the next apply could fail as "broken" (measurements used a
  fresh WebGL context each time and the webview evicted the editor's).
- Fixed: relaunch and in-app updates open behind other windows on Windows.
- Second launch puts the cursor in browse's search box.
- Opt-in custom title bar (`titleBar: custom`), experimental; untested on Linux.
- The compile bench moved out of the header into Settings → shader weight (Ctrl+4 still opens it).
- Fixed: the ← back button was missing (since 0.1.0). macOS: reopening from the Dock focuses search.

## Small fixes, not yet done

- Linux AppImage: after an update the old launcher process stays until quit, and the file keeps its
  old version in its name. Cosmetic; comes from Tauri's AppImage updater.
- Svelte `state_referenced_locally` warnings (51). Harmless; clean up when touching those files.

## Later, each needing its own decision

- **Mod file access** and `extraBrowserArgs`: what trusted mods may do (today: everything).
- **Main-window CSP.**
- **Bench**: time through the first frame before publishing more speed comparisons.
- Window size memory; checksums on the download page.

## Parked, with what would un-park it

- Mod marketplace: people already exchanging mods. First write two mods using only the documented
  API (a poster contact sheet, a custom input controller) and note every private thing they needed.
- Linux runtime swap: a supported Linux workflow that is measurably unusable.
- Sync endpoint: sync costing users time or the server money.

## Testing a release

See RELEASING.md. In short: `npm run check`, `cargo test`, `npm run test:app` (all platforms, against
`npx tauri build --no-bundle`), `npm run test:publish` (Windows, local glslop dev server), then a beta
updated on each OS before stable.

# Roadmap

What comes next, and what we decided not to do yet. This is the only list of open work: other docs describe
how things are. Update it when a release ships or a decision changes. Past releases are on
[GitHub](https://github.com/kylegrover/glslop-studio/releases).

## Now

- **Stable:** 0.1.3 (2026-11-29).
- **Beta:** 0.2.0. It adds the agent panel (Claude Code or Codex), one-button setup for the agent you already
  use, reports from agents about the studio, and a sync on every launch and on F5.

### Before 0.2.0 is stable

- [ ] **Mac:** one agent edit and undo in the panel, on beta.9 (beta.8's picture stuck after the window was
      hidden; fixed in beta.9). Done on the Mac (2026-12-25): app checks pass, the panel finds Claude Code and
      Codex from the Dock, Claude sign-in works.
- [ ] **Codex:** a completed ChatGPT sign-in and one real edit in the panel. If this holds up the release,
      ship Codex labelled experimental.
- [ ] **Connect flow in the Claude app's Code tab:** paste into an open chat, say yes to the offer, then check
      that a new chat connects. Not tried yet: needs someone with the Claude app.
- [ ] **Updating** an installed 0.1.3 to the beta on Windows and Linux. Mac done (0.1.2-beta.2 to beta.8, one
      click, 2026-12-25).
- [ ] Release notes approved by Kyle.

Done: Claude sign-in and the MCP setup, on a second person's PC (2026-12-22). A report from an agent reached
Discord (2026-12-23).

## Next

1. **Sign the Mac app.** Kyle plans to get an Apple Developer ID. Until then macOS blocks the first launch.
   Steps: [RELEASING.md](RELEASING.md#signing-the-mac-app-planned). Do this before promoting the app to Mac
   users; 0.2.0 doesn't wait for it.
2. **Watch two more people use it.** Install, fork a shader, change it, close the app, come back, share the
   result. Don't coach unless they're stuck, and write down each stop. Whatever stops most of them goes to the
   top of this list. The first session showed that the agent setup was hard to find (fixed in beta.4 and
   beta.5) and that new posts didn't show up (fixed in beta.6).
3. **Finding yesterday's work.** Resume the last shader, and a short list of recent work: local, forked from
   the site, changed since publishing. Not full version history.
4. **Open from a glslop.com link.** Paste a shader URL, get a local fork with its parent recorded.
5. **Keep parts of an agent's change.** Today the panel shows a diff and can only go back a whole version.

## Small fixes

- The **agent** button sits among the page tabs and looks like one, but it opens a side panel. Set it apart.
- Claude sign-in on the Mac leaves a Terminal window showing the script path and "[Process completed]".

- **Pass sizes on glslop.com:** the studio honours `WIDTH` and `HEIGHT` in PASSES; the site still draws every buffer
  full size. Publish `@glslop/core` 0.1.3, update the site (also its WebGPU translation and agent docs), then
  remove the note in `src/studio/notes.ts` and the last sentence about it in `src/studio/claude.ts`.
- The agent panel starts a new conversation after a fork is saved as a file.
- Linux AppImage: after an update the old launcher process stays until quit, and the file keeps its
  old version in its name. Cosmetic; comes from Tauri's updater.
- Svelte `state_referenced_locally` warnings (about 50). Harmless; clean up when touching those files.

## Later, each needing its own decision

- **Agent panel:** variants side by side, a conversation that isn't tied to a shader, a pop-out window,
  attaching images, API keys, an extension for regular chat in the Claude app.
- **Mod file access** and `extraBrowserArgs`: what trusted mods may do (today: everything).
- **Main-window CSP.**
- **Bench:** time through the first frame before publishing more speed comparisons
  ([why](docs/COMPILE-COST.md#known-limitation-the-bench-under-reports-on-vulkan)).
- **Code structure:** typed state, events and settings; splitting the largest files; a linter; fewer exports
  from the npm packages.
- Window size memory; checksums on the download page; signing the Windows installer.

## Parked, with what would un-park it

- **Mod marketplace:** people already exchanging mods. First write two mods using only the documented
  API (a poster contact sheet, a custom input controller) and note every private thing they needed.
- **Linux runtime swap:** a supported Linux workflow that is measurably unusable.
- **Sync endpoint:** sync costing users time or the server money.

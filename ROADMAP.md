# Roadmap

What comes next, and what we decided not to do yet. This is the only list of open work: other docs describe
how things are. Update it when a release ships or a decision changes. Past releases are on
[GitHub](https://github.com/kylegrover/glslop-studio/releases).

## Now

**Stable: 0.2.0** (2026-12-28). It added the agent panel (the user's own Claude Code, or Codex as
experimental), one-button setup for an agent the user already has, reports from agents about the studio, and a
sync on every launch and on F5.

### Fix first

- [ ] **CI is red on main** (since 2026-12-28): `cargo audit` flags zbus 5.19.0 (RUSTSEC-2026-0724, Linux
      only). Patched is zbus ≥ 6.9. It comes in through `keyring` (Linux Secret Service store, which has a
      zbus 6 release) and through `tauri-plugin-opener` and `tauri-plugin-single-instance`, whose latest
      versions still need zbus 5. Upgrade what can be upgraded; if Tauri's plugins hold it back, ignore the
      advisory in the audit with a dated note and a check-again date, so releases aren't blocked.
- [ ] **Pass sizes on glslop.com:** the studio honours `WIDTH` and `HEIGHT` in PASSES; the site still draws
      every buffer full size. Publish `@glslop/core` 0.1.3 (npm has 0.1.2), update the site (also its WebGPU
      translation and agent docs), and check one sized shader in both. Then remove the note in
      `src/studio/notes.ts` and the last sentence about it in `src/studio/claude.ts`.

### Still to check on 0.2.0

- [ ] **Mac:** one agent edit and undo in the panel, with the window hidden and shown in between. (beta.8's
      picture stayed paused after the window was hidden; fixed in 0.2.0 and checked in Kyle's window.) Done
      on the Mac (2026-12-25): app checks pass, the panel finds Claude Code and Codex from the Dock, Claude
      sign-in works, in-app update works.
- [ ] **Updating** an installed 0.1.3 to 0.2.0 on Windows and Linux.
- [ ] **Codex:** a completed ChatGPT sign-in and one real edit in the panel. Never done with a real model.
      Keep it labelled experimental until then.
- [ ] **Connect flow in the Claude app's Code tab:** paste into an open chat, say yes to the offer, check
      that a new chat connects. Waits for someone who uses the Claude app.

Done before 0.2.0: Claude sign-in and the MCP setup on a second person's PC (2026-12-22); a report from an
agent reached Discord (2026-12-23).

## Next

The order comes from people using it, not from this list. Watch someone, then reorder.

1. **Watch two shader makers use it.** Kyle invites them, with a shader link and a short clip of the agent
   editing. They install, fork a shader, change it with the agent, close the app, come back the next day and
   share or publish the result. Don't coach unless they're stuck; write down each stop. Whatever stops most
   of them goes to the top of this list. The first session (2026-12-22) showed the agent setup was hard to
   find (fixed in beta.4 and beta.5) and that new posts didn't show up (fixed in beta.6).
2. **The agent loop's known break:** saving a fork as a file and opening that file starts a new
   conversation. It sits in the exact path from item 1.
3. **Sign the Mac app** before promoting it to Mac users. Kyle plans to get an Apple Developer ID. Until then
   macOS blocks the first launch. Steps: [RELEASING.md](RELEASING.md#signing-the-mac-app-planned). Not
   needed for a Windows session.
4. **The download page** (glslop.com/studio, in the site repo) doesn't mention the agent panel, the main
   thing 0.2.0 added. Show the edit loop there.
5. **Before and after:** agents' most common failure is a plausible wrong picture with no error. One toggle
   that shows the previous and the new version at the same time and inputs. Try it on real edits before
   building more comparison tools.
6. **Finding yesterday's work.** Resume the last shader, and a short list of recent work: local, forked from
   the site, changed since publishing. Not full version history.
7. **Open from a glslop.com link.** Paste a shader URL, get a local fork with its parent recorded.

## Small fixes

- The **agent** button sits among the page tabs and looks like one, but it opens a side panel. Set it apart.
- Claude sign-in on the Mac leaves a Terminal window showing the script path and "[Process completed]".
- The diff on an agent's change card is one block from the first to the last changed line, not a real diff.
- Linux AppImage: after an update the old launcher process stays until quit, and the file keeps its
  old version in its name. Cosmetic; comes from Tauri's updater.
- Svelte `state_referenced_locally` warnings (about 50). Harmless; clean up when touching those files.

## Later, each needing its own decision

- **Agent panel:** variants side by side, keeping parts of an agent's change, a conversation that isn't tied
  to a shader, a pop-out window, attaching images or a selection, API keys, an extension for regular chat in
  the Claude app.
- **Tools agents asked for in the blindtests:** parameter sweep strips, frames over time with a loop-seam
  check, probe mode (an expression's min/max per frame). Each is a separate bet; build one when a session
  shows the need.
- **Mod file access** and `extraBrowserArgs`: what trusted mods may do (today: everything).
- **Main-window CSP.**
- **Bench:** time through the first frame before publishing more speed comparisons
  ([why](docs/COMPILE-COST.md#known-limitation-the-bench-under-reports-on-vulkan)). The README's 10–200×
  comes from a separate first-frame measurement, not from the bench.
- **Code structure:** typed state, events and settings; splitting the largest files; a linter; fewer exports
  from the npm packages.
- Window size memory; checksums on the download page; signing the Windows installer (SmartScreen is one
  click today).

## Parked, with what would un-park it

- **Mod marketplace:** people already exchanging mods. First write two mods using only the documented
  API (a poster contact sheet, a custom input controller) and note every private thing they needed.
- **Linux runtime swap:** a supported Linux workflow that is measurably unusable.
- **Sync endpoint:** sync costing users time or the server money.

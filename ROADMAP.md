# Roadmap

What comes next, and what we decided not to do yet. This is the only list of open work: other docs describe
how things are. Update it when a release ships or a decision changes. Past releases are on
[GitHub](https://github.com/kylegrover/glslop-studio/releases).

## Now

**Stable: [0.2.4](https://github.com/kylegrover/glslop-studio/releases/tag/v0.2.4)** (2027-01-01).
**Phase 1: can a glslop user make a change they like and find it again tomorrow?** Watch two first-time
studio users before choosing the next feature. Real-world checks below can happen alongside those sessions.

### Phase 0 shipped

- 0.2.4: Apple accepted the universal app and DMG for notarization. CI checked the signed, stapled app
  in both the DMG and updater archive. The download page and both update channels serve 0.2.4.
  Also updated zbus to 5.19.3 for RUSTSEC-2026-0752.
- 0.2.0: agent panel (Claude Code, experimental Codex), connect an existing agent, send a report with
  user approval, sync on launch and F5.
- CI green again: zbus 5.19.2, zvariant 5.15.2 and tiny_http 0.12.2 for five advisories (`bdd3a60`).
- `@glslop/core` 0.1.3 published to npm, and glslop.com uses it: pass `WIDTH`/`HEIGHT` work on the site too.
  The site's opt-in WebGPU renderer leaves sized shaders to WebGL2 until it learns sizes. The studio's "the
  site ignores pass sizes" note is gone.
- glslop.com/studio explains the agent panel, for people who use the Claude app or claude.ai.
- The **agent** button sits apart from the page tabs and lights up differently; Claude sign-in's Terminal
  window says what it is and when it's done.
- Released 0.2.1, then 0.2.2 and 0.2.3 with Codex's sub-agents switched off (two settings). The Mac build of
  each passed `test:app` (105/105) before publishing.

### Real-world checks on the current stable release

- [x] **Codex:** a real model (ChatGPT sign-in, Codex 0.180.0, 2026-12-29) changed a shader through the
      studio's tools, and undo brought it back. Checked from the command line with the studio's exact Codex
      settings, against 0.2.2's MCP endpoint; not yet clicked through in the panel (the sign-in button). The
      checks found sub-agents left on twice: `multi_agent` (off in 0.2.2) and `[agents] enabled` (off in
      0.2.3). Details in `docs/design/agent-panel.md`. Codex stays labelled experimental until someone uses it
      in the panel.
- [ ] **Codex in the panel:** sign in with ChatGPT, make a visible edit, undo it. A CLI login doesn't count.
- [ ] **Mac:** note the next browser install and update from an ad-hoc build. Check sign-in survives,
      and an agent edit and undo redraw after hiding and showing the window. No extra beta for this.
- [ ] **Windows and Linux:** observe an older installation updating to current stable.
- [ ] **Connect flow in the Claude app's Code tab:** paste into an open chat, say yes to the offer, check
      that a new chat connects. Matters more now (see "Who it's for"); needs someone with the Claude app.

Done before 0.2.0: Claude sign-in and the MCP setup on a second person's PC (2026-12-22); a report from an
agent reached Discord (2026-12-23).

## Who it's for next (Kyle, 2026-12-29)

People who already use glslop but not the studio: somewhat technical, and often using Claude in the browser
or the Claude app rather than Claude Code in a terminal. So the path from "I have a Claude account" to "the
agent changed my shader" has to work without knowing what a CLI is. That shapes phases 1 and 2.

## Next

The order comes from people using it, not from this list. Watch someone, then reorder.

**Phase 1 (January): put it in front of glslop users.**

1. **Watch two glslop users who don't use the studio yet.** Kyle invites them, with a shader link and a
   short clip of the agent editing. They install, fork a shader, change it with the agent, save, close the app,
   come back the next day and try another edit. Sharing is optional. Don't coach unless they're stuck; write down each
   stop. Whatever stops most of them goes to the top of this list. The first session (2026-12-22) showed the
   agent setup was hard to find (fixed in beta.4 and beta.5) and that new posts didn't show up (fixed in
   beta.6).
2. **Getting Claude Code without a terminal.** For someone who has only used claude.ai or the Claude app,
   installing Claude Code is the likely first stop. Find out in the sessions, then make the panel's setup
   screen walk them through it (or install it for them, if Anthropic's installer allows that).
3. **Decide after the return visit.** Record OS, previous agent setup, first point of confusion, help
   needed, time to a visible edit, and whether they reopened the same work and conversation. Count a
   private save as making something; record sharing separately. If either user can't finish, fix the first
   blocker and repeat that step with a new user. If both finish unaided, move on to the making loop.
   Two sessions find problems; they don't measure adoption.

**Phase 2 (spring): the making loop.** Likely, in the order sessions confirm them:

4. **The agent loop's known break:** saving a fork as a file and opening that file starts a new
   conversation. First candidate if setup works: after restarting, reopen the saved file and continue the
   same conversation. A separate fork of the same parent must still get its own chat.
5. **Before and after:** agents' most common failure is a plausible wrong picture with no error. One toggle
   that shows the previous and the new version at the same time and inputs. Try it on real edits before
   building more comparison tools.
6. **Finding yesterday's work.** Resume the last shader, and a short list of recent work: local, forked from
   the site, changed since publishing. Not full version history.
7. **Open from a glslop.com link.** Paste a shader URL, get a local fork with its parent recorded.
8. **Publishing from the studio:** watch where it fails in the sessions before planning changes.

**In the plan for 2027, after that:**

- **Site integration:** "open in studio" on shader pages, "made with glslop studio" on what was made in it,
  and a mention of the app on shaders that miss the autoplay bar.
- **Mods:** a versioned, documented mod API (`studio.apiVersion`, and mods declaring what they need), then a
  way to install a mod from a link, then a mod gallery on glslop.com once people share mods. First write two
  mods using only the documented API (a poster contact sheet, a custom input controller) and note every
  private thing they needed.

**Not part of glslop studio, ever (Kyle, 2026-12-29):** a live performance mode (audio input, MIDI, VJ
output).

## Small fixes

- The diff on an agent's change card is one block from the first to the last changed line, not a real diff.
- Linux AppImage: after an update the old launcher process stays until quit, and the file keeps its
  old version in its name. Cosmetic; comes from Tauri's updater.
- Svelte `state_referenced_locally` warnings (about 50). Harmless; clean up when touching those files.
- `test:app` on the Mac once timed out in its "pass sizes" section (2026-12-29; the same build passed on the
  next run). Likely `nextPollTick` in `packages/core/src/runtime.ts` waiting on animation frames that a hidden
  window doesn't run, when it reports itself as visible. If it happens again, poll with a timer while no frame
  has arrived for a while.
- The site's `tests/iteration-journal.test.ts` fails on macOS: it compares a temp path that macOS reports as
  both `/var/...` and `/private/var/...`. A test bug, in the site repo.

## Later, each needing its own decision

- **Agent panel:** variants side by side, keeping parts of an agent's change, a conversation that isn't tied
  to a shader, a pop-out window, attaching images or a selection, API keys, an extension for regular chat in
  the Claude app (the audience above makes this one worth a look: their Claude chat can't reach the studio
  today).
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
- Window size memory; checksums on the download page.
- **Windows installation:** record SmartScreen friction in phase 1. Prefer a no-fee route; compare Store
  MSIX with eligibility for free direct signing before paying or changing licenses. See [RELEASING.md](RELEASING.md#signing-the-windows-installer-later).

## Parked, with what would un-park it

- **Linux runtime swap:** a supported Linux workflow that is measurably unusable.
- **Sync endpoint:** sync costing users time or the server money.

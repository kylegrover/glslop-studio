# Roadmap

What comes next, and what we decided not to do yet. This is the only list of open work: other docs describe
how things are. Update it when a release ships or a decision changes. Past releases are on
[GitHub](https://github.com/kylegrover/glslop-studio/releases).

## Now

**Stable: 0.2.2** (2026-12-29). 0.2.0 (2026-12-28) added the agent panel (the user's own Claude Code, or Codex
as experimental), one-button setup for an agent the user already has, reports from agents about the studio, and a
sync on every launch and on F5. 0.2.1 and 0.2.2 are phase 0's fixes, below.

**Phase 0** (clean slate, before the new year): CI green, pass sizes on glslop.com, the agent panel on the
download page, the last 0.2.0 checks and the small fixes, then a release. Shipped as 0.2.1 and 0.2.2 (the second
for the Codex fix below). What's left needs Kyle or his other machines. Phases 1 and 2 start in January (below).

Done 2026-12-29:
- CI green again: zbus 5.19.2, zvariant 5.15.2 and tiny_http 0.12.2 for five advisories (`bdd3a60`).
- `@glslop/core` 0.1.3 published to npm, and glslop.com uses it: pass `WIDTH`/`HEIGHT` work on the site too.
  The site's opt-in WebGPU renderer leaves sized shaders to WebGL2 until it learns sizes. The studio's "the
  site ignores pass sizes" note is gone.
- glslop.com/studio explains the agent panel, for people who use the Claude app or claude.ai.
- The **agent** button sits apart from the page tabs and lights up differently; Claude sign-in's Terminal
  window says what it is and when it's done.
- Released 0.2.1, then 0.2.2 with Codex's sub-agents switched off. The Mac build of each passed `test:app`
  (105/105) before publishing; glslop.com serves 0.2.2 on both channels.

### Still to check on 0.2.0

- [ ] **Codex, as soon as possible:** a completed ChatGPT sign-in and one real edit in the panel. Never done
      with a real model; needs Kyle's ChatGPT login (about 5 minutes, on his own time). Kyle's Mac has Codex
      0.164.0 (latest 0.180.0). Keep Codex labelled experimental until it passes.
      Done 2026-12-29: the safety check on Codex 0.180.0 with a stand-in model. It found sub-agents
      (`multi_agent`) left on in 0.2.0 and 0.2.1: a model could start one with a local image file attached,
      and the image was sent to the model, around the switched-off image tool. Off in 0.2.2. Nobody had
      signed Codex in yet, so do the real test on 0.2.2 or later.
- [ ] **Mac:** one agent edit and undo in the panel (on 0.2.2), with the window hidden and shown in between. (beta.8's
      picture stayed paused after the window was hidden; fixed in 0.2.0 and checked in Kyle's window.) Done
      on the Mac (2026-12-25): app checks pass, the panel finds Claude Code and Codex from the Dock, Claude
      sign-in works, in-app update works.
- [ ] **Updating** an installed 0.1.3 or 0.2.0 to 0.2.2 on Windows and Linux (they offer it at their next launch).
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
   short clip of the agent editing. They install, fork a shader, change it with the agent, close the app,
   come back the next day and share or publish the result. Don't coach unless they're stuck; write down each
   stop. Whatever stops most of them goes to the top of this list. The first session (2026-12-22) showed the
   agent setup was hard to find (fixed in beta.4 and beta.5) and that new posts didn't show up (fixed in
   beta.6).
2. **Getting Claude Code without a terminal.** For someone who has only used claude.ai or the Claude app,
   installing Claude Code is the likely first stop. Find out in the sessions, then make the panel's setup
   screen walk them through it (or install it for them, if Anthropic's installer allows that).
3. **Sign the Mac app.** Kyle is getting an Apple Developer ID soon; steps in
   [RELEASING.md](RELEASING.md#signing-the-mac-app-planned). Until then macOS blocks the first launch.

**Phase 2 (spring): the making loop.** Likely, in the order sessions confirm them:

4. **The agent loop's known break:** saving a fork as a file and opening that file starts a new
   conversation.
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
- Window size memory; checksums on the download page; signing the Windows installer (SmartScreen is one
  click today; cost and steps in [RELEASING.md](RELEASING.md#signing-the-windows-installer-later)).

## Parked, with what would un-park it

- **Linux runtime swap:** a supported Linux workflow that is measurably unusable.
- **Sync endpoint:** sync costing users time or the server money.

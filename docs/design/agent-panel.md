# Agent panel

In 0.2.0, with Claude Code, and Codex as experimental. What's still to check, and ideas for later, are in
the [roadmap](../../ROADMAP.md). **Decided** marks Kyle's decisions.

An optional panel beside the shader. The user asks for a change; the agent edits the open shader, reads
the errors, looks at the picture and asks when it's a matter of taste. It runs the Claude Code
or Codex the user has installed, with their own account. The studio doesn't ship or download an agent.

## How it works

```
AgentPanel.svelte ── agent.svelte.ts ── agent.rs ── claude -p (stream-json)
                          │                       └─── codex app-server (JSON-RPC)
                          │                            │
                       viewer  ◄──  mcp.ts  ◄── POST /mcp?chat=<id>
```

| File | Job |
|---|---|
| `src/ui/AgentPanel.svelte` | Setup screen, messages, cards, composer |
| `src/core/agent.svelte.ts` | Conversations: which one shows, sending, stopping, saving, what each tool call shows |
| `src/studio/claude.ts` | Reads Claude Code's output; the instructions the agent gets (`SYSTEM`) |
| `src/studio/codex.ts` | Speaks Codex's protocol and turns its notifications into the same events |
| `src/studio/mcp.ts` | The tools an agent may use, for the panel and for outside agents |
| `src-tauri/src/agent.rs` | Finds, starts and stops Claude Code and Codex; opens Claude Code's sign-in terminal |
| `src/ui/Shell.svelte` | Where the panel sits: dock, size, open or closed (`settings.agentPanel`) |

Conversations are saved in `~/.glslop-studio/agent/chats/`. The engine keeps its own copy of each session,
which is what makes it remember; if that is gone, the panel starts a new session and says so.

## Behaviour worth knowing

- **One conversation per shader (decided).** The key is the document's identity, the same one autosave
  uses (`docId` in `src/ui/edits.ts`).
- **Sending hands over the editor.** Unapplied edits are applied first and the agent may change them.
  Anything typed after that is protected: the agent's update is refused until it has read the new text.
  Undo brings the typed text back.
- **glslop.com shader pages don't keep edits,** so the agent's first change opens an autosaved fork.
  Back on the page, the panel offers the last version from the conversation.
- **Switching shaders mid-turn:** the agent is refused and told it can't see or change its shader now.
- **Changing engine mid-conversation** starts a new session in the other one, and the panel says so.
- **Questions don't block.** The agent asks, its turn ends, and the answer is the next message.
- **Processes:** one per conversation in use, closed on switching away, after 10 idle minutes, on page
  reload and on quit.

## Safety

The agent reads shaders written by strangers, so text in one could try to steer it. It gets a fixed list
of shader tools and arguments:

- No file paths in or out; pictures come back as images.
- No `force`, publishing, mods, settings or running code.
- A separate token that doesn't open the rest of the bridge.
- Feedback about the studio (`src/core/feedback.ts`) waits for the human's click unless they chose to
  always send.
- The panel also turns off Claude Code's own tools, and the user's hooks, memory, output style and MCP
  servers. It does load their user settings, because an API key or cloud provider can be set up there.

Codex has no switch that removes all its tools, so it's limited in layers (`agent.rs`):

- Its own `CODEX_HOME` in `~/.glslop-studio/agent/codex`. It has its own sign-in and doesn't read or change
  the user's Codex setup.
- Shell, image files, web search, plugins, hooks, sub-agents and the rest are turned off by feature flags.
- Anything left is stopped by the read-only sandbox with approvals off. The studio refuses anything Codex asks
  permission for.

Checks:

- Codex 0.177.1, stand-in model (a local server speaking OpenAI's protocol, set as Codex's model provider):
  tried to write files, run a command and read an image file, and got nowhere.
- Codex 0.180.0, stand-in model (2026-12-29): found `multi_agent` (sub-agents) on in 0.2.0 and 0.2.1. A
  sub-agent could be started with a local image file attached, and the image reached the model, around the
  switched-off image tool. Without any of the studio's settings Codex had a shell, and the read-only sandbox
  still blocked writing a file.
- Codex 0.180.0, **real model** with ChatGPT sign-in (2026-12-29): it changed a shader through the studio's
  tools (getSource, snapshot, setSource, render), and `viewer.undo` brought the original back. It still had
  `collaboration.spawn_agent` in 0.2.2: sub-agents have a second switch, `[agents] enabled`, which the stand-in
  never saw. Off since 0.2.3. With it off, a real model has code mode (`exec`: JavaScript in an isolated V8
  that can only call the tools listed here), `apply_patch` (refused: "writing is blocked by read-only
  sandbox"), MCP resource reads (the studio offers none), a clock, questions to the user, and the studio's
  tools.

A stand-in model sees fewer tools than a real one, so check with a real sign-in. When Codex changes: run
`codex exec` with `CODEX_HOME` set to a folder holding the studio's `config.toml` (from `codex_config()` in
`agent.rs`) and a copy of a ChatGPT `auth.json`, the studio's MCP server added with `-c`, and ask it to list
every tool, nested ones too, and to try starting an agent. Delete the `auth.json` copy afterwards.

Outside agents connected through Settings get the same tool list, but keep their own file and shell tools.
The studio never sees a Claude login: signing in happens in Claude Code, in a terminal. ChatGPT sign-in
happens in the browser; Codex runs it and keeps the login (OS keychain if there is one, else a file).

## Known gaps

Tracked in the [roadmap](../../ROADMAP.md): a saved fork starts a new conversation, the change card's diff is one
block, and the panel can't attach images or a selection.

When the studio window is hidden (minimized, covered, or on another desktop), the picture pauses and plays again
when it's shown; an agent's change made meanwhile is drawn once, frozen. `viewer.state` reports `paused`.

## Anthropic's terms

Their legal page requires agreeing to the Commercial Terms for products that run Claude Code; Kyle did on
2026-12-22. The panel is built to meet its conditions, so keep these:

- The program is the user's own, unmodified.
- Every sign-in method stays available, and the studio never handles a Claude login.
- Users pay Anthropic directly.
- "Claude Code" isn't in the feature's name.

Signed in with a plan, `claude -p` draws from the plan's limits. Anthropic paused a change to that in June 2026
and may bring it back, so don't advertise plan usage.

## Decided for later

One conversation that isn't tied to a shader may come, as an option. API keys go in a file at first and the OS
keychain later.

## Not chosen

Downloading Pi (~60 MB) and running both providers through it. It worked in tests, but adds a download, a
pinned dependency and a bundled extension. It remains an option for API keys and other providers.

`mockups/agent-panel.html` is from that plan. Its variants, global conversation and pop-out are still
useful as sketches; its opt-in, download and account screens are out of date.

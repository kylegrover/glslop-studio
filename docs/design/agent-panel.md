# Agent panel

Status (2026-12-22): the Claude Code panel is on main (0.2.0-beta.1). Codex is on the `codex-panel` branch.
**Decided** marks Kyle's decisions.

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
  Anything typed after that is protected: the agent's update is refused.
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
- Shell, image files, web search, plugins, hooks and the rest are turned off by feature flags.
- What's left, its patch tool, is stopped by the read-only sandbox with approvals off. The studio refuses
  anything Codex asks permission for.

A stand-in model that tried to write files, run a command and read an image file got nowhere on Codex
0.177.1. Flags can change between versions, so repeat that test when Codex changes.

Outside agents connected through Settings get the same tool list, but keep their own file and shell tools.
The studio never sees a Claude login: signing in happens in Claude Code, in a terminal. ChatGPT sign-in
happens in the browser; Codex runs it and keeps the login (OS keychain if there is one, else a file).

## Known gaps

- Saving a fork as a file and opening that file starts a new conversation.
- The diff on a change card is one block from the first to the last changed line, not a real diff.
- The panel can't attach images or an editor selection.

## Before release

1. **Anthropic's Commercial Terms.** Their legal page requires agreeing to them for products that run
   Claude Code. The panel is built to meet its listed conditions: the binary is unmodified, every sign-in
   method stays available, users pay Anthropic directly, and "Claude Code" isn't in the feature's name.
   Kyle agreed to the terms on 2026-12-22. Signed in with a plan, `claude -p` draws from the plan's limits;
   Anthropic paused a change to that in June 2026 and may bring it back, so don't advertise plan usage.
2. **Mac.** The panel hasn't been run there, including finding either engine and the sign-in terminal.
3. **A real sign-in.** Both buttons (Claude plan, API billing) were checked with a stand-in for Claude Code
   on Windows, and the first one on Linux. ChatGPT sign-in was started and cancelled, never completed.
4. **Codex with a real model in the panel.** The panel was tested on Windows with the real Codex program and a
   stand-in model. A real model used a stand-in studio tool and saw its picture, outside the panel.

## Next

**After people have used it:** variants side by side, a global conversation for keeping track of work,
a pop-out window, API keys (**decided:** a file at first, the OS keychain later).

## Not chosen

Downloading Pi (~60 MB) and running both providers through it. It worked in tests, but adds a download, a
pinned dependency and a bundled extension. It remains an option for API keys and other providers.

`mockups/agent-panel.html` is from that plan. Its variants, global conversation and pop-out are still
useful as sketches; its opt-in, download and account screens are out of date.

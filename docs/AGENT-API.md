# Driving glslop studio from your agent

The studio has an agent panel (Ctrl+J) that runs your own Claude Code or Codex. This page is about driving the
studio from outside instead, with whatever agent you already use. There are two levels of access:

- **Working on shaders:** the built-in MCP endpoint (section 1). Start here.
- **Full control**, including changing the studio itself: the bridge, over MCP, HTTP or the CLI
  (sections 2 to 4). All three go to the same tool registry, so a tool a mod adds shows up in each.

## 1. Built-in MCP endpoint

The studio has to be open. Click **connect Claude / Codex** on the new page or in the footer, copy the
instructions, and paste them into your agent's chat. This works with agents that can run commands (Claude
Code, the Code tab in the Claude app, Codex), also in a chat that's already open. The agent connects at once
with plain HTTP requests, then offers to add the studio to its own MCP settings for later chats.

The window says when an agent has reached the studio. Under "other ways to connect" it has the MCP setup to paste by hand.

Regular chat in the Claude app can't use this endpoint: its custom connectors run from Anthropic's servers
and can't reach your computer. Use section 2 there.

It's a streamable HTTP MCP server, without sessions, so single requests work too:

```
POST http://127.0.0.1:47615/mcp
Authorization: Bearer <contents of ~/.glslop-studio/mcp-token>
```

It offers a fixed list of shader tools: open, edit, undo, set inputs, look, compile, measure, and search
the corpus, plus `feedback__send`. Pictures come back as images. Shaders are written by strangers and may contain text aimed at
your agent, so this endpoint takes no file paths, has no `force`, and can't publish, change settings or
run code. Mod tools don't appear here.

These limits cover what the studio does for the agent. They don't restrict the agent's own file and
shell tools.

The token survives restarts and doesn't work on the full bridge below. **Disconnect all** in Settings
replaces it. If another program holds port 47615, the studio picks the next free one and the saved
address stops working; set `bridgePort` in `settings.json` to choose a different port.

## 2. MCP with full control

```sh
claude mcp add glslop-studio -- node /path/to/glslop-studio/bin/glslop-studio-mcp.mjs
```

This is a zero-dependency stdio server that forwards to the running studio. Dots in tool names become
`__` (`corpus.search` → `corpus__search`). When mods change the tool list, the server sends
`notifications/tools/list_changed`.

## 3. HTTP

When the studio launches, it writes `~/.glslop-studio/bridge.json`:

```json
{ "url": "http://127.0.0.1:47615", "token": "…", "pid": 1234 }
```

```
GET  /tools                 -> { tools: [{ name, description, input, source }], instructions, backend }
POST /tools/<name>  {args}  -> { result } | { error }   (400 on error)
Authorization: Bearer <token>
```

It binds to localhost only, and the token changes every launch. Calls can take minutes (for example
`bench.corpus` on d3d11), and the timeout is 10 minutes.

**The token is full control of the studio.** Anything holding it can run code in the app (`mods.eval`),
install mods, and read and write files as you. Treat `bridge.json` like an SSH key: don't paste it into
chats or commit it. On macOS and Linux the file is readable only by you.

What the token (and any mod) cannot do:

- **Read your glslop login.** Tokens stay in the native layer and are only ever sent to the server
  you signed in to.
- **Publish without you.** The `publish` tool opens a confirmation window that shows every field being
  sent (title, tags, AI credit and prompt, poster, the full source). The native layer opens it and sends
  the request itself, and only that window can approve. There is no other write path to your account;
  the authenticated API door for mods is read-only. (A hostile *mod* is a different matter: mods run with
  the app's full file access, so they are trusted code. See the README.)

## 4. CLI

```sh
node bin/studio.mjs                          # list tools
node bin/studio.mjs compile '{"id":"mtxplbl7"}'
node bin/studio.mjs mods.eval @script.js     # a .js file is sent as {code}
```

## Starter tools

| Tool | Purpose |
|---|---|
| `gpu.env` | Backend, GPU, extensions. Include it in every timing report. |
| `corpus.sync` / `corpus.search` / `corpus.get` / `corpus.lineage` | The glslop corpus, cached locally. Search covers listed shaders only, matching the site; lineage is derived locally |
| `thumbs.prefetch` / `thumbs.stats` / `thumbs.clear` | Locally rendered thumbnail cache |
| `parse` | ISF header: inputs and passes |
| `compile` | Cold compile on this GPU: ok, errors, ms, translated size (`translated:true` returns the driver's source) |
| `render` | PNG still (poster semantics) or stepped `frames`, written to a file. **Look at the image.** |
| `advise` | Compile-cost estimate, plus findings with concrete fixes (`measure:true` also compiles). See COMPILE-COST.md |
| `bench.corpus` / `bench.summary` / `bench.stop` | Corpus compile times on this backend vs the D3D11 reference |
| `viewer.open` (id → detail page, isf/path → editor) / `viewer.setSource` / `viewer.undo` / `viewer.setInputs` / `viewer.state` / `viewer.getSource` / `viewer.snapshot` | Work in front of the human: hot-reload what they are watching, and read their edits and slider values |
| `ui.toast` / `ui.openView` | Talk to the human, or switch views |
| `publish` | Ask the human to publish a shader. Full bridge only, not the `/mcp` endpoint |
| `feedback.send` | Report a problem with the studio to its developers. The human approves the text first |
| `mods.list` / `mods.write` / `mods.reload` / `mods.disable` / `mods.enable` / `mods.eval` | Change the studio itself |

Every tool accepts `{isf}`, `{id}` (corpus) or `{path}` where it makes sense.

## Changing the studio from an agent

```
mods.write { "file": "my-tools/index.js", "contents": "export function activate(studio){ ... }" }
```

That writes the file into the mods folder and reloads it, so the new tools are callable right away. Use
`mods.eval` for one-off experiments, and `mods.write` for anything that should still be there after a
restart. Read docs/MODDING.md first.

## Habits that worked (from the glslop blindtests)

- Look at every render before you believe it. A compile that succeeds can still produce a black or
  wrong image.
- Report compile times together with their backend. Vulkan/Metal times say nothing about what a Windows
  Chrome visitor pays (D3D11/FXC), so run `advise` before publishing.
- Test a performance theory with one measurement before acting on it.
- Publishing to glslop.com stays with the human: `publish` only opens a window where they approve it.

## Testing the app from an agent

Environment variables for running a disposable copy of the app:

| Variable | Effect |
|---|---|
| `GLSLOP_STUDIO_HOME` | Use this folder instead of `~/.glslop-studio` (settings, cache, mods, `bridge.json`). Such a copy also has its own sign-in: it never sees or uses the real app's glslop account. |
| `GLSLOP_STUDIO_NO_BROWSER=1` | `account.signIn` doesn't open the default browser. Read the sign-in URL from `studio.state.authUrl` (or the `auth:url` event) and open it in your own browser. |
| `GLSLOP_STUDIO_SIGNIN_WAIT_S` | How long sign-in waits for the browser (default 600). Short values test the "sign-in expired" page. |
| `GLSLOP_STUDIO_HIDDEN=1` | No visible window. The app runs normally and answers the bridge: for tests and for agents that don't need a human watching. |

Only one studio runs per user: a second launch focuses the first and exits. A run with its own
`GLSLOP_STUDIO_HOME` is separate, so test copies can run next to the real one.

Point a test copy at a local glslop dev server with `{"glslopBase": "http://127.0.0.1:4399"}` in its
`settings.json`. Sign-ins are stored per server, so this never touches a real glslop.com login.

## Feedback about the studio

When the tools block you, confuse you or lack something, finish the task and then call `feedback.send` with
`trying` and `problem` (plus `suggestion`, `tool` and `error` if they help). Leave out shader code, file paths
and anything about the human.

The call returns at once. The human sees the exact text and can send it, drop it, always send, or turn
feedback off. Reports go to glslop.com's contact form without an account, with the studio's version, the OS
and how the agent was connected. The limit is 1500 characters and three reports an hour. If the studio
itself isn't answering, give the human your report instead.

## When a call is cut off

`viewer.state` has a `studio` part: `version`, `startedAt`, and `lastRun` with how the run before this one
ended: `update`, `relaunch`, `quit`, `page-crash` (the studio restarted itself) or `unexpected` (it crashed,
was killed, or the computer went down). If only the page crashed, the studio reloads it, answers the calls
that were waiting with an error, and sets `pageCrashedAt`. The human's unapplied edits are offered back.

## Editing next to a human

The editor is shared, so `viewer.setSource` won't replace text the human is still typing:

- `viewer.state` reports `dirty: true` while the human has edits they haven't applied.
- `viewer.setSource` is then refused unless you have read exactly the text that's in the editor. Read
  `viewer.getSource`, work their edits into your version and send it. If they typed since you read it,
  it's refused again. `force: true` (full bridge only) skips the check.
- The result says `replacedUnappliedEdits: true` when that happened, and undo brings their text back.
- If applying their edit fails to compile, it stays unapplied; `viewer.state` has the error.
- Your own update that failed to compile doesn't count as the human's: send the fix without `force`.
- Every update keeps what it replaced (20 steps). `viewer.undo` puts the last one back; the human has
  the same undo link next to the "updated by agent" badge.
- `viewer.open` waits for the shader to load and returns `loaded: true`.
- Edits to anything but the scratch buffer are autosaved to `workspace/autosave/` and offered back
  the next time a shader with that title is opened.

Uncaught errors in the window are shown to the human and kept in `studio.state.errors` (last 50).

## Shader weight

Every shader stage shows three gauges: **fps**, **desktop** (cold compile through the first frame on
the studio's backend) and **browser** (the same on ANGLE D3D11 + FXC, what glslop.com visitors on
Windows Chrome pay; glslop.com autoplays shaders under 500 ms). On Windows the browser number is
measured in a hidden background window; on Mac and Linux, or with the `browserProbe` setting off, it's
a static estimate and says so.

- `weight.measure` `{isf | path | id}`: both numbers for any source (defaults to the open shader).
- `viewer.setSource` `{isf, weight: true}`: apply and wait for the numbers in one call.
- `viewer.state` includes the current gauges under `weight`.
- `viewer.state` reports `paused: true` while the picture is paused (the human pressed pause, the window is
  hidden, or a video is exporting); `weight.fps` is then 0. A paused picture still shows each new version
  and input value, frozen at the paused time. Hiding the window and exporting pause it only until they end.

Measure before and after a change you expect to be heavy. A cold compile here can be 4–5× faster than
what visitors get.

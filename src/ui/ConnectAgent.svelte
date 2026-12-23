<script lang="ts">
  // Connect an agent the human already uses, through the limited /mcp endpoint and its own token
  // (docs/AGENT-API.md). Shown in Settings and in the window the "agent:connect" event opens (Shell).
  import { onMount } from 'svelte';
  import type { Studio } from '../studio/api';
  import { joinPath } from '../studio/host';
  import { agentPrompt, setupPrompt } from '../studio/connect';

  let { studio }: { studio: Studio } = $props();
  // svelte-ignore state_referenced_locally
  const boot = studio.host.boot;
  const mcpUrl = boot.bridgeUrl ? `${boot.bridgeUrl}/mcp` : null;
  const tokenFile = joinPath(boot.paths.config, 'mcp-token');
  // Read ahead of the click: WebKit only allows a clipboard write straight after one.
  let token = '';
  let msg = $state<string | null>(null);
  let manual = $state<string | null>(null);
  // svelte-ignore state_referenced_locally
  let seen = $state<{ at: number; name: string } | null>(studio.state.mcpSeen ?? null);

  const loadToken = () => studio.host.readText(tokenFile).then((t) => { token = t.trim(); }).catch(() => { token = ''; });
  onMount(() => {
    if (!mcpUrl) return;
    void loadToken();
    const offs = [studio.events.on('mcp:seen', (s: any) => (seen = s)), studio.events.on('mcp:reset', loadToken)];
    return () => offs.forEach((o) => o());
  });

  const BY_HAND: { name: string; text: (auth: string) => string; then: string }[] = [
    { name: 'Claude Code command', text: (auth) => `claude mcp add --transport http --scope user glslop-studio ${mcpUrl} --header "Authorization: ${auth}"`,
      then: 'Copied. Run it in a terminal, then start a new Claude Code session.' },
    { name: 'Codex config', text: (auth) => `[mcp_servers.glslop-studio]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "${auth}" }\n`,
      then: 'Copied. Paste it at the end of ~/.codex/config.toml, then start a new Codex session.' },
    { name: 'JSON for other agents', text: (auth) => JSON.stringify({ mcpServers: { 'glslop-studio': { type: 'http', url: mcpUrl, headers: { Authorization: auth } } } }, null, 2),
      then: 'Copied. Paste it into your agent\'s MCP settings (names vary a little between agents).' },
  ];

  async function copy(text: string, then: string) {
    manual = null;
    try { await navigator.clipboard.writeText(text); msg = then; }
    catch { msg = "Couldn't reach the clipboard. Copy this yourself:"; manual = text; }
  }
  function copyByHand(b: (typeof BY_HAND)[number]) {
    if (!token) { msg = `couldn't read ${tokenFile}`; manual = null; return; }
    void copy(b.text(`Bearer ${token}`), b.then);
  }
  async function resetToken() {
    manual = null;
    try {
      await studio.host.writeText(tokenFile, crypto.randomUUID().replace(/-/g, ''));
      studio.state.mcpSeen = null; seen = null;
      studio.events.emit('mcp:reset');
      msg = 'All agents are disconnected. Set up again the ones you want back.';
    } catch (e) { msg = `couldn't reset: ${(e as Error)?.message ?? e}`; }
  }
</script>

<div class="connect">
  {#if mcpUrl}
    <p>Let the agent you already use work on the open shader with you: the Claude app's Code tab, Claude Code, Codex, or another
      agent that can run commands. Copy a message and paste it into your chat.</p>
    <div class="ways">
      <div><button class="go" onclick={() => copy(agentPrompt(mcpUrl, tokenFile), 'Copied. Paste it into your chat. Your agent may ask before running commands.')}>copy message for this chat</button>
        <span>Works right away, in a chat you already have open.</span></div>
      <div><button class="go" onclick={() => copy(setupPrompt(mcpUrl, tokenFile), 'Copied. Paste it into your chat. When your agent is done, start a new chat to use the studio there.')}>copy message for every chat</button>
        <span>Your agent adds the studio to its own settings (MCP), once. Chats you start after that have it.</span></div>
    </div>
    {#if msg}<p class="msg" role="status">{msg}</p>{/if}
    {#if manual}<textarea readonly rows="6" onfocus={(e) => e.currentTarget.select()}>{manual}</textarea>{/if}
    <p class="seen" class:yes={seen}>{seen ? `✓ ${seen.name} reached the studio at ${new Date(seen.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'No agent has reached the studio since it opened.'}</p>
    <p class="muted">It can search shaders, edit the open one (you can undo it), see the picture and read errors. Through this connection
      it can't touch your files, publish, or replace edits you haven't applied. The studio has to be open.</p>
    <details><summary>set it up by hand, or disconnect</summary>
      <div class="row">{#each BY_HAND as b (b.name)}<button onclick={() => copyByHand(b)}>copy {b.name}</button>{/each}</div>
      <p class="muted">These contain a private token, so don't share them. Address: <code>{mcpUrl}</code></p>
      <div class="row"><button onclick={resetToken} title="makes a new token, so every connected agent has to be set up again">disconnect all</button></div>
    </details>
  {:else}<p class="muted">Not available in browser mode.</p>{/if}
</div>

<style>
  .connect { font-size: 13px; line-height: 1.45; }
  p { margin: 0 0 10px; }
  .ways { display: grid; gap: 8px; margin-bottom: 10px; }
  .ways > div, .row { display: flex; gap: 6px 10px; align-items: center; flex-wrap: wrap; }
  .ways span { flex: 1 1 240px; }
  button { font-family: var(--mono); font-size: 12px; border: 2px outset #e8e6dc; background: #e8e6dc; color: #000; padding: 2px 8px; cursor: pointer; }
  .go { background: var(--slime); border-color: var(--slime); font-weight: bold; min-width: 230px; padding: 4px 8px; }
  .msg { border: 2px solid var(--line); background: #fff; padding: 5px 8px; }
  textarea { width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 11px; margin-bottom: 10px; }
  .seen { font-weight: bold; } .seen:not(.yes) { font-weight: normal; opacity: .65; }
  summary { cursor: pointer; margin-bottom: 6px; }
</style>

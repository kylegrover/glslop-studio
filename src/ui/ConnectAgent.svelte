<script lang="ts">
  // Connect an agent the human already uses, through the limited /mcp endpoint and its own token
  // (docs/AGENT-API.md). Shown in Settings and in the window the "agent:connect" event opens (Shell).
  // One message to paste; the window then follows along: waiting, here, or last used.
  import { onMount } from 'svelte';
  import type { Studio } from '../studio/api';
  import { joinPath } from '../studio/host';
  import { agentPrompt, setupPrompt, type AgentSeen } from '../studio/connect';

  let { studio }: { studio: Studio } = $props();
  // svelte-ignore state_referenced_locally
  const boot = studio.host.boot;
  const mcpUrl = boot.bridgeUrl ? `${boot.bridgeUrl}/mcp` : null;
  const tokenFile = joinPath(boot.paths.config, 'mcp-token');
  // Read ahead of the click: WebKit only allows a clipboard write straight after one.
  let token = '';
  let msg = $state<string | null>(null);
  let manual = $state<string | null>(null);
  let copiedAt = $state(0);
  let now = $state(Date.now());
  // svelte-ignore state_referenced_locally
  let seen = $state<AgentSeen | null>(studio.settings.agentSeen ?? null);
  const waiting = $derived(copiedAt > 0 && !(seen && seen.at >= copiedAt));
  const here = $derived(!waiting && !!seen && now - seen.at < 10 * 60_000);

  const when = (at: number) => {
    const d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date(now).toDateString() ? `at ${time}` : `on ${d.toLocaleDateString()}`;
  };
  const loadToken = () => studio.host.readText(tokenFile).then((t) => { token = t.trim(); }).catch(() => { token = ''; });
  onMount(() => {
    if (!mcpUrl) return;
    void loadToken();
    const offs = [
      studio.events.on('mcp:seen', (s: any) => { seen = s; now = Date.now(); }),
      studio.events.on('mcp:reset', () => { seen = null; copiedAt = 0; void loadToken(); }),
    ];
    const t = setInterval(() => (now = Date.now()), 30_000);
    return () => { clearInterval(t); offs.forEach((o) => o()); };
  });

  const BY_HAND: { name: string; text: (auth: string) => string; then: string }[] = [
    { name: 'Claude Code command', text: (auth) => `claude mcp add --transport http --scope user glslop-studio ${mcpUrl} --header "Authorization: ${auth}"`,
      then: 'Copied. Run it in a terminal, then start a new Claude Code session.' },
    { name: 'Codex config', text: (auth) => `[mcp_servers.glslop-studio]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "${auth}" }\n`,
      then: 'Copied. Paste it at the end of ~/.codex/config.toml, then start a new Codex session.' },
    { name: 'JSON for other agents', text: (auth) => JSON.stringify({ mcpServers: { 'glslop-studio': { type: 'http', url: mcpUrl, headers: { Authorization: auth } } } }, null, 2),
      then: 'Copied. Paste it into your agent\'s MCP settings (names vary a little between agents).' },
  ];

  async function copy(text: string, then: string | null) {
    manual = null; msg = null;
    try { await navigator.clipboard.writeText(text); msg = then; }
    catch { msg = "Couldn't reach the clipboard. Copy this yourself:"; manual = text; }
  }
  function copyInstructions() { copiedAt = Date.now(); void copy(agentPrompt(mcpUrl!, tokenFile), null); }
  function copyByHand(b: (typeof BY_HAND)[number]) {
    if (!token) { msg = `couldn't read ${tokenFile}`; manual = null; return; }
    void copy(b.text(`Bearer ${token}`), b.then);
  }
  async function resetToken() {
    manual = null;
    try {
      await studio.host.writeText(tokenFile, crypto.randomUUID().replace(/-/g, ''));
      delete studio.settings.agentSeen;
      await studio.saveSettings();
      studio.events.emit('mcp:reset');
      msg = 'All agents are disconnected. Copy the instructions again for the ones you want back.';
    } catch (e) { msg = `couldn't reset: ${(e as Error)?.message ?? e}`; }
  }
</script>

<div class="connect">
  {#if mcpUrl}
    {#if waiting}
      <div class="step" role="status">
        <p><b>{manual ? 'Copy the text below' : 'Copied'}. Now paste it into your agent's chat and send it.</b></p>
        <p>Use a chat you already have open, or a new one. Your agent may ask before it runs a command; that's it connecting.</p>
        <p class="wait"><span class="dot"></span> waiting for your agent…</p>
      </div>
      <p class="muted">Nothing happening? In the Claude app, it has to be the <b>Code</b> tab; regular chat can't reach your computer.
        <button class="link" onclick={copyInstructions}>copy again</button></p>
    {:else if here && seen}
      <div class="step yes" role="status">
        <p><b>✓ {seen.name} is connected.</b></p>
        <p>Ask it for a change to the open shader. For example: "make it slower and moodier", or "add a slider for the glow".</p>
      </div>
      <p class="muted">Another agent, or a new chat that can't find the studio? <button class="link" onclick={copyInstructions}>copy the instructions again</button></p>
    {:else if seen}
      <p><b>{seen.name} last used the studio {when(seen.at)}.</b> If you let it add the studio to its settings, just mention glslop
        studio in any chat. If not, or if it can't find the studio, paste the instructions again.</p>
      <p><button class="go" onclick={copyInstructions}>copy instructions for my agent</button></p>
    {:else}
      <p>Already use Claude Code, Codex, or the Claude app's Code tab? Let it work on the open shader with you, in the chat you
        already have.</p>
      <p><button class="go" onclick={copyInstructions}>copy instructions for my agent</button> <span>then paste them into its chat</span></p>
    {/if}
    {#if msg}<p class="msg" role="status">{msg}</p>{/if}
    {#if manual}<textarea readonly rows="6" onfocus={(e) => e.currentTarget.select()}>{manual}</textarea>{/if}
    <p class="muted">It can search shaders, edit the open one (you can undo it), see the picture and read errors. Through this connection
      it can't touch your files, publish, or replace edits you haven't applied. The studio has to be open.</p>
    <details><summary>other ways to connect, or disconnect</summary>
      <p><button onclick={() => copy(setupPrompt(mcpUrl, tokenFile), 'Copied. Paste it into your agent\'s chat. When it\'s done, start a new chat.')}>copy a request to set it up for every chat</button>
        <span class="muted">your agent adds the studio to its own MCP settings</span></p>
      <div class="row">{#each BY_HAND as b (b.name)}<button onclick={() => copyByHand(b)}>copy {b.name}</button>{/each}</div>
      <p class="muted">This row is for setting up MCP by hand. It contains a private token, so don't share it. Address: <code>{mcpUrl}</code></p>
      <div class="row"><button onclick={resetToken} title="makes a new token, so every connected agent has to be set up again">disconnect all</button></div>
    </details>
  {:else}<p class="muted">Not available in browser mode.</p>{/if}
</div>

<style>
  .connect { font-size: 13px; line-height: 1.45; }
  p { margin: 0 0 10px; }
  .row { display: flex; gap: 6px 10px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
  .step { border: 2px solid var(--line); background: #fff; padding: 8px 10px; margin-bottom: 10px; }
  .step.yes { border-left: 10px solid var(--slime); }
  .step p { margin: 0 0 6px; } .step p:last-child { margin: 0; }
  button { font-family: var(--mono); font-size: 12px; border: 2px outset #e8e6dc; background: #e8e6dc; color: #000; padding: 2px 8px; cursor: pointer; }
  .go { background: var(--slime); border-color: var(--slime); font-weight: bold; font-size: 13px; padding: 6px 12px; }
  .link { background: none; border: 0; padding: 0; font: inherit; color: var(--link); text-decoration: underline; }
  .msg { border: 2px solid var(--line); background: #fff; padding: 5px 8px; }
  textarea { width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 11px; margin-bottom: 10px; }
  summary { cursor: pointer; margin-bottom: 6px; }
  .dot { display: inline-block; width: 8px; height: 8px; background: var(--magenta); animation: pulse 1s infinite; }
  :global(html[data-motion='off']) .dot { animation: none; }
  @keyframes pulse { 50% { opacity: .2; } }
</style>

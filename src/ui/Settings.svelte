<script lang="ts">
  import { onMount } from 'svelte';
  import type { Studio } from '../studio/api';
  import { joinPath } from '../studio/host';
  import { agentPrompt } from '../studio/connect';
  import type { Feedback, FeedbackMode, Report } from '../core/feedback';
  import { updateChannel } from '../core/updates';
  let { studio }: { studio: Studio } = $props();

  const boot = studio.host.boot;
  let backend = $state(studio.settings.angleBackend ?? boot.angleBackend);
  let noCache = $state(!!studio.settings.disableGpuCache);
  let env = $state<any>(null);
  let mods = $state<any[]>([]);
  let tools = $state<any[]>([]);
  let thumbSource = $state(studio.settings.thumbSource ?? 'auto');
  let hoverPlay = $state(studio.settings.hoverPlay !== false);
  let browserProbe = $state(studio.settings.browserProbe !== false);
  async function setProbe() { await setSetting('browserProbe', browserProbe); if (!browserProbe) await studio.state.weight?.stopProbe?.(); }
  let autoSync = $state(studio.settings.autoSync !== false);
  let syncMin = $state(studio.settings.syncIntervalMin ?? 15);
  let stats = $state<any>(null);
  // updates: the checkbox shows the channel in effect (a beta build follows betas unless told not to)
  let autoUpdate = $state(studio.settings.autoUpdate !== false);
  let betaUpdates = $state(updateChannel(studio.settings, studio.version) === 'beta');
  let dailyCount = $state(studio.settings.dailyCount !== false);
  let updBusy = $state(false);
  let updMsg = $state<string | null>(null);
  async function checkNow(install = false) {
    updBusy = true; updMsg = install ? 'downloading…' : 'checking…';
    try {
      const r = await studio.call('app.checkUpdate', { install }, { caller: 'ui' });
      updMsg = r.note === 'browser mode' ? 'updates need the desktop app'
        : r.available ? `v${r.version} is available (${r.channel})` : `you're up to date (${r.channel})`;
      updAvailable = !!r.available;
    } catch (e) { updMsg = 'check failed: ' + (e as Error).message; }
    finally { updBusy = false; }
  }
  let updAvailable = $state(!!studio.state.update);
  async function setSetting(k: string, v: unknown) { studio.settings[k] = v; await studio.saveSettings(); }
  async function refreshStats() {
    const c = studio.state.corpus;
    stats = { corpus: { shaders: c?.shaders.length ?? 0, listed: c?.shaders.filter((s: any) => s.listed).length ?? 0, syncedAt: c?.syncedAt }, thumbs: await studio.call('thumbs.stats'), liveCompiledInMemory: studio.state.live?.size() };
  }

  const refreshMods = async () => {
    mods = (await studio.call('mods.list')).mods;
    tools = studio.tools.list().map((t) => ({ name: t.name, source: t.source, hidden: t.hidden }));
  };
  onMount(() => {
    studio.call('gpu.env').then((e) => (env = e));
    refreshStats();
    refreshMods();
    const offs = [studio.events.on('mods:changed', refreshMods), studio.events.on('tools:changed', refreshMods), studio.events.on('feedback:changed', refreshFeedback)];
    refreshFeedback();
    return () => offs.forEach((o) => o());
  });

  // connect your agent: the limited /mcp endpoint and its own token (docs/AGENT-API.md)
  const mcpUrl = boot.bridgeUrl ? `${boot.bridgeUrl}/mcp` : null;
  const tokenFile = joinPath(boot.paths.config, 'mcp-token');
  let mcpMsg = $state<string | null>(null);
  const AGENTS: Record<string, (auth: string) => string> = {
    'Claude Code': (auth) => `claude mcp add --transport http --scope user glslop-studio ${mcpUrl} --header "Authorization: ${auth}"`,
    Codex: (auth) => `[mcp_servers.glslop-studio]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "${auth}" }\n`,
    'another agent': (auth) => JSON.stringify({ mcpServers: { 'glslop-studio': { type: 'http', url: mcpUrl, headers: { Authorization: auth } } } }, null, 2),
  };
  const COPIED: Record<string, string> = {
    'Claude Code': 'Copied. Run it in a terminal, then start a new Claude Code session.',
    Codex: 'Copied. Paste it at the end of ~/.codex/config.toml, then start a new Codex session.',
    'another agent': 'Copied. Paste it into your agent\'s MCP settings (names vary a little between agents).',
  };
  async function copyFor(agent: string) {
    try {
      const token = (await studio.host.readText(tokenFile)).trim();
      await navigator.clipboard.writeText(AGENTS[agent](`Bearer ${token}`));
      mcpMsg = COPIED[agent];
    } catch (e) { mcpMsg = `couldn't copy: ${(e as Error)?.message ?? e}`; }
  }
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(agentPrompt(mcpUrl!, tokenFile));
      mcpMsg = 'Copied. Paste it as a message to your agent. It may ask before running commands.';
    } catch (e) { mcpMsg = `couldn't copy: ${(e as Error)?.message ?? e}`; }
  }

  let codexMsg = $state<string | null>(null);

  // agent feedback (core/feedback.ts)
  let fbMode = $state<FeedbackMode | null>(null);
  let fbReports = $state<Report[]>([]);
  function refreshFeedback() { const f = studio.state.feedback as Feedback | undefined; fbMode = f?.mode ?? null; fbReports = f ? f.reports.map((r) => ({ ...r })) : []; }

  async function resetToken() {
    try {
      await studio.host.writeText(tokenFile, crypto.randomUUID().replace(/-/g, ''));
      studio.events.emit('mcp:reset');
      mcpMsg = 'All agents are disconnected. Copy the setup again for the ones you want back.';
    } catch (e) { mcpMsg = `couldn't reset: ${(e as Error)?.message ?? e}`; }
  }

  async function applyBackend() {
    studio.settings.angleBackend = backend;
    studio.settings.disableGpuCache = noCache;
    await studio.saveSettings();
    await studio.host.relaunch();
  }
  async function toggle(m: any) {
    await studio.call(m.enabled ? 'mods.disable' : 'mods.enable', { id: m.id, persist: true });
    refreshMods();
  }
</script>

<div class="settings">
  <h2>graphics backend</h2>
  <p class="muted">ANGLE translates WebGL to a native API. Chrome on Windows defaults to D3D11, where FXC makes heavy shaders take
    seconds to minutes to compile. Vulkan (and desktop GL) skip FXC. Changing this relaunches the app. Windows only; macOS always uses Metal.</p>
  <div class="row">
    <select bind:value={backend} disabled={boot.platform !== 'windows'}>
      {#if boot.platform !== 'windows'}<option value={boot.angleBackend}>{boot.angleBackend}</option>{/if}
      <option value="vulkan">vulkan</option>
      <option value="d3d11">d3d11 (what Chrome/Edge use on Windows)</option>
      <option value="gl">gl (desktop OpenGL)</option>
      <option value="d3d9">d3d9</option>
      <option value="default">webview default</option>
    </select>
    <label><input type="checkbox" bind:checked={noCache} /> disable GPU shader disk cache (honest cold timings)</label>
    <button onclick={applyBackend}>apply + relaunch</button>
  </div>
  <p class="muted">Also: env <code>GLSLOP_ANGLE=d3d11</code> / <code>GLSLOP_NO_GPU_CACHE=1</code> override for one launch.</p>
  {#if env}<pre class="env">{JSON.stringify(env, null, 2)}</pre>{/if}

  <h2>motion</h2>
  <div class="row">
    <label>animations
      <select value={studio.settings.motion ?? 'auto'} onchange={(e) => setSetting('motion', (e.currentTarget as HTMLSelectElement).value)}>
        <option value="auto">auto ({boot.platform === 'linux' ? 'calm on Linux' : 'full'}; calm if the OS asks for reduced motion)</option>
        <option value="full">full: live splash, thumbnail → shader morphs, dealt-in grid</option>
        <option value="calm">calm: short splash, simple fades</option>
        <option value="off">off</option>
      </select>
    </label>
    <span class="muted">applies at next launch</span>
  </div>

  <div class="row">
    <label>title bar
      <select value={studio.settings.titleBar ?? 'system'} onchange={(e) => setSetting('titleBar', (e.currentTarget as HTMLSelectElement).value)}>
        <option value="system">system (the OS's own frame)</option>
        <option value="custom">custom (glslop's own bar{boot.platform === 'macos' ? '; traffic lights stay' : ' and window buttons'}) · prototype</option>
      </select>
    </label>
    <span class="muted">applies at next launch</span>
  </div>

  <h2>shader weight</h2>
  <p class="muted">Under every shader: fps, plus how long a cold compile takes to reach the first frame here (desktop) and in
    Chrome on Windows (browser). glslop.com autoplays shaders whose browser number is under 500 ms.</p>
  <div class="row">
    <label><input type="checkbox" bind:checked={browserProbe} onchange={setProbe} disabled={boot.platform !== 'windows'} />
      measure the browser number for real (Windows: a hidden background window running Chrome's D3D11 compiler,
      started on first use, closed after 5 idle minutes). Off, or on Mac/Linux: a static estimate from the source.</label>
  </div>
  <div class="row">
    <button onclick={() => studio.views.open('bench')}>compile bench</button>
    <span class="muted">compile every shader on this backend and compare with the D3D11 reference (Ctrl+4)</span>
  </div>

  <h2>data + caching</h2>
  {#if studio.state.thumbMode?.worker === false}
    <p class="muted">Thumbnails are downloaded from glslop.com here (this system's webview can't render them in the
      background), and only the shader under the mouse plays live. Sync still fetches just the slim shader list plus
      source once per new shader.</p>
  {:else}
    <p class="muted">Thumbnails render locally on your GPU (a few ms each{boot.angleBackend === 'vulkan' ? ' on Vulkan' : ''}), so glslop.com
      only serves the slim shader list on sync, plus source once per new shader. Nothing else.</p>
  {/if}
  <div class="row">
    <label>thumbnails
      <select bind:value={thumbSource} onchange={() => setSetting('thumbSource', thumbSource)}>
        <option value="auto">render locally, download poster only if it fails</option>
        <option value="local">render locally only</option>
        <option value="server">download posters from glslop.com</option>
      </select></label>
    <label><input type="checkbox" bind:checked={hoverPlay} onchange={() => setSetting('hoverPlay', hoverPlay)} /> play on hover</label>
    <label><input type="checkbox" bind:checked={autoSync} onchange={() => setSetting('autoSync', autoSync)} /> sync on launch</label>
    <label>min between syncs <input type="number" min="0" style="width:60px" bind:value={syncMin} onchange={() => setSetting('syncIntervalMin', +syncMin)} /></label>
  </div>
  <div class="row">
    <button onclick={() => studio.call('corpus.sync', { force: true }, { caller: 'ui' }).then(refreshStats)}>sync now</button>
    <button onclick={() => studio.call('thumbs.prefetch', {}, { caller: 'ui' }).then(refreshStats)}>render all thumbnails</button>
    <button onclick={() => studio.call('thumbs.clear', {}, { caller: 'ui' }).then(refreshStats)}>clear thumbnails</button>
  </div>
  {#if stats}<pre class="env">{JSON.stringify(stats, null, 2)}</pre>{/if}

  <h2>updates</h2>
  <p class="muted">You have <b>v{studio.version}</b>. The app looks for a new version at launch and every few hours while it's open,
    and shows an update button in the header. Nothing is downloaded until you click.</p>
  <div class="row">
    <button onclick={() => checkNow(false)} disabled={updBusy}>check for updates</button>
    {#if updAvailable}<button onclick={() => checkNow(true)} disabled={updBusy}>install + restart</button>{/if}
    {#if updMsg}<span>{updMsg}</span>{/if}
  </div>
  <div class="row">
    <label><input type="checkbox" bind:checked={autoUpdate} onchange={() => setSetting('autoUpdate', autoUpdate)} /> check automatically</label>
    <label><input type="checkbox" bind:checked={betaUpdates} onchange={() => setSetting('betaUpdates', betaUpdates)} /> beta updates (early builds, may be rough)</label>
    <label title="The first update check of each day tells glslop.com this version and OS, so it can count how many copies are in use. No install id, no account, nothing about what you do in the app."><input type="checkbox" bind:checked={dailyCount} onchange={() => setSetting('dailyCount', dailyCount)} /> send daily usage count</label>
  </div>
  <p class="muted">Daily usage count: once a day the update check also sends this app's version and OS ("{studio.version}, {studio.host.boot.platform}"), and glslop.com adds one to that day's count. No id, no account, nothing about what you do here.</p>

  <h2>paths</h2>
  <table><tbody>
    {#each Object.entries(boot.paths) as [k, v]}
      <tr><td>{k}</td><td><code>{v}</code></td><td><button onclick={() => studio.host.open(v)}>open</button></td></tr>
    {/each}
  </tbody></table>

  <h2>connect your agent</h2>
  {#if mcpUrl}
    <p class="muted">Let Claude Code, Codex or another MCP agent work on shaders with you while the studio is open. It can search
      shaders, edit the open one (you can undo it), see the picture and read compile errors. Through this connection it
      can't touch your files, publish, or replace edits you haven't applied.</p>
    <p>The quick way, for an agent that can run commands (Claude Code, the Code tab in the Claude app, Codex):</p>
    <div class="row"><button class="primary" onclick={copyPrompt}>copy instructions for your agent</button> <span class="muted">then paste them as a message. Nothing to install.</span></div>
    <p>Or connect it as an MCP server, so it's there in every session:</p>
    <div class="row">
      {#each Object.keys(AGENTS) as agent}<button onclick={() => copyFor(agent)}>copy setup for {agent}</button>{/each}
      <button onclick={resetToken} title="makes a new token, so every connected agent has to be set up again">disconnect all</button>
    </div>
    {#if mcpMsg}<p class="mcp-msg">{mcpMsg}</p>{/if}
    <p class="muted">Address: <code>{mcpUrl}</code>. The MCP setup contains a private token, so don't share it.</p>
  {:else}<p class="muted">Not available in browser mode.</p>{/if}

  {#if fbMode}
    <h2>agent feedback</h2>
    <p class="muted">When the studio gets in your agent's way, the agent can write a short report for the developers. It goes to
      glslop.com with the studio's version and your OS, without your name or account.</p>
    <div class="row"><label>reports: <select value={fbMode} onchange={(e) => studio.state.feedback.setMode(e.currentTarget.value)}>
      <option value="ask">ask me each time</option><option value="always">always send</option><option value="never">never</option>
    </select></label></div>
    {#if fbReports.length}<details><summary>reports so far ({fbReports.length})</summary>
      {#each fbReports as r (r.id)}<p><b>{r.status}</b> {new Date(r.at).toLocaleString()}{r.error ? `: ${r.error}` : ''}</p><pre class="env report">{r.text}</pre>{/each}
    </details>{/if}
  {/if}

  {#if studio.state.agent && boot.bridgeUrl}
    <h2>agent panel</h2>
    <div class="row"><button onclick={async () => { try { await studio.state.agent.signOutCodex(); codexMsg = 'Signed out.'; } catch (e) { codexMsg = String((e as Error)?.message ?? e); } }}>sign the panel's Codex out</button>
      <span class="muted">{codexMsg ?? 'The Codex you use elsewhere stays signed in. For Claude Code, run claude auth logout.'}</span></div>
  {/if}

  <h2>agent bridge (full control)</h2>
  {#if boot.bridgeUrl}
    <p>For scripts and for agents that change the studio itself. Listening on <code>{boot.bridgeUrl}</code>. Token + URL are in <code>{boot.paths.bridgeFile}</code>. See docs/AGENT-API.md, or run
      <code>node bin/glslop-studio-mcp.mjs</code> as an MCP server.</p>
  {:else}<p class="muted">Not available in browser mode.</p>{/if}

  <h2>mods</h2>
  <p class="muted">Drop <code>name.js</code> or <code>name/index.js</code> into the mods folder, then reload. Core features are mods too, and can be disabled.</p>
  <div class="row">
    <button onclick={() => studio.host.open(boot.paths.mods)}>open mods folder</button>
    <button onclick={() => studio.call('mods.reload').then(refreshMods)}>reload user mods</button>
  </div>
  <table><tbody>
    {#each mods as m (m.id)}
      <tr>
        <td><b>{m.id}</b></td><td>{m.kind}</td><td>{m.description ?? ''}</td>
        <td><button onclick={() => toggle(m)}>{m.enabled ? 'disable' : 'enable'}</button></td>
      </tr>
      {#if m.error}<tr><td colspan="4"><pre class="err">{m.error}</pre></td></tr>{/if}
    {/each}
  </tbody></table>

  <h2>tools ({tools.length})</h2>
  <div class="tools">
    {#each tools as t (t.name)}<span class="tool" class:hidden={t.hidden} title={t.source}>{t.name}</span>{/each}
  </div>
</div>

<style>
  .settings { padding: 10px 14px; max-width: 980px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0; }
  .env { font-size: 11px; background: var(--paper); border: 2px solid var(--line); padding: 6px; }
  table { border-collapse: collapse; font-size: 12px; }
  td { border: 1px solid var(--line); padding: 2px 8px; }
  .err { color: var(--warn); font-size: 11px; white-space: pre-wrap; margin: 0; }
  .report { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
  .primary { background: var(--slime); font-weight: bold; }
  .tools { display: flex; flex-wrap: wrap; gap: 4px; font-size: 12px; }
  .tool { border: 1px solid var(--line); padding: 1px 6px; background: var(--paper); }
  .tool.hidden { opacity: 0.5; }
</style>

<script lang="ts">
  // The agent panel: setup, then the conversation about the open shader. Logic: core/agent.svelte.ts.
  import { onMount, tick } from 'svelte';
  import type { Studio } from '../studio/api';
  import type { Agent, Engine } from '../core/agent.svelte';
  import { changedLines, errorLine, inline } from '../studio/claude';

  let { studio }: { studio: Studio } = $props();
  // svelte-ignore state_referenced_locally
  const agent: Agent = studio.state.agent;
  const chat = $derived(agent.chat);
  // svelte-ignore state_referenced_locally
  let accepted = $state<Record<Engine, boolean>>({ claude: !!studio.settings.agentPanel?.accepted, codex: !!studio.settings.agentPanel?.acceptedCodex });
  // svelte-ignore state_referenced_locally
  let models = $state<Record<Engine, string>>({ claude: studio.settings.agentPanel?.model ?? '', codex: studio.settings.agentPanel?.codexModel ?? '' });
  const codex = $derived(agent.engine === 'codex');
  const name = $derived(codex ? 'Codex' : 'Claude Code');
  let signingIn = $state(false), signInError = $state<string | null>(null);
  let confirmClear = $state(false);
  let logEl = $state<HTMLElement>();
  let atEnd = true;
  const ready = $derived(accepted[agent.engine] && agent.status?.loggedIn);
  // Which account pays, in the words of `claude auth status`.
  const billing = $derived(agent.status?.plan ? `${agent.status.plan} plan` : agent.status?.method === 'api_key' ? 'API key, billed by usage' : '');

  async function accept() {
    studio.settings.agentPanel = { ...studio.settings.agentPanel, [codex ? 'acceptedCodex' : 'accepted']: true };
    accepted[agent.engine] = true;
    await studio.saveSettings();
  }
  /** From the header's list ("codex:gpt-…") or the setup screen's buttons. */
  function choose(engine: Engine, model = models[engine]) {
    if (engine !== agent.engine) { signingIn = false; signInError = null; }
    models[engine] = model;
    void agent.setModel(engine, model);
  }
  let attempt = 0;
  async function signIn(api = false) {
    signInError = null; signingIn = true;
    if (codex) {
      const mine = ++attempt;
      const error = await agent.signInCodex();
      if (mine === attempt && codex) { signingIn = false; signInError = error; }
      return;
    }
    try { await studio.host.invoke!('agent_sign_in', { api }); }
    catch { signInError = `Couldn't open a terminal. Open one yourself and run: claude auth login${api ? ' --console' : ''}`; }
  }

  onMount(() => {
    void agent.check();
    // While the user is signing in (or installing) elsewhere, notice when they're done.
    let checking = false;
    const again = async () => { if (checking || (codex && signingIn) || agent.status?.loggedIn) return; checking = true; if ((await agent.check()).loggedIn) signingIn = false; checking = false; };
    const t = setInterval(() => { if (signingIn && !codex) void again(); }, 2500);
    window.addEventListener('focus', again);
    return () => { clearInterval(t); window.removeEventListener('focus', again); agent.cancelSignIn(); };
  });

  // Stay at the newest message unless the user has scrolled up.
  $effect(() => {
    const items = chat?.items, last = items?.[items.length - 1];
    void [items?.length, last && 'text' in last && last.text, chat?.busy];
    if (atEnd) void tick().then(() => logEl?.scrollTo(0, logEl.scrollHeight));
  });
  $effect(() => { void chat; atEnd = true; confirmClear = false; });

  function send(text: string) { if (!chat || chat.busy) return; atEnd = true; void agent.send(text); }
  function submit() { if (!chat?.draft.trim() || chat.busy) return; const t = chat.draft; chat.draft = ''; send(t); }
  function onKey(e: KeyboardEvent) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } }
  function clear() { if (!confirmClear) { confirmClear = true; setTimeout(() => (confirmClear = false), 3000); return; } confirmClear = false; agent.clear(); }
</script>

{#snippet own()}
  {#if studio.host.boot.bridgeUrl}<p class="own">Already chatting with Claude Code or Codex in another app? <button class="link" onclick={() => studio.events.emit('agent:connect')}>connect that chat instead</button></p>{/if}
{/snippet}

<div class="agent">
  <header>
    <b>agent</b>
    {#if ready && chat}<span class="title" title={chat.title}>{chat.title}</span>{/if}
    <span class="grow"></span>
    {#if ready}
      <select title="agent and model" value={`${agent.engine}:${models[agent.engine]}`} disabled={chat?.busy}
        onchange={(e) => { const [, engine, model] = e.currentTarget.value.match(/^(\w+):(.*)$/)!; choose(engine as Engine, model); }}>
        <optgroup label="Claude Code"><option value="claude:">Claude default</option><option value="claude:opus">Opus</option><option value="claude:sonnet">Sonnet</option><option value="claude:haiku">Haiku</option></optgroup>
        <optgroup label="Codex"><option value="codex:">Codex default</option>{#each agent.codexModels as m (m.id)}<option value="codex:{m.id}">{m.name}</option>{/each}
          {#if models.codex && !agent.codexModels.some((m) => m.id === models.codex)}<option value="codex:{models.codex}">{models.codex}</option>{/if}</optgroup>
      </select>
      {#if chat?.items.length}<button onclick={clear} disabled={chat.busy} title="start over; clears these messages">{confirmClear ? 'clear this chat?' : 'new'}</button>{/if}
    {/if}
    <button onclick={() => studio.events.emit('agent:dock')} title="move the panel: right, bottom, left">⇆</button>
    <button onclick={() => studio.events.emit('agent:toggle')} title="close (Ctrl+J)">×</button>
  </header>

  {#if !ready}
    <div class="setup">
      <h3>Work on shaders with an agent</h3>
      <p>Ask for a change and watch it happen: the agent edits the open shader, reads the errors and looks at the picture. You can undo everything it does.</p>
      <div class="row pick">{#each [['claude', 'Claude Code'], ['codex', 'Codex']] as [id, label] (id)}<button class:on={agent.engine === id} aria-pressed={agent.engine === id} onclick={() => choose(id as Engine)}>{label}</button>{/each}</div>
      <ul>
        <li>It runs the copy of <b>{name}</b> on your computer, with your own {codex ? 'ChatGPT account and its limits' : 'account and its limits or billing'}.</li>
        <li>Your messages, the open shader and pictures of it go to {codex ? 'OpenAI' : 'Anthropic'}. Nothing goes to glslop.com, unless you approve a report the agent wrote about the studio.</li>
        <li>It only gets the studio's shader tools. It can't use your files or terminal, or publish.</li>
      </ul>
      {#if studio.host.kind !== 'tauri'}<p class="box">The agent needs the desktop app.</p>
      {:else if !agent.status}<p class="muted">looking for {name}…</p>
      {:else if !agent.status.found}
        <div class="box"><p>{name} isn't installed.</p>
          <div class="row"><button class="go" onclick={() => studio.host.open(codex ? 'https://developers.openai.com/codex/cli' : 'https://code.claude.com/docs/en/setup')}>how to install it</button><button onclick={() => agent.check()}>check again</button></div></div>
      {:else if codex && !agent.status.loggedIn}
        <div class="box"><p>{signingIn ? 'Finish signing in with the browser page that just opened. This page continues by itself.' : 'Codex is installed. Sign in with ChatGPT to use it here; the Codex you use elsewhere keeps its own sign-in.'}</p>
          <div class="row"><button class="go" onclick={() => signIn()}>{signingIn ? 'open it again' : 'sign in with ChatGPT'}</button></div>
          {#if signInError ?? agent.status.error}<p class="bad">{signInError ?? agent.status.error}</p>{/if}</div>
      {:else if !agent.status.loggedIn}
        <div class="box"><p>{signingIn ? 'Finish signing in with the terminal and browser that just opened. This page continues by itself.' : 'Claude Code is installed, but signed out. Signing in opens a terminal.'}</p>
          <div class="row"><button class="go" onclick={() => signIn()}>{signingIn ? 'open it again' : 'sign in to Claude Code'}</button><button onclick={() => signIn(true)} title="sign in with an Anthropic Console account, billed by usage">use API billing</button></div>
          <p class="small">An API key or cloud provider you've set up in Claude Code works too.</p>
          {#if signInError}<p class="bad">{signInError}</p>{/if}</div>
      {:else}
        <div class="box"><p>{name} is ready{billing ? ` (${billing})` : ''}.</p>
          <div class="row"><button class="go" onclick={accept}>start</button></div></div>
      {/if}
      {@render own()}
    </div>
  {:else if !chat}
    <div class="setup">
      <p>Open a shader to talk about it. Each shader keeps its own conversation.</p>
      <div class="row"><button class="go" onclick={() => studio.views.open('viewer', {})}>open the editor</button><button onclick={() => studio.views.open('browse', {})}>browse shaders</button></div>
    </div>
  {:else}
    <div class="log" bind:this={logEl} onscroll={() => { if (logEl) atEnd = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40; }}>
      {#if !chat.items.length}<p class="muted">What should change? For example: "make it slower and moodier", "why is this broken?", or "add a slider for the glow".</p>{@render own()}{/if}
      {#each chat.items as item, i (i)}
        {#if item.kind === 'user'}<div class="msg user">{item.text}</div>
        {:else if item.kind === 'agent'}<div class="msg">{#each inline(item.text) as t}{#if t.kind === 'code'}<code>{t.text}</code>{:else if t.kind === 'bold'}<b>{t.text}</b>{:else}{t.text}{/if}{/each}</div>
        {:else if item.kind === 'tool' || item.kind === 'note'}<div class="small">{item.text}</div>
        {:else if item.kind === 'error'}<div class="msg bad">{item.text}</div>
        {:else if item.kind === 'picture'}<figure><img src={item.src} alt={item.text} /><figcaption class="small">{item.text}</figcaption></figure>
        {:else if item.kind === 'change'}
          <div class="card" class:broken={!item.ok}>
            <div class="head"><span>{item.ok ? 'changed the shader' : "didn't compile"}</span>{#if item.ok && item.ms !== null}<span>{item.ms} ms</span>{/if}</div>
            <div class="body">
              {#if item.ok}
                <div class="thumbs">{#if item.thumbs[0]}<img src={item.thumbs[0]} alt="before" />→{/if}{#if item.thumbs[1]}<img src={item.thumbs[1]} alt="after" />{/if}</div>
              {:else}
                {#each item.errors.join('\n').split('\n').filter(Boolean).slice(0, 4) as err}
                  {@const line = errorLine(err)}
                  {#if line}<button class="err" title="go to line {line}" onclick={() => studio.state.viewer?.goToLine(line)}>{err}</button>{:else}<div class="err">{err}</div>{/if}
                {/each}
              {/if}
              <details><summary>what changed</summary><pre>{#each changedLines(item.before, item.after) as l}<span class={l.kind === '+' ? 'add' : 'del'}>{l.kind} {l.text}{'\n'}</span>{/each}</pre></details>
              {#if item.ok}<div class="row">
                <button onclick={() => agent.restore(item.before)} disabled={chat.busy} title="put back the shader as it was before this change">↶ before</button>
                <button onclick={() => agent.restore(item.after)} disabled={chat.busy} title="put this version in the editor">use this version</button>
              </div>{/if}
            </div>
          </div>
        {:else if item.kind === 'question'}
          <div class="card ask">
            <div class="head"><span>question</span></div>
            <div class="body"><p>{item.text}</p>
              {#if item.answer !== undefined}<b>{item.answer}</b>
              {:else}<div class="row">{#each item.options as o}<button onclick={() => send(o)} disabled={chat.busy}>{o}</button>{/each}</div><span class="small">or type your own answer below</span>{/if}</div>
          </div>
        {/if}
      {/each}
      {#if chat.busy}<div class="small"><span class="dot"></span> working…</div>{/if}
    </div>
    <div class="composer">
      {#if agent.canContinue}<div class="row"><span class="small">Your last version from this chat isn't open.</span><button onclick={() => agent.continueVersion()}>open it</button></div>{/if}
      <textarea bind:value={chat.draft} onkeydown={onKey} rows="3" placeholder="ask for a change… (Enter to send)" aria-label="message to the agent"></textarea>
      <div class="row"><span class="grow"></span>
        {#if chat.busy}<button class="stop" onclick={() => agent.stop()}>stop</button>
        {:else}<button class="go" onclick={submit} disabled={!chat.draft.trim()}>send</button>{/if}</div>
    </div>
  {/if}
</div>

<style>
  .agent { height: 100%; display: flex; flex-direction: column; background: var(--paper); font-size: 13px; min-width: 0; }
  header { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-bottom: 3px double var(--line); }
  .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .75; min-width: 0; }
  .grow { flex: 1; }
  button, select { font-family: var(--mono); font-size: 12px; border: 2px outset #e8e6dc; background: #e8e6dc; color: #000; padding: 1px 7px; cursor: pointer; }
  button:disabled, select:disabled { opacity: .5; cursor: default; }
  .go { background: var(--slime); border-color: var(--slime); }
  .stop { background: var(--warn); border-color: var(--warn); color: #fff; }
  .setup, .log { flex: 1; min-height: 0; overflow: auto; padding: 10px; }
  .setup h3 { margin: 0 0 8px; } .setup p { margin: 0 0 8px; line-height: 1.45; } .setup ul { margin: 0 0 12px; padding-left: 18px; line-height: 1.5; }
  .setup .own { margin-top: 12px; } .own { margin: 0; line-height: 1.45; }
  .link { background: none; border: 0; padding: 0; font: inherit; color: var(--link); text-decoration: underline; }
  .pick { margin-bottom: 8px; } .pick .on { background: #000; color: var(--slime); }
  .box { border: 2px solid var(--line); background: #fff; padding: 8px; }
  .log { display: flex; flex-direction: column; gap: 9px; }
  .log > :global(*) { flex-shrink: 0; }
  .msg { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
  .msg.user { align-self: flex-end; max-width: 90%; background: #fff; border: 2px solid var(--line); box-shadow: 3px 3px 0 var(--magenta); padding: 5px 8px; }
  .msg code { background: #fff; padding: 0 3px; font-size: 12px; }
  .bad { color: #fff; background: var(--warn); padding: 5px 8px; }
  .small { font-size: 11px; opacity: .7; }
  figure { margin: 0; } figure img { display: block; max-width: 200px; max-height: 200px; border: 2px solid var(--line); }
  .card { border: 2px solid var(--line); background: #fff; font-size: 12px; }
  .head { display: flex; justify-content: space-between; background: #000; color: var(--slime); padding: 2px 7px; font-size: 11px; }
  .broken .head { background: var(--warn); color: #fff; } .ask .head { background: var(--magenta); color: #fff; }
  .body { padding: 7px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; min-width: 0; } .body p { margin: 0; line-height: 1.4; }
  .thumbs { display: flex; gap: 6px; align-items: center; } .thumbs img { width: 88px; height: 88px; object-fit: cover; border: 1px solid var(--line); }
  .err { text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--mono); font-size: 11px; }
  button.err { background: none; border: 0; padding: 0; text-decoration: underline; }
  summary { cursor: pointer; }
  pre { margin: 4px 0 0; max-height: 240px; overflow: auto; font-size: 11px; background: #fffdf3; border: 1px solid var(--line); padding: 4px; }
  .add { background: #c8ffbb; } .del { background: #ffc9bd; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .composer { border-top: 3px double var(--line); padding: 7px; display: grid; gap: 6px; }
  textarea { resize: none; width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 13px; border: 2px inset #cfcdbf; background: #fff; padding: 5px; }
  .dot { display: inline-block; width: 8px; height: 8px; background: var(--magenta); animation: pulse 1s infinite; }
  :global(html[data-motion='off']) .dot { animation: none; }
  @keyframes pulse { 50% { opacity: .2; } }
</style>

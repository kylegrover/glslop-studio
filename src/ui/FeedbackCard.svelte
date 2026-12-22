<script lang="ts">
  // A report an agent wrote about the studio, waiting for the human. Logic: core/feedback.ts.
  import { onMount } from 'svelte';
  import type { Studio } from '../studio/api';
  import type { Feedback, Report } from '../core/feedback';

  let { studio }: { studio: Studio } = $props();
  let report = $state<Report | null>(null);
  let busy = $state(false);
  const refresh = () => { const w = (studio.state.feedback as Feedback | undefined)?.waiting; report = w ? { ...w } : null; };
  onMount(() => { refresh(); return studio.events.on('feedback:changed', refresh); });
  async function decide(answer: 'send' | 'always' | 'discard' | 'never') {
    busy = true;
    try { await studio.state.feedback?.decide(answer); } finally { busy = false; }
  }
</script>

{#if report}
  <section class="feedback" aria-label="feedback from your agent">
    <b>Your agent wrote feedback about the studio. Send it to the developers?</b>
    <pre>{report.text}</pre>
    <p>This text is all that's sent, without your name or account.</p>
    {#if report.error}<p class="bad">Couldn't send it: {report.error}</p>{/if}
    <div class="row">
      <button class="go" onclick={() => decide('send')} disabled={busy}>send</button>
      <button onclick={() => decide('discard')} disabled={busy}>don't send</button>
      <span class="grow"></span>
      <button onclick={() => decide('always')} disabled={busy} title="send this one, and later ones without asking">always send</button>
      <button onclick={() => decide('never')} disabled={busy} title="turn agent feedback off; you can turn it on again in Settings">never</button>
    </div>
  </section>
{/if}

<style>
  .feedback { position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); width: min(520px, calc(100vw - 20px)); box-sizing: border-box; z-index: 90;
    background: var(--paper); border: 3px solid var(--line); box-shadow: 5px 5px 0 var(--magenta); padding: 10px; font-size: 12px; display: grid; gap: 7px; }
  pre { margin: 0; max-height: 30vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: #fff; border: 1px solid var(--line); padding: 6px; font-size: 11px; }
  p { margin: 0; }
  .bad { background: var(--warn); color: #fff; padding: 3px 6px; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; } .grow { flex: 1; }
  button { font-family: var(--mono); font-size: 12px; border: 2px outset #e8e6dc; background: #e8e6dc; color: #000; padding: 1px 8px; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  .go { background: var(--slime); border-color: var(--slime); }
</style>
